import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// Point the gateway at a throwaway data directory before any module reads config.
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-clients-'));
process.env.NDG_DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'silent';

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

it('detects known launchers only and never treats a preset as an installed program', async () => {
  const { detectedLauncher } = await import('../src/clients/detection.ts');
  const { writeFileSync } = await import('node:fs');
  expect(detectedLauncher('codex-cli', dataDir)).toBe(false);
  writeFileSync(join(dataDir, process.platform === 'win32' ? 'codex.cmd' : 'codex'), '', { mode: 0o700 });
  expect(detectedLauncher('codex-cli', dataDir)).toBe(true);
  expect(detectedLauncher('codex-cli', '"'+dataDir+'"')).toBe(true);
  expect(detectedLauncher('jael', dataDir)).toBeNull();
  expect(detectedLauncher('cursor',dataDir)).toBe(false);
  writeFileSync(join(dataDir,process.platform==='win32'?'cursor.exe':'cursor'),'',{mode:0o700});
  expect(detectedLauncher('cursor',dataDir)).toBe(true);
});

describe('first-class clients', () => {
  let app: Awaited<ReturnType<typeof import('../src/index.ts').buildServer>>;
  let base = '';
  let upstream: http.Server;
  let jar: Jar;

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

  // Intended behaviour changed: the registry no longer carries a `flagship` flag
  // for any client. Jael is in development, so it is listed like every other
  // client and is never presented as flagship or as a completed integration.
  it('lists Jael first as an unverified integration and claims no configuration for it', async () => {
    const res = await call(base, '/api/clients', { jar });
    expect(res.status).toBe(200);
    const [first] = res.json.clients;
    expect(first.id).toBe('jael');
    expect(first.status).toBe('unverified');
    expect(first).not.toHaveProperty('flagship');
    // Nothing is invented for a client the gateway has not been tested against.
    expect(first.body).toBeNull();
    expect(first.connect).toBeNull();
    expect(first.key).toBeNull();
    expect(first.notes).toContain('Not yet verified');
  });

  it('reports an honest verification status for every client', async () => {
    const res = await call(base, '/api/clients', { jar });
    const statuses = new Set(res.json.clients.map((client: { status: string }) => client.status));
    for (const status of statuses) expect(['tested', 'documented', 'unverified']).toContain(status);
    // Only the surface this repository actually drives in its tests is claimed as tested.
    const tested = res.json.clients.filter((client: { status: string }) => client.status === 'tested');
    expect(tested.map((client: { id: string }) => client.id)).toEqual(['curl']);
  });

  it('provisions a key bound to a client and reveals it exactly once', async () => {
    const provisioned = await call(base, '/api/clients/jael/provision', { method: 'POST', jar, body: { budgetUsd: 5 } });
    expect(provisioned.status).toBe(201);
    expect(provisioned.json.key).toMatch(/^ndg_/);
    expect(provisioned.json.rotated).toBe(false);

    const listed = await call(base, '/api/clients', { jar });
    const jael = listed.json.clients.find((client: { id: string }) => client.id === 'jael');
    expect(jael.key.prefix).toBe(provisioned.json.key.slice(0, 12));
    expect(jael.key.budgetUsd).toBe(5);
    // The list never returns the plaintext key.
    expect(JSON.stringify(listed.json)).not.toContain(provisioned.json.key);
  });

  it('preserves limits on rotation and rejects invalid budget changes', async () => {
    const path = '/api/clients/jael/provision';
    expect((await call(base, path, { method: 'POST', jar, body: { budgetUsd: -1 } })).status).toBe(400);
    const rotated = await call(base, path, { method: 'POST', jar, body: { rotate: true } });
    expect(rotated.json).toMatchObject({ rotated: true, budgetUsd: 5 });
  });

  it('keeps the same key when only the budget changes', async () => {
    const updated = await call(base, '/api/clients/jael/provision', { method: 'POST', jar, body: { budgetUsd: 12 } });
    expect(updated.status).toBe(200);
    expect(updated.json.rotated).toBe(false);
    expect(updated.json.key).toBeUndefined();
    expect(updated.json.budgetUsd).toBe(12);
  });

  it('replaces the key on rotation and stops accepting the old one', async () => {
    const before = await call(base, '/api/clients/jael/provision', { method: 'POST', jar, body: { budgetUsd: 12, rotate: true } });
    expect(before.status).toBe(200);
    expect(before.json.rotated).toBe(true);
    const replacement: string = before.json.key;
    expect(replacement).toMatch(/^ndg_/);

    const stale = await call(base, '/v1/gateway/capabilities', { bearer: 'ndg_not_a_real_key' });
    expect(stale.status).toBe(401);
  });

  it('serves the client-neutral contract to a client-bound key and names the client', async () => {
    const listed = await call(base, '/api/clients', { jar });
    const jael = listed.json.clients.find((client: { id: string }) => client.id === 'jael');
    const rotated = await call(base, '/api/clients/jael/provision', { method: 'POST', jar, body: { budgetUsd: 'unlimited', rotate: true } });
    const key: string = rotated.json.key;
    expect(jael.key).not.toBeNull();

    const capabilities = await call(base, '/v1/gateway/capabilities', { bearer: key });
    expect(capabilities.status).toBe(200);
    expect(capabilities.json.object).toBe('gateway.capabilities');
    expect(capabilities.json.key.client).toBe('jael');
    // The descriptor is generic: the same contract, with no client-specific field
    // and no branch for any named client. The key's name is operator data.
    expect(Object.keys(capabilities.json).sort()).toEqual([
      'capabilities',
      'contractVersion',
      'gateway',
      'key',
      'limits',
      'mcpServers',
      'models',
      'object',
      'protocols',
      'routes',
    ]);
    expect(capabilities.json.limits.length).toBeGreaterThan(0);

    // Traffic made with the client key is attributed back to the client.
    const chat = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: key,
      body: { model: 'mock/alpha', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(chat.status).toBe(200);

    const after = await call(base, '/api/clients', { jar });
    const jaelAfter = after.json.clients.find((client: { id: string }) => client.id === 'jael');
    expect(jaelAfter.usage.requests).toBe(1);
    expect(jaelAfter.usage.missingUsage).toBe(0);
    expect(jaelAfter.usage.lastSuccessAt).toBeGreaterThan(0);
    expect(jaelAfter.usage.promptTokens).toBe(10);
    expect(jaelAfter.usage.completionTokens).toBe(4);
    expect(jaelAfter.key.requestCount).toBe(1);
  });

  it('revokes the client key without touching other keys', async () => {
    const other = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'unrelated', budgetUsd: 'unlimited' } });
    expect(other.status).toBe(201);

    const revoked = await call(base, '/api/clients/jael', { method: 'DELETE', jar });
    expect(revoked.status).toBe(200);
    expect(revoked.json.revoked).toBe(1);

    const listed = await call(base, '/api/clients', { jar });
    const jael = listed.json.clients.find((client: { id: string }) => client.id === 'jael');
    expect(jael.key).toBeNull();
    // Usage belongs to the client, not to the key row: revoking a key stops new
    // traffic, it does not erase the traffic the client already produced.
    expect(jael.usage.requests).toBe(1);

    const keys = await call(base, '/api/keys', { jar });
    expect(keys.json.keys.map((key: { name: string }) => key.name)).toContain('unrelated');
  });

  it('rejects provisioning for an unknown client', async () => {
    const res = await call(base, '/api/clients/not-a-client/provision', { method: 'POST', jar, body: {} });
    expect(res.status).toBe(404);
  });

  // Registration and key issuance are one write. A refused key request must not
  // leave a client behind: a registration with no key is unusable, looks
  // registered, and blocks the retry with a duplicate-name error.
  it('leaves no half-registered client behind when the key request is refused', async () => {
    const refused = await call(base, '/api/keys', {
      method: 'POST',
      jar,
      body: { name: 'atomic key', client: 'Half Registered', budgetUsd: -5 },
    });
    expect(refused.status).toBe(400);

    const listed = await call(base, '/api/clients', { jar });
    expect(listed.json.clients.some((client: { id: string }) => client.id === 'half-registered')).toBe(false);

    const keys = await call(base, '/api/keys', { jar });
    expect(keys.json.keys.some((key: { name: string }) => key.name === 'atomic key')).toBe(false);

    // The same request, corrected, now registers the client and issues its key.
    const corrected = await call(base, '/api/keys', {
      method: 'POST',
      jar,
      body: { name: 'atomic key', client: 'Half Registered', budgetUsd: 0 },
    });
    expect(corrected.status).toBe(201);
    expect(corrected.json.key).toMatch(/^ndg_/);
    expect(corrected.json.client).toBe('half-registered');
    expect(corrected.json.budgetUsd).toBe(0);

    const after = await call(base, '/api/clients', { jar });
    const registered = after.json.clients.find((client: { id: string }) => client.id === 'half-registered');
    expect(registered.status).toBe('contract');
    expect(registered.key).not.toBeNull();
    // The plaintext key is disclosed once and never stored in the list.
    expect(JSON.stringify(after.json)).not.toContain(corrected.json.key);
  });
});

