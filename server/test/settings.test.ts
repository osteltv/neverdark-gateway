import * as transport from '../src/mcpTransport.ts';
import { vi } from 'vitest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { appendFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// A throwaway data directory per test file, set before any module reads config.
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-settings-'));
process.env.NDG_DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'silent';

function startUpstream(): Promise<{ server: http.Server; port: number }> {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/v1/models') {
      if (req.headers.authorization !== 'Bearer sk-test') { res.writeHead(401); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'alpha' }] }));
    }
    if (url.pathname === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
        }),
      );
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{}');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port }));
  });
}

interface Jar {
  cookie: string;
  csrf: string;
}

async function call(base: string, path: string, options: { method?: string; body?: unknown; jar?: Jar; bearer?: string } = {}) {
  const headers: Record<string, string> = {};
  // Fastify rejects an empty body when the content type claims JSON, so only set
  // it when a body is actually sent.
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

function jarFrom(response: { setCookie: string[]; json: any }): Jar {
  return { cookie: response.setCookie.map((entry) => entry.split(';')[0]).join('; '), csrf: response.json.csrfToken };
}

describe('operator settings', () => {
  let app: Awaited<ReturnType<typeof import('../src/index.ts').buildServer>>;
  let base = '';
  let upstream: http.Server;
  let jar: Jar;
  let secondJar: Jar;
  let apiKey = '';
  let providerId = '';
  let db: typeof import('../src/db.ts').db;

  beforeAll(async () => {
    const started = await startUpstream();
    upstream = started.server;
    const { buildServer } = await import('../src/index.ts');
    db = (await import('../src/db.ts')).db;
    app = await buildServer();
    await app.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

    const setup = await call(base, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'admin', password: 'integration-passphrase' },
    });
    expect(setup.status).toBe(200);
    jar = jarFrom(setup);
    secondJar = jar;
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  it('reports the previous behaviour as the defaults', async () => {
    const settings = await call(base, '/api/system/settings', { jar });
    expect(settings.status).toBe(200);
    expect(settings.json.settings).toMatchObject({
      requestLogging: true,
      retentionDays: 0,
      sessionTtlHours: 12,
      defaultKeyBudgetUsd: 'unlimited',
      onboardingDismissed: false,
    });
  });

  it('shows every unfinished onboarding step on a fresh installation', async () => {
    const onboarding = await call(base, '/api/system/onboarding', { jar });
    expect(onboarding.status).toBe(200);
    const steps = onboarding.json.steps as { id: string; done: boolean }[];
    expect(steps.map((step) => step.id)).toEqual(['administrator', 'provider', 'models', 'route', 'client', 'request']);
    expect(steps.find((step) => step.id === 'administrator')?.done).toBe(true);
    expect(steps.filter((step) => step.done)).toHaveLength(1);
    expect(onboarding.json.completed).toBe(1);
    expect(onboarding.json.total).toBe(6);
  });

  it('opens the guided setup on a fresh installation and resumes where it was left', async () => {
    const fresh = await call(base, '/api/system/onboarding', { jar });
    expect(fresh.json.wizard).toMatchObject({
      step: 'welcome',
      skipped: [],
      completedAt: null,
      dismissedAt: null,
      configured: false,
      autoLaunch: true,
      resumable: true,
    });

    const saved = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'provider', skipped: ['models'], completedAt: null, dismissedAt: null } },
    });
    expect(saved.status).toBe(200);
    expect(saved.json.settings.onboardingWizard).toEqual({ step: 'provider', skipped: ['models'], completedAt: null, dismissedAt: null });

    const resumed = await call(base, '/api/system/onboarding', { jar });
    expect(resumed.json.wizard).toMatchObject({ step: 'provider', skipped: ['models'], autoLaunch: true, resumable: true });

    const badStep = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'nowhere', skipped: [], completedAt: null, dismissedAt: null } },
    });
    expect(badStep.status).toBe(400);
    const badSkip = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'provider', skipped: ['welcome'], completedAt: null, dismissedAt: null } },
    });
    expect(badSkip.status).toBe(400);
  });

  it('rejects an invalid value without half-applying the update', async () => {
    const bad = await call(base, '/api/system/settings', { method: 'PATCH', jar, body: { sessionTtlHours: 0, retentionDays: 5 } });
    expect(bad.status).toBe(400);
    const settings = await call(base, '/api/system/settings', { jar });
    expect(settings.json.settings.retentionDays).toBe(0);
  });

  it('records provider connection tests as persisted evidence', async () => {
    const provider = await call(base, '/api/providers', {
      method: 'POST',
      jar,
      body: { name: 'mock', kind: 'openai', baseUrl: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1`, apiKey: 'sk-test' },
    });
    expect(provider.status).toBe(201);
    providerId = provider.json.provider.id;
    expect(provider.json.provider.lastTestOk).toBeNull();

    const tested = await call(base, `/api/providers/${providerId}/test`, { method: 'POST', jar });
    expect(tested.json.ok).toBe(true);

    const providers = await call(base, '/api/providers', { jar });
    const stored = providers.json.providers.find((entry: { id: string }) => entry.id === providerId);
    expect(stored.lastTestOk).toBe(true);
    expect(stored.lastTestAt).toBeGreaterThan(0);

    const onboarding = await call(base, '/api/system/onboarding', { jar });
    const providerStep = onboarding.json.steps.find((step: { id: string }) => step.id === 'provider');
    expect(providerStep.done).toBe(true);
    expect(providerStep.at).toBeGreaterThan(0);
    const modelsStep = onboarding.json.steps.find((step: { id: string }) => step.id === 'models');
    expect(modelsStep.done).toBe(true);
  });

  it('completes the checklist from real configuration and a real request', async () => {
    const key = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'test' } });
    apiKey = key.json.key;

    const route = await call(base, '/api/routes', {
      method: 'POST',
      jar,
      body: { alias: 'fast', strategy: 'priority', targets: [{ providerId, model: 'alpha' }] },
    });
    expect(route.status).toBe(201);

    const client = await call(base, '/api/clients/claude-code/provision', { method: 'POST', jar });
    expect([200, 201]).toContain(client.status);

    const chat = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'fast', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(chat.status).toBe(200);

    const onboarding = await call(base, '/api/system/onboarding', { jar });
    expect(onboarding.json.completed).toBe(6);
    expect((onboarding.json.steps as { done: boolean }[]).every((step) => step.done)).toBe(true);
  });

  it('never forces a configured installation through the guided setup', async () => {
    const onboarding = await call(base, '/api/system/onboarding', { jar });
    expect(onboarding.json.wizard).toMatchObject({ configured: true, autoLaunch: false });
  });

  it('records leaving and finishing the guided setup', async () => {
    const left = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'route', skipped: [], completedAt: null, dismissedAt: 1700000000000 } },
    });
    expect(left.status).toBe(200);
    const afterLeave = await call(base, '/api/system/onboarding', { jar });
    expect(afterLeave.json.wizard).toMatchObject({ autoLaunch: false, resumable: true, dismissedAt: 1700000000000 });

    const finished = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'complete', skipped: [], completedAt: 1700000000001, dismissedAt: 1700000000000 } },
    });
    expect(finished.status).toBe(200);
    // Finishing clears the "come back later" mark, so the wizard cannot reopen itself.
    expect(finished.json.settings.onboardingWizard).toMatchObject({ completedAt: 1700000000001, dismissedAt: null });
    const afterFinish = await call(base, '/api/system/onboarding', { jar });
    expect(afterFinish.json.wizard).toMatchObject({ autoLaunch: false, resumable: false });
  });

  it('stops writing request rows when recording is off, without losing key accounting', async () => {
    const before = await call(base, '/api/keys', { jar });
    const keyBefore = before.json.keys.find((entry: { name: string }) => entry.name === 'test');
    const rowsBefore = await call(base, '/api/requests', { jar });

    const off = await call(base, '/api/system/settings', { method: 'PATCH', jar, body: { requestLogging: false } });
    expect(off.json.settings.requestLogging).toBe(false);

    const chat = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'fast', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(chat.status).toBe(200);

    const rowsAfter = await call(base, '/api/requests', { jar });
    expect(rowsAfter.json.requests).toHaveLength(rowsBefore.json.requests.length);

    const after = await call(base, '/api/keys', { jar });
    const keyAfter = after.json.keys.find((entry: { name: string }) => entry.name === 'test');
    expect(keyAfter.requestCount).toBe(keyBefore.requestCount + 1);

    const on = await call(base, '/api/system/settings', { method: 'PATCH', jar, body: { requestLogging: true } });
    expect(on.json.settings.requestLogging).toBe(true);
    await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'fast', messages: [{ role: 'user', content: 'hi again' }] },
    });
    const recorded = await call(base, '/api/requests', { jar });
    expect(recorded.json.requests).toHaveLength(rowsAfter.json.requests.length + 1);
  });

  it('prunes request history older than the retention window', async () => {
    const insert = db.prepare(
      `INSERT INTO requests (id, ts, endpoint, status, http_status, prompt_tokens, completion_tokens, cost_usd, unpriced, latency_ms, stream)
       VALUES (?, ?, '/v1/chat/completions', 'success', 200, 0, 0, 0, 1, 1, 0)`,
    );
    const old = Date.now() - 10 * 24 * 60 * 60 * 1000;
    insert.run('req_old_1', old);
    insert.run('req_old_2', old);
    const before = await call(base, '/api/requests', { jar });
    expect(before.json.requests.length).toBeGreaterThanOrEqual(2);

    const saved = await call(base, '/api/system/settings', { method: 'PATCH', jar, body: { retentionDays: 1 } });
    expect(saved.status).toBe(200);
    expect(saved.json.pruned).toBe(2);

    const after = await call(base, '/api/requests', { jar });
    expect(after.json.requests.some((row: { id: string }) => row.id.startsWith('req_old_'))).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS count FROM requests WHERE id LIKE 'req_old_%'").get()).toEqual({ count: 0 });

    // Restore "keep everything" so later assertions are unaffected.
    await call(base, '/api/system/settings', { method: 'PATCH', jar, body: { retentionDays: 0 } });
  });

  it('applies a new session lifetime to sessions created afterwards', async () => {
    const saved = await call(base, '/api/system/settings', { method: 'PATCH', jar, body: { sessionTtlHours: 2 } });
    expect(saved.json.settings.sessionTtlHours).toBe(2);

    const login = await call(base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'integration-passphrase' },
    });
    expect(login.status).toBe(200);
    const session = db.prepare('SELECT created_at, expires_at FROM sessions ORDER BY created_at DESC LIMIT 1').get() as {
      created_at: number;
      expires_at: number;
    };
    expect(Math.round((session.expires_at - session.created_at) / 3_600_000)).toBe(2);
    secondJar = jarFrom(login);
  });

  it('signs out every other session on request', async () => {
    const sessionsBefore = db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number };
    expect(sessionsBefore.count).toBeGreaterThanOrEqual(2);

    const revoked = await call(base, '/api/auth/sessions/revoke-others', { method: 'POST', jar });
    expect(revoked.status).toBe(200);
    expect(revoked.json.revoked).toBeGreaterThanOrEqual(1);

    const other = await call(base, '/api/auth/session', { jar: secondJar });
    expect(other.json.authenticated).toBe(false);
    const mine = await call(base, '/api/auth/session', { jar });
    expect(mine.json.authenticated).toBe(true);
  });

  it('creates, lists, downloads and deletes a database backup', async () => {
    const created = await call(base, '/api/system/backups', { method: 'POST', jar });
    expect(created.status).toBe(201);
    const name = created.json.backup.name as string;
    expect(existsSync(join(dataDir, 'backups', name))).toBe(true);
    expect(created.json.backups.some((entry: { name: string }) => entry.name === name)).toBe(true);

    const download = await fetch(`${base}/api/system/backups/${name}`, { headers: { cookie: jar.cookie } });
    expect(download.status).toBe(200);
    const header = Buffer.from(await download.arrayBuffer()).subarray(0, 16).toString('utf8');
    expect(header).toBe('SQLite format 3\u0000');

    const removed = await call(base, `/api/system/backups/${name}`, { method: 'DELETE', jar });
    expect(removed.status).toBe(200);
    expect(existsSync(join(dataDir, 'backups', name))).toBe(false);
  });

  it('refuses to serve a backup name that is not one of its own', async () => {
    const traversal = await fetch(`${base}/api/system/backups/..%2F..%2Fneverdark.db`, { headers: { cookie: jar.cookie } });
    expect(traversal.status).toBe(404);
  });

  it('reports diagnostics without exposing credentials', async () => {
    const diagnostics = await call(base, '/api/system/diagnostics', { jar });
    expect(diagnostics.status).toBe(200);
    expect(diagnostics.json.version).toBeTruthy();
    expect(diagnostics.json.database.bytes).toBeGreaterThan(0);
    expect(diagnostics.text).not.toContain('sk-test');
    expect(diagnostics.text).not.toContain('integration-passphrase');
  });

  it('applies the default budget to a new key and leaves explicit budgets alone', async () => {
    await call(base, '/api/system/settings', { method: 'PATCH', jar, body: { defaultKeyBudgetUsd: 2.5 } });
    const withDefault = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'defaulted' } });
    expect(withDefault.json.budgetUsd).toBe(2.5);
    const explicit = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'explicit', budgetUsd: 9 } });
    expect(explicit.json.budgetUsd).toBe(9);
    await call(base, '/api/system/settings', { method: 'PATCH', jar, body: { defaultKeyBudgetUsd: 'unlimited' } });
  });

  it('rotates standalone keys without changing budget or disclosing them again', async () => {
    const created = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'rotate-check', budgetUsd: 3 } });
    const list = async () => (await call(base, '/api/keys', { jar })).json.keys;
    const key = (await list()).find((item: any) => item.name === 'rotate-check');
    const rotated = await call(base, '/api/keys/' + key.id + '/rotate', { method: 'POST', jar });
    expect((await call(base, '/v1/models', { bearer: created.json.key })).status).toBe(401);
    expect((await call(base, '/v1/models', { bearer: rotated.json.key })).status).toBe(200);
    const keys = await list();
    expect(JSON.stringify(keys)).not.toContain(rotated.json.key);
    expect(keys.find((item: any) => item.id === key.id).budgetUsd).toBe(3);
  });

  it('enforces the configured limit per key across authenticated requests', async () => {
    const change = (requestsPerMinute: number) => call(base, '/api/system/settings', { method: 'PATCH', jar, body: { requestsPerMinute } });
    expect((await change(0)).status).toBe(400);
    expect((await change(1)).status).toBe(200);
    try {
      const issue = async (name: string) => (await call(base, '/api/keys', { method: 'POST', jar, body: { name } })).json.key;
      const bearer = await issue('limited');
      expect((await call(base, '/v1/models', { bearer })).status).toBe(200);
      expect((await call(base, '/v1/models', { bearer })).status).toBe(429);
      expect((await call(base, '/v1/models', { bearer: await issue('independent') })).status).toBe(200);
    } finally {
      await change(120);
    }
  });

  it('persists the settings across a restart', async () => {
    await call(base, '/api/system/settings', { method: 'PATCH', jar, body: { onboardingDismissed: true, retentionDays: 30 } });
    await app.close();

    const { buildServer } = await import('../src/index.ts');
    const restarted = await buildServer();
    await restarted.listen({ port: 0, host: '127.0.0.1' });
    base = `http://127.0.0.1:${(restarted.server.address() as AddressInfo).port}`;

    const login = await call(base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'integration-passphrase' },
    });
    expect(login.status).toBe(200);
    const session = jarFrom(login);

    const settings = await call(base, '/api/system/settings', { jar: session });
    expect(settings.json.settings.retentionDays).toBe(30);
    expect(settings.json.settings.onboardingDismissed).toBe(true);
    expect(settings.json.settings.sessionTtlHours).toBe(2);
    app = restarted;
    jar = session;
  });

  it('keeps the stored master key so provider credentials survive a restart', async () => {
    const providers = await call(base, '/api/providers', { jar });
    expect(providers.json.providers).toHaveLength(1);
    expect(providers.json.providers[0].hasApiKey).toBe(true);
    expect(readFileSync(join(dataDir, 'master.key'), 'utf8').length).toBeGreaterThan(0);
  });
  it('rejects stale download and install actions before starting work', async () => {
    const {getUpdateManager}=await import('../src/updates/index.ts');
    const manager=getUpdateManager();
    const current=manager.status();
    const offer={version:'9.9.9',sha256:'a'.repeat(64),notes:null,size:100,releasedAt:null,downloadUrl:'https://example.invalid/setup',minimumVersion:'0.2.3'};
    const read=vi.spyOn(manager,'status');
    try {
      for (const action of ['install','download']) {
        read.mockReturnValue({...current,canInstall:true,state:action==='install'?'downloaded':'available',available:offer});
        for(const body of [{},{version:offer.version,sha256:'b'.repeat(64)},{version:'9.9.8',sha256:offer.sha256}]) {
          const res=await call(base,'/api/system/updates/'+action,{method:'POST',jar,body});
          expect(res.status).toBe(409);
          expect(res.json.error.code).toBe('offer_changed');
        }
      }
    } finally { read.mockRestore(); }
  });

  it('runs only authenticated, confirmed MCP calls with validated arguments and responses', async () => {
    let calls = 0;
    const fixture = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const { method, id, params } = JSON.parse(raw);
      if (method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
      const inputSchema = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] };
      let result: unknown = { protocolVersion: '2025-06-18' };
      if (method === 'tools/list') result = { tools: [{ name: 'echo', inputSchema }] };
      if (method === 'tools/call') {
        calls++;
        result = { content: [{ type: 'text', text: params.arguments.text === 'bad' ? 42 : params.arguments.text }] };
      }
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
    await new Promise<void>(resolve => fixture.listen(0, '127.0.0.1', resolve));
    try {
      const url = 'http://127.0.0.1:' + (fixture.address() as AddressInfo).port;
      vi.spyOn(transport,'postMcp').mockImplementation((_,headers,body,signal) => fetch(url,{method:'POST',headers,body,signal}));
      const created = await call(base, '/api/mcp', { jar, method: 'POST', body: { name: 'fixture', url:'https://8.8.8.8' } });
      const path = '/api/mcp/' + created.json.server.id;
      const refresh = await call(base, path + '/refresh', { jar, method: 'POST' });
      const body = { checkedAt: refresh.json.server.checkedAt, name: 'echo', arguments: { text: 'hello' }, confirmed: true };
      const invoke = (data: unknown) => call(base, path + '/call', { jar, method: 'POST', body: data });
      expect((await call(base, path + '/call', { method: 'POST', body })).status).toBe(401);
      expect((await invoke({ ...body, confirmed: false })).status).toBe(400);
      const invalid=await invoke({ ...body, arguments: { text: 42 } });
      expect(invalid.status).toBe(400);
      expect(invalid.json.error.code).toBe('mcp_invalid_arguments');
      expect(calls).toBe(0);
      expect((await invoke(body)).json.text).toBe('hello');
      const malformed=await invoke({ ...body, arguments: { text: 'bad' } });
      expect(malformed.status).toBe(502);
      expect(malformed.json.error.code).toBe('mcp_invalid_response');
      expect(calls).toBe(2);
    } finally { vi.restoreAllMocks(); fixture.close(); }
  });

  it('schedules private backups, rejects tampering and restores transactionally with a recovery copy', async () => {
    const { scheduleTick, listBackups, applyPendingRestore } = await import('../src/backups.ts');
    const { getSetting, setSetting, db } = await import('../src/db.ts');
    const patch = (backupIntervalHours: number) =>
      call(base, '/api/system/settings', { method: 'PATCH', jar, body: { backupIntervalHours } });
    expect((await patch(2)).status).toBe(400);
    expect((await patch(6)).status).toBe(200);
    await scheduleTick();
    await scheduleTick();
    const entries = listBackups().filter(entry => entry.name.startsWith('neverdark-scheduled-'));
    expect(entries).toHaveLength(1);
    const request = (name: string, password = 'integration-passphrase') =>
      call(base, '/api/system/restore', { method: 'POST', jar, body: { name, confirm: name, password } });
    expect((await request(entries[0].name, 'incorrect')).status).toBe(403);
    expect((await request(entries[0].name)).status).toBe(200);
    appendFileSync(join(dataDir, 'backups', entries[0].name), 'tampered');
    await applyPendingRestore();
    expect(getSetting('restoreStatus')).toContain('failed');
    const created = await call(base, '/api/system/backups', { method: 'POST', jar });
    expect((await request(created.json.backup.name)).status).toBe(200);
    setSetting('backupIntervalHours', '24');
    const keys = db.prepare('SELECT id, spend_usd FROM api_keys ORDER BY id').all();
    await applyPendingRestore();
    expect(getSetting('restoreStatus')).toContain('Restored');
    expect(getSetting('backupIntervalHours')).toBe('6');
    expect(listBackups().some(entry => entry.name.includes('-recovery-'))).toBe(true);
    expect(db.prepare('SELECT id, spend_usd FROM api_keys ORDER BY id').all()).toEqual(keys);
    expect(db.prepare('SELECT * FROM sessions').all()).toHaveLength(0);
  });
});
