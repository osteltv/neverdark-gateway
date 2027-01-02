#!/usr/bin/env node
/**
 * End-to-end acceptance run against a real gateway process.
 *
 * Two suites, both driven over HTTP against a gateway started the way an operator
 * starts it (`node --import tsx server/src/index.ts`), on a throwaway NDG_DATA_DIR:
 *
 *   1. onboarding — a fresh install, the guided setup opened, every optional step
 *      skipped, setup finished and left again, and a restart proving the progress
 *      survives. Nothing is configured on the operator's behalf at any point.
 *   2. clients    — the six universal-client scenarios: register, attribute,
 *      isolate, refuse a forged identity, survive revocation, keep the presets
 *      working and apply changes without a restart.
 *
 * Only the upstream provider is mocked; every assertion goes through the gateway's
 * own HTTP surface, its real key authentication and its real request log.
 *
 *   node scripts/acceptance.mjs            # both suites
 *   node scripts/acceptance.mjs onboarding # one suite
 *
 * Exit code 0 only when every check passed.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv[2];
const USERNAME = 'operator';
const PASSWORD = 'acceptance-passphrase';

/* ------------------------------------------------------------------ harness */

const results = [];
let suite = '';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function eq(actual, expected, what) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

/** Assert the named fields of an object, ignoring any the caller did not name. */
function match(actual, expected, what) {
  for (const [key, value] of Object.entries(expected)) {
    eq(actual?.[key], value, `${what}.${key}`);
  }
}

async function check(name, body) {
  try {
    await body();
    results.push({ suite, name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (error) {
    results.push({ suite, name, ok: false, error: error.message });
    console.log(`  FAIL  ${name}\n        ${error.message}`);
  }
}

/* --------------------------------------------------------------- the pieces */

function freePort() {
  return new Promise((resolvePort) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

/** A mock OpenAI-compatible upstream. The only mocked component in this run. */
function startUpstream() {
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const parsed = body ? JSON.parse(body) : {};
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (url.pathname === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'alpha' }, { id: 'beta' }] }));
    }
    if (url.pathname === '/v1/chat/completions' && server.marker) {
      if (parsed.model !== 'alpha') return res.writeHead(404).end();
      const usage = { prompt_tokens:10, completion_tokens:4, total_tokens:14 };
      const message = { role:'assistant', content:server.marker };
      console.log('Fixture received chat, streaming:', parsed.stream);
      if (!parsed.stream) return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({choices:[{index:0,message,finish_reason:'stop'}],usage}));
      res.writeHead(200,{'content-type':'text/event-stream'});
      for (const chunk of [{choices:[{index:0,delta:message,finish_reason:null}]},{choices:[{index:0,delta:{},finish_reason:'stop'}],usage}])
        res.write('data: '+JSON.stringify(chunk)+'\n\n');
      return res.end('data: [DONE]\n\n');
    }
    if (url.pathname === '/v1/chat/completions') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          choices: [
            { index: 0, message: { role: 'assistant', content: `hello from ${parsed.model}` }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
        }),
      );
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
  });
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => done({ server, port: server.address().port }));
  });
}

async function startGateway(dataDir, port) {
  const env = {
    ...process.env,
    NDG_DATA_DIR: dataDir,
    PORT: String(port),
    HOST: '127.0.0.1',
    LOG_LEVEL: 'silent',
    NDG_START: '1',
  };
  // The run owns its data directory, so it must own the master key too.
  delete env.NDG_MASTER_KEY;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`gateway exited with ${child.exitCode}\n${stderr}`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return { child, base, stderr: () => stderr };
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  child.kill('SIGKILL');
  throw new Error(`gateway did not answer on ${base}\n${stderr}`);
}

async function stopGateway(gateway) {
  if (!gateway || gateway.child.exitCode !== null) return;
  await new Promise((done) => {
    gateway.child.once('exit', done);
    gateway.child.kill('SIGTERM');
    setTimeout(() => {
      gateway.child.kill('SIGKILL');
      done();
    }, 5000).unref();
  });
}

