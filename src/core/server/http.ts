import { createReadStream, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { extname, join, normalize, sep } from 'node:path';
import { type Runtime, urlFile } from '../agents/wire.ts';
import { writeAtomic } from '../config/store.ts';
import type { Gateway } from '../gateway.ts';
import { handleMcp } from '../mcp/server.ts';
import type { Protocol } from '../protocols/ir.ts';
import { plan } from '../routing/router.ts';
import { redactSecrets } from '../security/redact.ts';
import type { Scope, Token } from '../storage/db.ts';
import { HttpError, handleAdmin } from './admin.ts';
import { errorBody } from './codecs.ts';
import { handleInference, requestNeeds } from './inference.ts';
import { prepare } from './prepare.ts';
import { loginCodes } from './session.ts';
import { providerHeaders, providerUrl } from '../providers/upstream.ts';

const MAX_BODY = 32 * 1024 * 1024;
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};
const INFERENCE: Record<string, Protocol> = { '/v1/chat/completions': 'chat', '/v1/responses': 'responses', '/v1/messages': 'anthropic' };

async function readJson(req: IncomingMessage): Promise<any> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'request body is too large');
    parts.push(chunk);
  }
  if (!size) return undefined;
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new HttpError(400, 'request body is not valid JSON');
  }
}

const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
};

/** Guards against DNS rebinding and cross-site requests to the local port. */
function hostAllowed(gw: Gateway, host: string): boolean {
  const name = host.replace(/:\d+$/, '').toLowerCase();
  const { server } = gw.config.get();
  const extra = [...server.allowedHosts, ...(process.env.NEVERDARK_ALLOWED_HOSTS?.split(',') ?? [])];
  return (
    LOOPBACK.includes(name) ||
    name === server.host ||
    extra.some((h) => h && (h.startsWith('.') ? name.endsWith(h) : name === h))
  );
}

function originAllowed(gw: Gateway, origin: string): boolean {
  try {
    return hostAllowed(gw, new URL(origin).host);
  } catch {
    return false;
  }
}

/** Token counting is exact only on providers that offer it; otherwise the answer is marked as an estimate. */
async function countTokens(gw: Gateway, req: IncomingMessage, res: ServerResponse, body: any, token: Token) {
  const needs = requestNeeds(body, req.headers);
  const { candidates } = plan(gw.config.get(), gw.db, gw.health, body.model, needs, token);
  const c = candidates[0];
  if (c.provider.type === 'anthropic') {
    const prepared = prepare('anthropic', body, c, req.headers, { redactPii: gw.config.get().privacy.redactPii, toolExtras: gw.toolExtras });
    const upstream = await fetch(providerUrl(c.provider, '/messages/count_tokens'), {
      method: 'POST', headers: { ...providerHeaders(c.provider, gw.vault), ...prepared.headers },
      body: JSON.stringify(prepared.body), signal: AbortSignal.timeout(30_000), redirect: 'error',
    });
    return json(res, upstream.status, await upstream.json(), { 'x-neverdark-provider': c.providerId });
  }
  json(res, 200, { input_tokens: needs.estimatedTokens }, { 'x-neverdark-estimated': 'true' });
}

export type Server = { url: string; port: number; loginCode: () => string; close: () => Promise<void> };

