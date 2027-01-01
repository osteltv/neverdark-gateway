import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// A throwaway data directory: this file drives the real Fastify app over HTTP, so
// every request row below is produced by a real call through the gateway.
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-requests-'));
process.env.NDG_DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'silent';

interface Jar {
  cookie: string;
  csrf: string;
}

async function call(base: string, path: string, options: { method?: string; body?: unknown; jar?: Jar; bearer?: string } = {}) {
  const headers: Record<string, string> = {};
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

interface RouteBody {
  id: string;
  alias: string;
  enabled: boolean;
  targets: { providerId: string; model: string }[];
}

function startUpstream(): Promise<{ server: http.Server; port: number }> {
  const server = http.createServer(async (req, res) => {
    for await (const _chunk of req) {
      /* drain */
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
    }
    if (url.pathname === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          choices: [{ index: 0, message: { role: 'assistant', content: 'hello' }, finish_reason: 'stop' }],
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

describe('request metrics, history and route toggling', () => {
  let app: Awaited<ReturnType<typeof import('../src/index.ts').buildServer>>;
  let base = '';
  let jar: Jar;
  let upstream: http.Server;
  let apiKey = '';
  let providerId = '';
  let routeId = '';

  beforeAll(async () => {
    const started = await startUpstream();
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
      body: { name: 'local', kind: 'openai', baseUrl: `http://127.0.0.1:${started.port}/v1` },
    });
    expect(provider.status).toBe(201);
    providerId = provider.json.provider.id;

    const route = await call(base, '/api/routes', {
      method: 'POST',
      jar,
      body: { alias: 'rr', strategy: 'priority', targets: [{ providerId, model: 'mock-model' }] },
    });
    expect(route.status).toBe(201);

    const key = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'rr key', budgetUsd: 'unlimited' } });
    expect(key.status).toBe(201);
    apiKey = key.json.key;
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  async function routes(): Promise<RouteBody[]> {
    const res = await call(base, '/api/routes', { jar });
    expect(res.status).toBe(200);
    return res.json.routes as RouteBody[];
  }

  async function chat() {
    const res = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'rr', messages: [{ role: 'user', content: 'hi' }], stream: false },
    });
    expect(res.status).toBe(200);
    return res;
  }

  // ---- D: a measurement with no sample is unknown, not 100% or 0 ms ----------
  it('reports no rate or latency before anything has been recorded', async () => {
    const res = await call(base, '/api/stats/overview?range=24h', { jar });
    expect(res.status).toBe(200);
    expect(res.json.totals.requests).toBe(0);
    // Not 1 (a perfect score) and not 0 (a measured zero).
    expect(res.json.totals.successRate).toBeNull();
    expect(res.json.totals.p95LatencyMs).toBeNull();
    expect(res.json.totals.avgLatencyMs).toBeNull();
    expect(res.json.totals.avgTtftMs).toBeNull();
  });

  // ---- E: an empty log is distinguishable from nothing matching the filter ----
  it('separates an empty log from a filter that matches nothing', async () => {
    const empty = await call(base, '/api/requests?limit=10', { jar });
    expect(empty.status).toBe(200);
    expect(empty.json.requests).toEqual([]);
    expect(empty.json.total).toBe(0);
    expect(empty.json.matched).toBe(0);

    const filteredEmpty = await call(base, '/api/requests?limit=10&status=error', { jar });
    expect(filteredEmpty.json.total).toBe(0);
    expect(filteredEmpty.json.matched).toBe(0);
  });

  // ---- K: server-side pagination that keeps its filters ---------------------
  it('pages through the filtered log without presenting a page as the whole log', async () => {
    for (let index = 0; index < 7; index += 1) await chat();

    const first = await call(base, '/api/requests?limit=3', { jar });
    expect(first.status).toBe(200);
    expect(first.json.requests).toHaveLength(3);
    expect(first.json.hasMore).toBe(true);
    expect(first.json.total).toBe(7);
    expect(first.json.matched).toBe(7);

    const second = await call(base, `/api/requests?limit=3&offset=${first.json.offset + 3}`, { jar });
    expect(second.json.requests).toHaveLength(3);
    expect(second.json.hasMore).toBe(true);
    // No record appears on two pages.
    const firstIds = first.json.requests.map((row: { id: string }) => row.id);
    expect(second.json.requests.map((row: { id: string }) => row.id).filter((id: string) => firstIds.includes(id))).toEqual([]);

    const third = await call(base, `/api/requests?limit=3&offset=${second.json.offset + 3}`, { jar });
    expect(third.json.requests).toHaveLength(1);
    expect(third.json.hasMore).toBe(false);

    // A filter over a populated log: total still counts the whole log, matched
    // counts the selection.
    const filtered = await call(base, '/api/requests?limit=3&status=error', { jar });
    expect(filtered.json.requests).toEqual([]);
    expect(filtered.json.total).toBe(7);
    expect(filtered.json.matched).toBe(0);

    const searched = await call(base, '/api/requests?limit=3&search=no-such-model', { jar });
    expect(searched.json.total).toBe(7);
    expect(searched.json.matched).toBe(0);

    const byModel = await call(base, '/api/requests?limit=3&search=mock-model', { jar });
    expect(byModel.json.matched).toBe(7);
    expect(byModel.json.requests).toHaveLength(3);
    expect(byModel.json.hasMore).toBe(true);
  });

  it('reports a measured rate and latency once requests exist', async () => {
    const res = await call(base, '/api/stats/overview?range=24h', { jar });
    expect(res.json.totals.requests).toBe(7);
    expect(res.json.totals.successRate).toBe(1);
    expect(typeof res.json.totals.p95LatencyMs).toBe('number');
    expect(res.json.totals.p95LatencyMs).toBeGreaterThanOrEqual(0);
    expect(typeof res.json.totals.avgLatencyMs).toBe('number');
    // The provider breakdown is measured, not a placeholder.
    const provider = res.json.providers.find((entry: { providerName: string }) => entry.providerName === 'local');
    expect(provider.requests).toBe(7);
    expect(provider.successRate).toBe(1);
  });

  it('does not fall through from a disabled alias to an identically named model', async () => {
    const { resolveRoute } = await import('../src/routing.ts');
    expect(resolveRoute('mock-model').targets.length).toBeGreaterThan(0);
    const result = await call(base, '/api/routes', {
      method: 'POST', jar, body: { alias: 'mock-model', strategy: 'priority', targets: [{ providerId, model: 'mock-model' }] },
    });
    expect(result.status).toBe(201);
    const row = (await routes()).find(item => item.alias === 'mock-model')!;
    await call(base, '/api/routes/' + row.id, { method: 'PATCH', jar, body: { enabled: false } });
    expect(resolveRoute('mock-model').targets).toEqual([]);
    await call(base, '/api/routes/' + row.id, { method: 'DELETE', jar });
  });

  // ---- J: enable/disable keeps the server's state and explains a refusal -----
  it('applies a route enable and disable and reports the resulting state', async () => {
    const created = await call(base, '/api/routes', {
      method: 'POST',
      jar,
      body: { alias: 'toggle-me', strategy: 'priority', targets: [{ providerId, model: 'mock-model' }] },
    });
    expect(created.status).toBe(201);
    const route = (await routes()).find((entry) => entry.alias === 'toggle-me')!;
    expect(route.enabled).toBe(true);

    const disabled = await call(base, `/api/routes/${route.id}`, { method: 'PATCH', jar, body: { enabled: false } });
    expect(disabled.status).toBe(200);
    expect(disabled.json.route.enabled).toBe(false);
    expect((await routes()).find((entry) => entry.alias === 'toggle-me')!.enabled).toBe(false);

    const enabled = await call(base, `/api/routes/${route.id}`, { method: 'PATCH', jar, body: { enabled: true } });
    expect(enabled.status).toBe(200);
    expect((await routes()).find((entry) => entry.alias === 'toggle-me')!.enabled).toBe(true);
  });

  it('refuses to enable a route whose targets were pruned, and can still disable it', async () => {
    const doomed = await call(base, '/api/providers', {
      method: 'POST',
      jar,
      body: { name: 'doomed', kind: 'openai', baseUrl: 'http://127.0.0.1:9/v1', syncModels: false },
    });
    expect(doomed.status).toBe(201);
    const created = await call(base, '/api/routes', {
      method: 'POST',
      jar,
      body: { alias: 'pruned', strategy: 'priority', targets: [{ providerId: doomed.json.provider.id, model: 'gone' }] },
    });
    expect(created.status).toBe(201);
    const route = (await routes()).find((entry) => entry.alias === 'pruned')!;

    const removed = await call(base, `/api/providers/${doomed.json.provider.id}?removeTargets=true`, { method: 'DELETE', jar });
    expect(removed.status).toBe(200);
    const pruned = (await routes()).find((entry) => entry.alias === 'pruned')!;
    expect(pruned.targets).toEqual([]);
    expect(pruned.enabled).toBe(false);

    // Enabling it would route nothing, so it is refused with a reason the
    // interface can show — not a bare 400 about targets the operator did not edit.
    const refused = await call(base, `/api/routes/${route.id}`, { method: 'PATCH', jar, body: { enabled: true } });
    expect(refused.status).toBe(400);
    expect(refused.json.error.code).toBe('route_without_targets');
    expect(refused.json.error.message).toContain('no targets left');
    expect((await routes()).find((entry) => entry.alias === 'pruned')!.enabled).toBe(false);

    // Disabling it is always allowed: the switch must not be stuck.
    const disable = await call(base, `/api/routes/${route.id}`, { method: 'PATCH', jar, body: { enabled: false } });
    expect(disable.status).toBe(200);
  });

  it('still validates a full route edit', async () => {
    const route = (await routes()).find((entry) => entry.alias === 'rr')!;
    const empty = await call(base, `/api/routes/${route.id}`, { method: 'PATCH', jar, body: { targets: [] } });
    expect(empty.status).toBe(400);
    expect(empty.json.error.message).toBe('Add at least one target.');
    const unknownProvider = await call(base, `/api/routes/${route.id}`, {
      method: 'PATCH',
      jar,
      body: { targets: [{ providerId: 'prov_does_not_exist', model: 'x' }] },
    });
    expect(unknownProvider.status).toBe(400);
    // The route is untouched by both refusals.
    const after = (await routes()).find((entry) => entry.alias === 'rr')!;
    expect(after.targets).toEqual([{ providerId, model: 'mock-model', providerName: 'local', circuit: expect.anything() }]);
  });

  // ---- the capability descriptor does not invent a route price --------------
  it('does not advertise a price for a route alias', async () => {
    const res = await call(base, '/v1/gateway/capabilities', { bearer: apiKey });
    expect(res.status).toBe(200);
    const alias = res.json.models.find((model: { id: string; source: string }) => model.id === 'rr' && model.source === 'route');
    expect(alias).toBeTruthy();
    // A route has no price of its own; whichever target serves it sets the price.
    expect(alias.inputPrice).toBeNull();
    expect(alias.outputPrice).toBeNull();
  });
});