/** One HTTP call, with the session cookie and CSRF token carried like the UI does. */
async function call(base, path, options = {}) {
  const method = options.method ?? 'GET';
  const headers = { ...(options.headers ?? {}) };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.jar) {
    headers.cookie = options.jar.cookie;
    if (method !== 'GET') headers['x-csrf-token'] = options.jar.csrf;
  }
  if (options.bearer) headers.authorization = `Bearer ${options.bearer}`;
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json, text, setCookie };
}

/* ------------------------------------------------------------------ suites */

async function runOnboardingSuite(dataDir, port) {
  suite = 'onboarding';
  console.log('\nonboarding — fresh install, optional setup, nothing configured on the operator\'s behalf');

  let gateway = await startGateway(dataDir, port);
  let jar = null;
  const base = gateway.base;

  const onboarding = async () => {
    const res = await call(base, '/api/system/onboarding', { jar });
    eq(res.status, 200, 'GET /api/system/onboarding status');
    return res.json;
  };

  await check('a fresh install asks for the administrator account and has no seeded admin', async () => {
    const session = await call(base, '/api/auth/session');
    eq(session.status, 200, 'GET /api/auth/session status');
    eq(session.json.authenticated, false, 'authenticated');
    eq(session.json.setupRequired, true, 'setupRequired');
  });

  await check('claiming setup creates the single administrator and a second claim is refused', async () => {
    const setup = await call(base, '/api/auth/setup', { method: 'POST', body: { username: USERNAME, password: PASSWORD } });
    eq(setup.status, 200, 'POST /api/auth/setup status');
    jar = { cookie: setup.setCookie.map((entry) => entry.split(';')[0]).join('; '), csrf: setup.json.csrfToken };
    assert(jar.cookie.includes('ndg_session') || jar.cookie.length > 0, 'setup returned a session cookie');
    assert(Boolean(jar.csrf), 'setup returned a CSRF token');

    const second = await call(base, '/api/auth/setup', { method: 'POST', body: { username: 'intruder', password: 'another-passphrase' } });
    eq(second.status, 409, 'a second setup claim is refused');
  });

  await check('the guided setup opens by itself on an unconfigured gateway', async () => {
    const state = await onboarding();
    eq(state.wizard.autoLaunch, true, 'wizard.autoLaunch');
    eq(state.wizard.resumable, true, 'wizard.resumable');
    eq(state.wizard.completedAt, null, 'wizard.completedAt');
    eq(state.username, USERNAME, 'username');
    eq(state.steps.map((step) => step.id), ['administrator', 'provider', 'models', 'route', 'client', 'request'], 'checklist ids');
    eq(state.total, 6, 'total steps');
    eq(state.steps.filter((step) => step.done).map((step) => step.id), ['administrator'], 'only the administrator is done');
  });

  await check('setup progress is written with PATCH, and the wrong method cannot change it', async () => {
    // The contract: progress is a PATCH of the settings resource. A POST to the
    // same path is not a settings update and must not silently succeed.
    const wrong = await call(base, '/api/system/settings', {
      method: 'POST',
      jar,
      body: { onboardingWizard: { step: 'complete', skipped: [], completedAt: Date.now(), dismissedAt: null } },
    });
    eq(wrong.status, 404, 'POST /api/system/settings is not a settings update');
    const untouched = await onboarding();
    eq(untouched.wizard.completedAt, null, 'the rejected call did not write progress');
  });

  await check('every optional step can be skipped and setup finished without configuring anything', async () => {
    const optional = ['provider', 'models', 'route', 'client', 'request'];
    const finished = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'complete', skipped: optional, completedAt: Date.now(), dismissedAt: null } },
    });
    eq(finished.status, 200, 'PATCH /api/system/settings status');
    assert(finished.json.settings.onboardingWizard.completedAt > 0, 'completedAt was stored');
    eq(finished.json.settings.onboardingWizard.skipped, optional, 'skipped steps were stored');
  });

  await check('finishing setup created no provider, key, client, route or request', async () => {
    const providers = await call(base, '/api/providers', { jar });
    eq(providers.json.providers.length, 0, 'providers');
    const keys = await call(base, '/api/keys', { jar });
    eq(keys.json.keys.length, 0, 'api keys');
    const routes = await call(base, '/api/routes', { jar });
    eq(routes.json.routes.length, 0, 'routes');
    const requests = await call(base, '/api/requests', { jar });
    eq(requests.json.requests.length, 0, 'requests');
    const clients = await call(base, '/api/clients', { jar });
    eq(clients.json.clients.filter((client) => client.key !== null).length, 0, 'clients holding a key');
    eq(clients.json.clients.filter((client) => client.category === 'custom').length, 0, 'custom client registrations');
  });

  await check('the dashboard stays reachable after setup is finished', async () => {
    const state = await onboarding();
    eq(state.wizard.completedAt !== null, true, 'wizard.completedAt is set');
    eq(state.wizard.autoLaunch, false, 'the wizard does not reopen');
    eq(state.wizard.resumable, false, 'nothing is offered to resume');
    eq(state.wizard.configured, false, 'skipping setup is not reported as configuring the gateway');
    eq(state.completed, 1, 'only the administrator counts as done');

    // What the dashboard actually loads.
    const overview = await call(base, '/api/stats/overview', { jar });
    eq(overview.status, 200, 'GET /api/stats/overview status');
    const info = await call(base, '/api/system/info', { jar });
    eq(info.status, 200, 'GET /api/system/info status');
  });

  await check('leaving setup stops it reopening and keeps a way back in', async () => {
    const left = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'provider', skipped: ['models'], completedAt: null, dismissedAt: Date.now() } },
    });
    eq(left.status, 200, 'PATCH /api/system/settings status');

    const state = await onboarding();
    eq(state.wizard.completedAt, null, 'wizard.completedAt');
    eq(state.wizard.dismissedAt !== null, true, 'wizard.dismissedAt is set');
    eq(state.wizard.autoLaunch, false, 'autoLaunch');
    eq(state.wizard.resumable, true, 'resumable');
    eq(state.wizard.step, 'provider', 'the screen to resume on');
    eq(state.wizard.skipped, ['models'], 'the deferred step');
  });

  await check('progress that would mark a required step skippable is refused', async () => {
    const rejected = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'provider', skipped: ['administrator'], completedAt: null, dismissedAt: null } },
    });
    eq(rejected.status, 400, 'skipping the administrator step is refused');
    const unknown = await call(base, '/api/system/settings', {
      method: 'PATCH',
      jar,
      body: { onboardingWizard: { step: 'not-a-screen', skipped: [], completedAt: null, dismissedAt: null } },
    });
    eq(unknown.status, 400, 'an unknown screen is refused');
  });

  await check('setup progress survives a gateway restart', async () => {
    const before = await onboarding();
    await stopGateway(gateway);
    gateway = await startGateway(dataDir, port);
    const after = await call(gateway.base, '/api/system/onboarding', { jar });
    eq(after.status, 200, 'GET /api/system/onboarding after restart');
    eq(after.json.wizard.step, before.wizard.step, 'resumed screen');
    eq(after.json.wizard.skipped, before.wizard.skipped, 'deferred steps');
    eq(after.json.wizard.dismissedAt, before.wizard.dismissedAt, 'dismissal');
    eq(after.json.username, USERNAME, 'the administrator survived the restart');
    const session = await call(gateway.base, '/api/auth/session', { jar });
    eq(session.json.authenticated, true, 'the session still authenticates after a restart');
  });

  return { gateway, jar, base: gateway.base };
}