export async function startServer(gw: Gateway, options: { runtime: Runtime; uiDir?: string; port?: number; host?: string }): Promise<Server> {
  const config = gw.config.get();
  const windows = new Map<string, number[]>();
  const codes = loginCodes();
  const rateLimit = (token: Token) => {
    if (!token.rpm) return;
    const now = Date.now();
    const recent = (windows.get(token.id) ?? []).filter((t) => t > now - 60_000);
    if (recent.length >= token.rpm) throw new HttpError(429, `rate limit of ${token.rpm} requests per minute reached`);
    recent.push(now);
    windows.set(token.id, recent);
  };

  const authenticate = (req: IncomingMessage, scope: Scope): Token => {
    const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const secret = bearer ?? (req.headers['x-api-key'] as string | undefined);
    const token = secret ? gw.authenticate(secret) : undefined;
    if (!token) {
      gw.db.audit(req.socket.remoteAddress ?? 'unknown', 'auth.failed', `${req.method} ${req.url?.split('?')[0]}`);
      throw new HttpError(401, 'a valid gateway token is required');
    }
    if (!token.scopes.includes(scope)) {
      gw.db.audit(token.name, 'auth.forbidden', `needs ${scope}`);
      throw new HttpError(403, `this token lacks the "${scope}" scope`);
    }
    return token;
  };

  const serveUi = (res: ServerResponse, path: string) => {
    const root = options.uiDir;
    if (!root || !existsSync(join(root, 'index.html'))) return json(res, 404, { error: { message: 'not found' } });
    let file = join(root, normalize(path));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) file = join(root, 'index.html');
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': file.endsWith('index.html') ? 'no-store' : 'max-age=31536000, immutable',
    });
    createReadStream(file).pipe(res);
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://gateway');
    const path = url.pathname;
    const inbound = INFERENCE[path];
    try {
      if (!hostAllowed(gw, req.headers.host ?? '')) throw new HttpError(403, `host "${req.headers.host}" is not allowed (server.allowedHosts)`);
      if (req.headers.origin && !originAllowed(gw, req.headers.origin)) throw new HttpError(403, 'cross-origin requests are not allowed');

      if (path === '/health') return json(res, 200, { status: 'ok', version: gw.status().version });
      if (inbound && req.method === 'POST') {
        const token = authenticate(req, 'inference');
        rateLimit(token);
        const body = await readJson(req);
        if (!body || typeof body !== 'object') throw new HttpError(400, 'a JSON body is required');
        const agent = token.name.startsWith('agent:') ? token.name.slice(6) : String(req.headers['user-agent'] ?? '').split(/[/ ]/)[0] || token.name;
        return await handleInference(gw, inbound, req, res, body, token, agent);
      }
      if (path === '/v1/messages/count_tokens' && req.method === 'POST') {
        const token = authenticate(req, 'inference');
        return await countTokens(gw, req, res, await readJson(req), token);
      }
      if (path === '/v1/models' && req.method === 'GET') {
        const token = authenticate(req, 'inference');
        const allowed = gw.modelList().filter((m) => !token.models || token.models.includes(m.id));
        const created = Math.floor(gw.started / 1000);
        const data = allowed.map((m) =>
          req.headers['anthropic-version']
            ? { type: 'model', id: m.id, display_name: m.id, created_at: new Date(gw.started).toISOString() }
            : { id: m.id, object: 'model', created, owned_by: m.kind === 'route' ? 'neverdark' : m.id.split('/')[0] },
        );
        return json(res, 200, { object: 'list', data, has_more: false, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null });
      }
      if (path === '/mcp') {
        const token = authenticate(req, 'mcp');
        rateLimit(token);
        return await handleMcp(gw, req, res, req.method === 'POST' ? await readJson(req) : undefined, token);
      }
      if (path === '/api/session' && req.method === 'POST') {
        const body = await readJson(req);
        if (!codes.redeem(body?.code)) throw new HttpError(401, 'this sign-in code is invalid or expired');
        return json(res, 200, { token: gw.adminToken() });
      }
      if (path === '/api/login-code' && req.method === 'POST') {
        authenticate(req, 'admin');
        return json(res, 200, { code: codes.create() });
      }
      if (path.startsWith('/api/')) {
        const token = authenticate(req, 'admin');
        const body = ['POST', 'PUT'].includes(req.method!) ? ((await readJson(req)) ?? {}) : undefined;
        const result = await handleAdmin(req.method!, path.slice(5), { gw, runtime: options.runtime, body, query: url.searchParams, token });
        return json(res, 200, result);
      }
      if (req.method === 'GET' || req.method === 'HEAD') return serveUi(res, path);
      throw new HttpError(404, 'not found');
    } catch (e: any) {
      const status = e.status ?? 500;
      if (status >= 500) console.error(redactSecrets(e.stack ?? String(e)));
      if (res.headersSent) return void res.end();
      json(res, status, errorBody(inbound ?? (path.startsWith('/v1/messages') ? 'anthropic' : 'chat'), status, redactSecrets(e.message)));
    }
  };

  const { tls } = config.server;
  const server = tls
    ? createTlsServer(
        {
          cert: readFileSync(tls.cert), key: readFileSync(tls.key),
          ...(tls.clientCa ? { ca: readFileSync(tls.clientCa), requestCert: true, rejectUnauthorized: true } : {}),
        },
        handle,
      )
    : createServer(handle);
  server.requestTimeout = 0;
  server.headersTimeout = 30_000;

  const host = options.host ?? process.env.NEVERDARK_HOST ?? config.server.host;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? config.server.port, host, resolve);
  });
  const port = (server.address() as { port: number }).port;
  gw.boundHost = host;
  gw.url = `${tls ? 'https' : 'http'}://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;

  writeAtomic(urlFile(gw), gw.url);

  const prune = () => gw.db.prune(gw.config.get().logging.retentionDays, gw.config.get().logging.content);
  prune();
  const pruning = setInterval(prune, 3_600_000);
  pruning.unref();

  return {
    url: gw.url,
    port,
    loginCode: codes.create,
    /** Stops accepting work, gives running requests time to finish, then cuts them. */
    close: async () => {
      clearInterval(pruning);
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeIdleConnections();
      const force = setTimeout(() => server.closeAllConnections(), 5000);
      await closed;
      clearTimeout(force);
      rmSync(urlFile(gw), { force: true });
    },
  };
}
