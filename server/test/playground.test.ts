import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// A throwaway data directory: the playground is driven over HTTP exactly as the
// interface drives it, against a real Fastify app.
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-playground-'));
process.env.NDG_DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'silent';

interface Jar {
  cookie: string;
  csrf: string;
}

async function call(base: string, path: string, options: { method?: string; body?: unknown; jar?: Jar } = {}) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.jar) {
    headers.cookie = options.jar.cookie;
    if ((options.method ?? 'GET') !== 'GET') headers['x-csrf-token'] = options.jar.csrf;
  }
  const res = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json, text, setCookie };
}

/**
 * An upstream that answers immediately and then holds the stream open, so a
 * client can stop it mid-flight. The delay is what makes the abort observable.
 */
function startSlowUpstream(): Promise<{ server: http.Server; port: number }> {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : {};
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (url.pathname === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'slow-model' }] }));
    }
    if (url.pathname === '/v1/chat/completions') {
      if (parsed.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'first' } }] })}\n\n`);
        // Hold the stream open long enough for the caller to stop it.
        const timer = setTimeout(() => {
          res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
        }, 1500);
        res.on('close', () => clearTimeout(timer));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          choices: [{ index: 0, message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
        }),
      );
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port }));
  });
}

describe('playground stop and restart', () => {
  let app: Awaited<ReturnType<typeof import('../src/index.ts').buildServer>>;
  let base = '';
  let jar: Jar;
  let upstream: http.Server;
  let providerId = '';

  beforeAll(async () => {
    const started = await startSlowUpstream();
    upstream = started.server;

    const { buildServer } = await import('../src/index.ts');
    app = await buildServer();
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

    const setup = await call(base, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'admin', password: 'integration-passphrase' },
    });
    expect(setup.status).toBe(200);
    jar = { cookie: setup.setCookie.map((entry) => entry.split(';')[0]).join('; '), csrf: setup.json.csrfToken };

    const provider = await call(base, '/api/providers', {
      method: 'POST',
      jar,
      body: { name: 'slow', kind: 'openai', baseUrl: `http://127.0.0.1:${started.port}/v1` },
    });
    expect(provider.status).toBe(201);
    providerId = provider.json.provider.id;

    const route = await call(base, '/api/routes', {
      method: 'POST',
      jar,
      body: { alias: 'slow', strategy: 'priority', targets: [{ providerId, model: 'slow-model' }] },
    });
    expect(route.status).toBe(201);
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  it('keeps missing stream usage and cost unknown', async () => {
    const response = await fetch(base + '/api/playground/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: jar.cookie, 'x-csrf-token': jar.csrf },
      body: JSON.stringify({ model: 'slow', messages: [{ role: 'user', content: 'hello' }] }),
    });
    const events = (await response.text()).split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)));
    expect(events.at(-1)).toMatchObject({ type: 'done', promptTokens: null, completionTokens: null, costUsd: null });
  });

  /** Start a playground request, read the first delta, then stop it. */
  async function startThenStop(): Promise<void> {
    const controller = new AbortController();
    const response = await fetch(`${base}/api/playground/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: jar.cookie, 'x-csrf-token': jar.csrf },
      signal: controller.signal,
      body: JSON.stringify({ model: 'slow', messages: [{ role: 'user', content: 'hello' }] }),
    });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    controller.abort();
    try {
      await reader.cancel();
    } catch {
      /* already closed by the abort */
    }
    // Give the server a moment to record the stopped request.
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  async function circuitState(): Promise<string> {
    const res = await call(base, '/api/providers', { jar });
    const circuit = (res.json.circuits as { target: string; state: string }[]).find((entry) => entry.target.startsWith(`${providerId}:`));
    return circuit?.state ?? 'closed';
  }

  it('does not treat a stopped request as a provider failure', async () => {
    // Three stops in a row used to reach the circuit breaker's failure threshold
    // and mark this provider unhealthy for 30 seconds.
    for (let index = 0; index < 3; index += 1) await startThenStop();
    expect(await circuitState()).toBe('closed');

    const recorded = await call(base, '/api/requests?limit=5', { jar });
    const stopped = (recorded.json.requests as { httpStatus: number | null; error: string | null }[]).filter(
      (row) => row.httpStatus === 499,
    );
    expect(stopped).toHaveLength(3);
    expect(stopped[0].error).toBe('The client stopped the request.');
  });

  it('still serves a new request after a stop, with the same provider', async () => {
    const response = await fetch(`${base}/api/playground/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: jar.cookie, 'x-csrf-token': jar.csrf },
      body: JSON.stringify({ model: 'slow', messages: [{ role: 'user', content: 'again' }] }),
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('"type":"done"');
    // The provider is still used, not skipped as "circuit open".
    expect(text).toContain('slow');
    expect(await circuitState()).toBe('closed');
  });
});