async function runClientSuite(state, upstream) {
  suite = 'clients';
  console.log('\nclients — the six universal-client scenarios');

  const { jar } = state;
  let base = state.base;
  let websiteKey = '';

  const clients = async () => {
    const res = await call(base, '/api/clients', { jar });
    eq(res.status, 200, 'GET /api/clients status');
    return res.json.clients;
  };
  const client = async (clientId) => {
    const found = (await clients()).find((entry) => entry.id === clientId);
    assert(found, `client ${clientId} is listed`);
    return found;
  };
  const chat = (bearer, extra = {}) =>
    call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer,
      headers: extra.headers,
      body: { model: 'mock/alpha', messages: [{ role: 'user', content: 'hi' }], ...(extra.body ?? {}) },
    });

  await check('the gateway has a provider to route through', async () => {
    const provider = await call(base, '/api/providers', {
      method: 'POST',
      jar,
      body: { name: 'mock', kind: 'openai', baseUrl: `http://127.0.0.1:${upstream.port}/v1`, apiKey: 'sk-test' },
    });
    eq(provider.status, 201, 'POST /api/providers status');
  });

  if (only === 'claude-code' || only === 'grok-build') {
    if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted') throw Error('Requires disposable VM');
    const {exerciseClient} = await import('./real-clients.mjs');
    await check(only, () => exerciseClient(only,base,jar,call,dataDir,upstream.server));
    return;
  }

  await check('scenario 1 — registers a custom client, issues its key and attributes a real request to it', async () => {
    const created = await call(base, '/api/clients', { method: 'POST', jar, body: { name: 'My Website' } });
    eq(created.status, 201, 'POST /api/clients status');
    match(created.json.client, { id: 'my-website', name: 'My Website' }, 'the registration');

    const provisioned = await call(base, '/api/clients/my-website/provision', { method: 'POST', jar, body: { budgetUsd: 'unlimited' } });
    eq(provisioned.status, 201, 'POST /api/clients/:id/provision status');
    assert(/^ndg_/.test(provisioned.json.key ?? ''), 'a plaintext gateway key was returned once');
    eq(provisioned.json.name, 'My Website key', 'the key name');
    websiteKey = provisioned.json.key;

    const answered = await chat(provisioned.json.key);
    eq(answered.status, 200, 'POST /v1/chat/completions status');
    eq(answered.json.choices[0].message.content, 'hello from alpha', 'the answer');

    const mine = await client('my-website');
    eq(mine.usage.requests, 1, 'requests attributed to the client');
    eq(mine.usage.promptTokens, 10, 'prompt tokens');
    eq(mine.usage.completionTokens, 4, 'completion tokens');
    eq(mine.key.requestCount, 1, 'the key row count');
    assert(!JSON.stringify(await clients()).includes(provisioned.json.key), 'the plaintext key is never listed');
  });

  await check('scenario 1b — a registered client gets instructions for endpoints that exist', async () => {
    const mine = await client('my-website');
    eq(mine.status, 'contract', 'status');
    eq(mine.category, 'custom', 'category');
    assert(mine.body.includes('/v1/chat/completions'), 'the instructions name the chat endpoint');
    for (const [path, method] of [
      ['/v1/chat/completions', 'POST'],
      ['/v1/messages', 'POST'],
      ['/v1/models', 'GET'],
    ]) {
      const anonymous = await call(base, path, { method, body: method === 'POST' ? {} : undefined });
      eq(anonymous.status, 401, `${method} ${path} requires a gateway key`);
    }
    eq((await chat(websiteKey)).status, 200, 'the documented call answers with the client key');
  });

  await check('scenario 2 — keeps two custom clients independent', async () => {
    const created = await call(base, '/api/clients', { method: 'POST', jar, body: { name: 'Trading Dashboard' } });
    eq(created.status, 201, 'POST /api/clients status');
    const provisioned = await call(base, '/api/clients/trading-dashboard/provision', { method: 'POST', jar, body: { budgetUsd: 'unlimited' } });
    eq(provisioned.status, 201, 'provision status');
    eq((await chat(provisioned.json.key)).status, 200, 'the second client can chat');
    eq((await client('trading-dashboard')).usage.requests, 1, 'the second client has its own usage');

    const firstLog = await call(base, '/api/requests?client=my-website', { jar });
    eq(firstLog.status, 200, 'GET /api/requests?client=my-website status');
    assert(firstLog.json.requests.length > 0, 'the first client has a log');
    assert(firstLog.json.requests.every((row) => row.clientId === 'my-website'), 'only its own rows');
    eq(firstLog.json.requests[0].clientName, 'My Website', 'the client name on the row');

    const secondLog = await call(base, '/api/requests?client=trading-dashboard', { jar });
    eq(secondLog.json.requests.length, 1, 'the second client log holds exactly its own request');
  });

  await check('scenario 3 — ignores a forged client identity instead of trusting it', async () => {
    const rotated = await call(base, '/api/clients/my-website/provision', { method: 'POST', jar, body: { rotate: true } });
    eq(rotated.status, 200, 'rotate status');
    websiteKey = rotated.json.key;
    const otherBefore = (await client('trading-dashboard')).usage.requests;
    const mineBefore = (await client('my-website')).usage.requests;

    const forged = await chat(websiteKey, {
      headers: { 'x-client-name': 'trading-dashboard', 'x-client-id': 'trading-dashboard' },
      body: { client: 'trading-dashboard', client_id: 'trading-dashboard', user: 'trading-dashboard' },
    });
    eq(forged.status, 200, 'the forged request is served');
    eq((await client('trading-dashboard')).usage.requests, otherBefore, 'the impersonated client gained nothing');
    eq((await client('my-website')).usage.requests, mineBefore + 1, 'the key owner gained the request');

    const log = await call(base, '/api/requests?client=my-website&limit=1', { jar });
    eq(log.json.requests[0].clientId, 'my-website', 'the recorded owner');
  });

  await check('scenario 4 — rejects a revoked key and leaves the other client working', async () => {
    const beforeRevoke = (await client('my-website')).usage.requests;
    eq((await chat(websiteKey)).status, 200, 'the key works before revocation');

    const revoked = await call(base, '/api/clients/my-website', { method: 'DELETE', jar });
    eq(revoked.status, 200, 'DELETE /api/clients/:id status');
    eq(revoked.json.revoked, 1, 'one key revoked');

    const stale = await chat(websiteKey);
    eq(stale.status, 401, 'the revoked key is rejected');
    eq(stale.json.error.code, 'invalid_api_key', 'the error code');

    const mine = await client('my-website');
    eq(mine.key, null, 'the client holds no key');
    eq(mine.usage.requests, beforeRevoke + 1, 'its traffic is kept');

    const survivor = await call(base, '/api/clients/trading-dashboard/provision', { method: 'POST', jar, body: { rotate: true } });
    eq((await chat(survivor.json.key)).status, 200, 'the other client still works');
  });

  await check('scenario 5 — keeps the preset clients working the same way', async () => {
    const provisioned = await call(base, '/api/clients/curl/provision', { method: 'POST', jar, body: { budgetUsd: 'unlimited' } });
    eq(provisioned.status, 201, 'provision a preset status');
    const capabilities = await call(base, '/v1/gateway/capabilities', { bearer: provisioned.json.key });
    eq(capabilities.status, 200, 'GET /v1/gateway/capabilities status');
    eq(capabilities.json.key.client, 'curl', 'the key names its preset client');
    eq(capabilities.json.contractVersion, '1', 'contract version');
    eq((await chat(provisioned.json.key)).status, 200, 'the preset key can chat');
    const preset = await client('curl');
    eq(preset.status, 'tested', 'the preset keeps its evidence-backed status');
    eq(preset.usage.requests, 1, 'the preset usage');
    // Every preset still lists, and the unverified one still claims nothing.
    const listed = await clients();
    for (const id of ['jael', 'claude-code', 'codex-cli', 'openai-sdk', 'openai-sdk-node', 'curl', 'cursor', 'continue', 'cline']) {
      assert(listed.some((entry) => entry.id === id), `preset ${id} is still listed`);
    }
    const jael = listed.find((entry) => entry.id === 'jael');
    eq([jael.body, jael.connect], [null, null], 'the unverified preset still claims no configuration');
  });

  await check('scenario 6 — applies registration, rotation and removal without a restart', async () => {
    const created = await call(base, '/api/clients', { method: 'POST', jar, body: { name: 'Internal Assistant' } });
    eq(created.status, 201, 'register status');
    assert((await clients()).some((entry) => entry.id === 'internal-assistant'), 'visible immediately');

    const first = await call(base, '/api/clients/internal-assistant/provision', { method: 'POST', jar, body: { budgetUsd: 'unlimited' } });
    eq((await chat(first.json.key)).status, 200, 'the first key works');

    const rotated = await call(base, '/api/clients/internal-assistant/provision', { method: 'POST', jar, body: { rotate: true } });
    assert(rotated.json.key !== first.json.key, 'rotation returns a new key');
    eq((await chat(first.json.key)).status, 401, 'the old key stops working');
    eq((await chat(rotated.json.key)).status, 200, 'the new key works');

    const removed = await call(base, '/api/clients/internal-assistant/registration', { method: 'DELETE', jar });
    eq(removed.status, 200, 'DELETE /api/clients/:id/registration status');
    assert(!(await clients()).some((entry) => entry.id === 'internal-assistant'), 'gone from the list');
    eq((await chat(rotated.json.key)).status, 401, 'its key stops working');

    // A preset is part of the gateway and cannot be removed this way.
    const refused = await call(base, '/api/clients/jael/registration', { method: 'DELETE', jar });
    eq(refused.status, 400, 'removing a preset is refused');
    assert((await clients()).some((entry) => entry.id === 'jael'), 'the preset is still listed');
  });

  await check('a key created before client registrations still authenticates and is attributed', async () => {
    const created = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'legacy runner', budgetUsd: 'unlimited', client: 'Legacy Runner' } });
    eq(created.status, 201, 'POST /api/keys status');
    eq(created.json.client, 'legacy-runner', 'the free-text client became a registration');
    eq((await chat(created.json.key)).status, 200, 'the key authenticates');
    const log = await call(base, '/api/requests?client=legacy-runner&limit=1', { jar });
    eq(log.json.requests[0].clientName, 'Legacy Runner', 'the request is attributed');
  });
}

