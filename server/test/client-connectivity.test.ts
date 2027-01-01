import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// Point the gateway at a throwaway data directory before any module reads config.
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-connectivity-'));
process.env.NDG_DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'silent';

/**
 * A mock upstream, so these tests never call a real provider. It is the only
 * mocked thing here: everything below goes through the gateway's real HTTP
 * surface, its real key authentication and its real request log.
 */
function startUpstream(): Promise<{ server: http.Server; port: number }> {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : {};
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (url.pathname === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'alpha' }] }));
    }
    if (url.pathname === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          choices: [{ index: 0, message: { role: 'assistant', content: `hello from ${parsed.model}` }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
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

interface Jar {
  cookie: string;
  csrf: string;
}

async function call(
  base: string,
  path: string,
  options: { method?: string; body?: unknown; jar?: Jar; bearer?: string; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.jar) {
    headers.cookie = options.jar.cookie;
    if ((options.method ?? 'GET') !== 'GET') headers['x-csrf-token'] = options.jar.csrf;
  }
  if (options.bearer) headers.authorization = `Bearer ${options.bearer}`;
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

interface ListedClient {
  id: string;
  name: string;
  category: string;
  status: string;
  body: string | null;
  key: { prefix: string; budgetUsd: number; requestCount: number } | null;
  usage: { requests: number; errors: number; promptTokens: number; completionTokens: number } | null;
}

describe('universal client connectivity', () => {
  let app: Awaited<ReturnType<typeof import('../src/index.ts').buildServer>>;
  let base = '';
  let upstream: http.Server;
  let jar: Jar;
  /** The key My Website currently holds, kept live across the scenarios below. */
  let websiteKey = '';

  async function clients(): Promise<ListedClient[]> {
    const res = await call(base, '/api/clients', { jar });
    expect(res.status).toBe(200);
    return res.json.clients as ListedClient[];
  }

  async function client(clientId: string): Promise<ListedClient> {
    const found = (await clients()).find((entry) => entry.id === clientId);
    expect(found, `client ${clientId} is listed`).toBeTruthy();
    return found as ListedClient;
  }

  async function chat(bearer: string, extra: { headers?: Record<string, string>; body?: Record<string, unknown> } = {}) {
    return call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer,
      headers: extra.headers,
      body: { model: 'mock/alpha', messages: [{ role: 'user', content: 'hi' }], ...(extra.body ?? {}) },
    });
  }

  beforeAll(async () => {
    const started = await startUpstream();
    upstream = started.server;
    const { buildServer } = await import('../src/index.ts');
    app = await buildServer();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as AddressInfo;
    base = `http://127.0.0.1:${address.port}`;

    const setup = await call(base, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'admin', password: 'integration-passphrase' },
    });
    expect(setup.status).toBe(200);
    jar = { cookie: setup.setCookie.map((entry) => entry.split(';')[0]).join('; '), csrf: setup.json.csrfToken };

    const provider = await call(base, '/api/providers', {
      method: 'POST',
      jar,
      body: { name: 'mock', kind: 'openai', baseUrl: `http://127.0.0.1:${started.port}/v1`, apiKey: 'sk-test' },
    });
    expect(provider.status).toBe(201);
  });

  afterAll(async () => {
    await app.close();
    upstream.close();
  });

  // Scenario 1 — the first custom client.
  it('registers a custom client, issues its key and attributes a real request to it', async () => {
    const created = await call(base, '/api/clients', { method: 'POST', jar, body: { name: 'My Website' } });
    expect(created.status).toBe(201);
    expect(created.json.client).toMatchObject({ id: 'my-website', name: 'My Website' });

    const provisioned = await call(base, '/api/clients/my-website/provision', { method: 'POST', jar, body: { budgetUsd: 'unlimited' } });
    expect(provisioned.status).toBe(201);
    expect(provisioned.json.key).toMatch(/^ndg_/);
    expect(provisioned.json.name).toBe('My Website key');
    websiteKey = provisioned.json.key;

    const answered = await chat(provisioned.json.key);
    expect(answered.status).toBe(200);
    expect(answered.json.choices[0].message.content).toBe('hello from alpha');

    const mine = await client('my-website');
    expect(mine.usage?.requests).toBe(1);
    expect(mine.usage?.promptTokens).toBe(10);
    expect(mine.usage?.completionTokens).toBe(4);
    expect(mine.key?.requestCount).toBe(1);
    // The list never returns the plaintext key.
    expect(JSON.stringify(await clients())).not.toContain(provisioned.json.key);
  });

  it('shows a registered client real connection instructions for endpoints that exist', async () => {
    const mine = await client('my-website');
    expect(mine.status).toBe('contract');
    expect(mine.category).toBe('custom');
    expect(mine.body).toContain('/v1/chat/completions');
    // The configuration names the environment variable the operator keeps the
    // key in. It must never print a key-shaped placeholder that looks usable.
    expect(mine.body).toContain('Authorization: Bearer $NEVERDARK_API_KEY');
    expect(mine.body).not.toContain('ndg_your_gateway_key');

    // Both endpoints the instructions name are served, and both demand the key.
    for (const [path, method] of [
      ['/v1/chat/completions', 'POST'],
      ['/v1/messages', 'POST'],
      ['/v1/models', 'GET'],
    ] as const) {
      const anonymous = await call(base, path, { method, body: method === 'POST' ? {} : undefined });
      expect(anonymous.status, `${method} ${path} requires a gateway key`).toBe(401);
    }
    // The documented chat call answers with the client's own key.
    expect((await chat(websiteKey)).status).toBe(200);
  });

  // Scenario 2 — a second client, with its own key and its own usage.
  it('keeps two custom clients independent', async () => {
    const created = await call(base, '/api/clients', { method: 'POST', jar, body: { name: 'Trading Dashboard' } });
    expect(created.status).toBe(201);
    const provisioned = await call(base, '/api/clients/trading-dashboard/provision', { method: 'POST', jar, body: { budgetUsd: 'unlimited' } });
    expect(provisioned.status).toBe(201);
    expect(provisioned.json.key).toMatch(/^ndg_/);

    const answered = await chat(provisioned.json.key);
    expect(answered.status).toBe(200);

    const second = await client('trading-dashboard');
    expect(second.usage?.requests).toBe(1);

    // Each client's own request log holds only its own traffic.
    const firstLog = await call(base, '/api/requests?client=my-website', { jar });
    expect(firstLog.status).toBe(200);
    expect(firstLog.json.requests.length).toBeGreaterThan(0);
    expect(firstLog.json.requests.every((row: { clientId: string }) => row.clientId === 'my-website')).toBe(true);
    expect(firstLog.json.requests[0].clientName).toBe('My Website');

    const secondLog = await call(base, '/api/requests?client=trading-dashboard', { jar });
    expect(secondLog.json.requests).toHaveLength(1);
    expect(secondLog.json.requests[0].clientId).toBe('trading-dashboard');
    expect(secondLog.json.requests[0].clientName).toBe('Trading Dashboard');
  });

  // Scenario 3 — attribution comes from the key, never from the request.
  it('ignores a forged client identity instead of trusting it', async () => {
    const rotated = await call(base, '/api/clients/my-website/provision', { method: 'POST', jar, body: { rotate: true } });
    websiteKey = rotated.json.key;
    const otherBefore = (await client('trading-dashboard')).usage?.requests ?? 0;
    const mineBefore = (await client('my-website')).usage?.requests ?? 0;

    const forged = await chat(websiteKey, {
      headers: { 'x-client-name': 'trading-dashboard', 'x-client-id': 'trading-dashboard' },
      body: { client: 'trading-dashboard', client_id: 'trading-dashboard', user: 'trading-dashboard' },
    });
    expect(forged.status).toBe(200);

    // The impersonation attempt added nothing to the other client.
    expect((await client('trading-dashboard')).usage?.requests).toBe(otherBefore);
    // It was recorded against the key's own client instead.
    expect((await client('my-website')).usage?.requests).toBe(mineBefore + 1);

    const log = await call(base, '/api/requests?client=my-website&limit=1', { jar });
    expect(log.json.requests[0].clientId).toBe('my-website');
    expect(log.json.requests[0].clientName).toBe('My Website');
  });

  // Scenario 4 — revocation.
  it('rejects a revoked key and leaves the other client working', async () => {
    const beforeRevoke = (await client('my-website')).usage?.requests ?? 0;
    // The key that worked a moment ago.
    expect((await chat(websiteKey)).status).toBe(200);

    const revoked = await call(base, '/api/clients/my-website', { method: 'DELETE', jar });
    expect(revoked.status).toBe(200);
    expect(revoked.json.revoked).toBe(1);

    const stale = await chat(websiteKey);
    expect(stale.status).toBe(401);
    expect(stale.json.error.code).toBe('invalid_api_key');

    // The client stays listed with the traffic it already produced, and the
    // rejected attempt added nothing to it.
    const mine = await client('my-website');
    expect(mine.key).toBeNull();
    expect(mine.usage?.requests).toBe(beforeRevoke + 1);

    const survivor = await call(base, '/api/clients/trading-dashboard/provision', { method: 'POST', jar, body: { rotate: true } });
    const answered = await chat(survivor.json.key);
    expect(answered.status).toBe(200);
  });

  // Scenario 5 — the presets still work.
  it('keeps the preset clients working the same way', async () => {
    const provisioned = await call(base, '/api/clients/curl/provision', { method: 'POST', jar, body: { budgetUsd: 'unlimited' } });
    expect(provisioned.status).toBe(201);
    const capabilities = await call(base, '/v1/gateway/capabilities', { bearer: provisioned.json.key });
    expect(capabilities.status).toBe(200);
    expect(capabilities.json.key.client).toBe('curl');
    const answered = await chat(provisioned.json.key);
    expect(answered.status).toBe(200);

    const preset = await client('curl');
    expect(preset.status).toBe('tested');
    expect(preset.usage?.requests).toBe(1);
  });

  // Scenario 6 — everything takes effect on the running gateway.
  it('applies registration, rotation and removal without a restart', async () => {
    const created = await call(base, '/api/clients', { method: 'POST', jar, body: { name: 'Internal Assistant' } });
    expect(created.status).toBe(201);
    // Visible immediately.
    expect((await clients()).some((entry) => entry.id === 'internal-assistant')).toBe(true);

    const first = await call(base, '/api/clients/internal-assistant/provision', { method: 'POST', jar, body: { budgetUsd: 'unlimited' } });
    expect((await chat(first.json.key)).status).toBe(200);

    const rotated = await call(base, '/api/clients/internal-assistant/provision', { method: 'POST', jar, body: { rotate: true } });
    expect(rotated.json.key).not.toBe(first.json.key);
    expect((await chat(first.json.key)).status).toBe(401);
    expect((await chat(rotated.json.key)).status).toBe(200);

    const removed = await call(base, '/api/clients/internal-assistant/registration', { method: 'DELETE', jar });
    expect(removed.status).toBe(200);
    expect((await clients()).some((entry) => entry.id === 'internal-assistant')).toBe(false);
    expect((await chat(rotated.json.key)).status).toBe(401);
  });

  it('validates a client name without a fixed list of allowed clients', async () => {
    const tooShort = await call(base, '/api/clients', { method: 'POST', jar, body: { name: 'a' } });
    expect(tooShort.status).toBe(400);

    const unsafe = await call(base, '/api/clients', { method: 'POST', jar, body: { name: '<script>x</script>' } });
    expect(unsafe.status).toBe(400);

    const presetName = await call(base, '/api/clients', { method: 'POST', jar, body: { name: 'Cursor' } });
    expect(presetName.status).toBe(400);
    expect(presetName.json.error.message).toContain('preset client');

    const duplicate = await call(base, '/api/clients', { method: 'POST', jar, body: { name: 'My Website' } });
    expect(duplicate.status).toBe(409);

    // Any other name is accepted.
    const unusual = await call(base, '/api/clients', { method: 'POST', jar, body: { name: "O'Brien's Support Bot" } });
    expect(unusual.status).toBe(201);
    expect(unusual.json.client.id).toBe('o-brien-s-support-bot');

    const provisioningUnknown = await call(base, '/api/clients/never-registered/provision', { method: 'POST', jar, body: {} });
    expect(provisioningUnknown.status).toBe(404);
  });

  it('turns a free-text key binding into a real registration instead of an unmanaged label', async () => {
    const created = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'ci runner', budgetUsd: 'unlimited', client: 'CI Runner' } });
    expect(created.status).toBe(201);
    expect(created.json.client).toBe('ci-runner');

    const listed = await client('ci-runner');
    expect(listed.name).toBe('CI Runner');
    expect(listed.key).not.toBeNull();

    // The key still authenticates and is attributed to that registration.
    const answered = await chat(created.json.key);
    expect(answered.status).toBe(200);
    const log = await call(base, '/api/requests?client=ci-runner&limit=1', { jar });
    expect(log.json.requests[0].clientName).toBe('CI Runner');
  });

  it('refuses to remove a preset client, which is part of the gateway', async () => {
    const removed = await call(base, '/api/clients/jael/registration', { method: 'DELETE', jar });
    expect(removed.status).toBe(400);
    expect((await clients()).some((entry) => entry.id === 'jael')).toBe(true);
  });

  it('does not let a request reach a disabled key', async () => {
    const created = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'switchable', budgetUsd: 'unlimited', client: 'Switchable App' } });
    expect(created.status).toBe(201);
    expect((await chat(created.json.key)).status).toBe(200);

    const keys = await call(base, '/api/keys', { jar });
    const row = keys.json.keys.find((key: { name: string }) => key.name === 'switchable');
    const disabled = await call(base, `/api/keys/${row.id}`, { method: 'PATCH', jar, body: { enabled: false } });
    expect(disabled.status).toBe(200);
    expect((await chat(created.json.key)).status).toBe(401);
  });
});