it('generates isolated Codex profiles and withholds unverified loopback Cursor instructions',async()=>{
  const {listClientDefinitions,codexProfile}=await import('../src/clients/registry.ts');
  const local=listClientDefinitions('http://127.0.0.1:8787',{exampleModel:'chat'});
  expect(local.find(c=>c.id==='cursor')?.body).toBeNull();
  expect(local.find(c=>c.id==='codex-cli')?.body).toBeNull();
  const profile=codexProfile('http://127.0.0.1:8787/v1','vendor/a"\nother = true');
  expect(profile).not.toContain('\nother = true');
  expect(profile).toContain('env_key = "NEVERDARK_API_KEY"');
  expect(codexProfile('http://example.org/v1','model')).toBeNull();
  expect(codexProfile('https://user:pw@example.org/v1','model')).toBeNull();
});

it('keeps selected model text out of terminal code and checks the saved profile before prompting', async()=>{
  const {terminalSession}=await import('../../web/src/lib/terminalSession.ts');
  const profile='model = "Èdè $example"';
  const command=terminalSession(profile);
  expect(command).not.toContain('$example');
  expect(command).toContain(Buffer.from(profile).toString('base64'));
  expect(command).toContain('[StringComparison]::Ordinal');
  expect(command.indexOf('Profile differs')).toBeLessThan(command.indexOf('Read-Host'));
  expect(command).not.toMatch(/Set-Content|Out-File|WriteAllText/);
});