/* -------------------------------------------------------------------- main */

const dataDir = mkdtempSync(join(tmpdir(), 'ndg-acceptance-'));
const upstream = await startUpstream();
let gateway = null;

try {
  const port = await freePort();
  if (!only || only === 'onboarding' || only === 'all') {
    const state = await runOnboardingSuite(dataDir, port);
    gateway = state.gateway;
    if (!only || only === 'all') {
      await runClientSuite(state, upstream);
    }
  } else if (['clients','claude-code','grok-build'].includes(only)) {
    gateway = await startGateway(dataDir, port);
    const setup = await call(gateway.base, '/api/auth/setup', { method: 'POST', body: { username: USERNAME, password: PASSWORD } });
    const jar = { cookie: setup.setCookie.map((entry) => entry.split(';')[0]).join('; '), csrf: setup.json.csrfToken };
    await runClientSuite({ gateway, jar, base: gateway.base }, upstream);
  } else {
    throw new Error(`Unknown suite "${only}". Use onboarding, clients or no argument.`);
  }
} finally {
  await stopGateway(gateway);
  upstream.server.close();
  rmSync(dataDir, { recursive: true, force: true });
}

const failed = results.filter((entry) => !entry.ok);
const bySuite = (name) => {
  const rows = results.filter((entry) => entry.suite === name);
  return `${rows.filter((entry) => entry.ok).length}/${rows.length}`;
};
console.log('\n------------------------------------------------------------');
console.log(`onboarding ${bySuite('onboarding')}   clients ${bySuite('clients')}`);
for (const entry of failed) console.log(`FAILED  [${entry.suite}] ${entry.name}\n        ${entry.error}`);
console.log(failed.length === 0 ? `ACCEPTANCE PASSED — ${results.length} checks` : `ACCEPTANCE FAILED — ${failed.length} of ${results.length} checks`);
process.exit(failed.length === 0 ? 0 : 1);
