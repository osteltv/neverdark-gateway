// Routing, fallback, retries, circuit breaker, limits, authentication and privacy.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { redactPii, redactSecrets } from '../src/core/security/redact.ts';
import { mockProvider } from './fixtures/mock-provider.ts';
import { sseData, testGateway } from './helpers.ts';

let good: Awaited<ReturnType<typeof mockProvider>>;
let bad: typeof good;
let cloud: typeof good;
let t: Awaited<ReturnType<typeof testGateway>>;
let badReply: ReturnType<Parameters<typeof mockProvider>[0]> = { status: 503 };

before(async () => {
  good = await mockProvider(() => ({ text: 'ok' }));
  bad = await mockProvider(() => badReply);
  cloud = await mockProvider(() => ({ text: 'from cloud' }));
  t = await testGateway((c) => {
    c.providers.bad = { type: 'openai', baseUrl: bad.url, local: true };
    c.providers.good = { type: 'openai', baseUrl: good.url, local: true };
    c.providers.cloud = { type: 'openai', baseUrl: cloud.url };
    c.routes.auto = { targets: ['bad/a', 'good/b'] };
    c.routes.private = { targets: ['cloud/x', 'good/b'], privacy: 'local-only' };
    c.routes.cheap = { targets: ['cloud/unpriced', 'cloud/priced'], strategy: 'cheapest' };
    c.models['cloud/priced'] = { pricing: { inputPerMTok: 1, outputPerMTok: 2 } };
    c.aliases['claude-*'] = 'good/b';
    c.breaker.failures = 100;
  });
});
after(async () => {
  await t.close();
  for (const m of [good, bad, cloud]) m.close();
});

const ask = (model: string, extra: object = {}, headers: Record<string, string> = {}) =>
  t.post('/v1/chat/completions', { model, messages: [{ role: 'user', content: 'secret-prompt-text' }], ...extra }, headers);

test('a route retries, falls back and records the model that served', async () => {
  badReply = { status: 503 };
  const res = await ask('auto');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-neverdark-provider'), 'good');
  const log = await t.lastRequest();
  assert.deepEqual([log.requested_model, log.provider, log.model, log.retries], ['auto', 'good', 'b', 2]);
  assert.equal(JSON.parse(log.attempts!).length, 3);
});

test('a manual provider/model selection is never substituted', async () => {
  const before = good.seen.length;
  const res = await ask('bad/a');
  assert.equal(res.status, 503);
  assert.equal(good.seen.length, before);
});

test('request errors do not fall back to another model', async () => {
  badReply = { status: 400 };
  const before = good.seen.length;
  assert.equal((await ask('auto')).status, 400);
  assert.equal(good.seen.length, before);
});

test('a stream that dies after output is reported as an error and not retried', async () => {
  badReply = { text: 'partial answer', truncate: true };
  const calls = bad.seen.length;
  const res = await ask('auto', { stream: true });
  const events = sseData(await res.text());
  assert.ok(events.some((e) => e.type === 'error' || e.error));
  assert.equal(bad.seen.length, calls + 1);
  assert.equal((await t.lastRequest()).status, 'error');
});

test('a provider rejecting the gateway key is not reported to the client as its own auth failure', async () => {
  badReply = { status: 401 };
  assert.equal((await ask('bad/a')).status, 502);
});

test('local-only privacy never reaches a cloud provider', async () => {
  const before = cloud.seen.length;
  assert.equal((await ask('private')).headers.get('x-neverdark-provider'), 'good');
  const refused = await ask('cloud/x', {}, { 'x-neverdark-privacy': 'local-only' });
  assert.equal(refused.status, 403);
  assert.equal(cloud.seen.length, before);
});

test('cheapest routing ranks unknown prices last, and cost is estimated only when priced', async () => {
  const res = await ask('cheap');
  assert.equal(res.headers.get('x-neverdark-model'), 'priced');
  const log = await t.lastRequest();
  assert.equal(log.cost_source, 'estimated');
  assert.ok(Math.abs(log.cost_usd! - (11 * 1 + 7 * 2) / 1e6) < 1e-12);
  await ask('cloud/unpriced');
  const unpriced = await t.lastRequest();
  assert.deepEqual([unpriced.cost_source, unpriced.cost_usd], ['unknown', null]);
});

test('budgets block unpriced models and exhausted limits', async () => {
  t.gw.config.update((c) => void (c.budgets = [{ scope: 'provider:cloud', period: 'day', usd: 5 }]));
  assert.equal((await ask('cloud/unpriced')).status, 429);
  t.gw.config.update((c) => void (c.budgets = [{ scope: 'global', period: 'day', tokens: 1 }]));
  assert.equal((await ask('good/b')).status, 429);
  assert.equal((await t.lastRequest()).status, 'blocked');
  t.gw.config.update((c) => void (c.budgets = []));
});

test('the circuit opens after repeated failures and routing skips the target', async () => {
  t.gw.config.update((c) => {
    c.breaker.failures = 2;
    c.retry.maxRetries = 0;
  });
  badReply = { status: 500 };
  await ask('auto');
  await ask('auto');
  const calls = bad.seen.length;
  assert.equal((await ask('auto')).status, 200);
  assert.equal(bad.seen.length, calls);
});

test('aliases are explicit mappings; unknown names are refused', async () => {
  assert.equal((await ask('claude-anything')).headers.get('x-neverdark-model'), 'b');
  assert.equal((await ask('no-such-model')).status, 404);
});

test('authentication, scopes, model limits, rate limits, revocation and host checks', async () => {
  const anon = await fetch(`${t.server.url}/v1/models`);
  assert.equal(anon.status, 401);
  const limited = t.gw.db.createToken('limited', ['inference'], { models: ['good/b'], rpm: 2 });
  const as = { authorization: `Bearer ${limited}` };
  assert.equal((await t.get('/api/status', as)).status, 403);
  assert.equal((await ask('cloud/x', {}, as)).status, 403);
  assert.equal((await ask('good/b', {}, as)).status, 200);
  assert.equal((await ask('good/b', {}, as)).status, 429);
  t.gw.db.revokeToken('limited');
  assert.equal((await ask('good/b', {}, as)).status, 401);
  assert.equal((await t.get('/api/status', { origin: 'https://evil.example' })).status, 403);
  const { request } = await import('node:http');
  const status = await new Promise((resolve) =>
    request(`${t.server.url}/health`, { headers: { host: 'evil.example' } }, (r) => resolve(r.statusCode)).end(),
  );
  assert.equal(status, 403);
});

test('prompts are not retained by default and secrets never reach disk in clear text', async () => {
  t.gw.vault.set('provider/cloud', 'sk-test-0123456789abcdefgh');
  t.gw.config.update((c) => void (c.providers.cloud.keyRef = 'provider/cloud'));
  assert.equal((await ask('cloud/x')).status, 200);
  assert.equal(cloud.seen.at(-1)!.headers.authorization, 'Bearer sk-test-0123456789abcdefgh');
  await t.lastRequest();
  for (const file of readdirSync(t.dir)) {
    const content = readFileSync(join(t.dir, file)).toString('latin1');
    assert.ok(!content.includes('secret-prompt-text'), `prompt found in ${file}`);
    assert.ok(!content.includes('sk-test-0123456789abcdefgh'), `provider key found in ${file}`);
    assert.ok(!content.includes(t.token), `gateway token found in ${file}`);
  }
});

test('PII redaction applies to cloud providers only; tool denylist strips tools', async () => {
  t.gw.config.update((c) => {
    c.privacy.redactPii = true;
    c.tools.deny = ['Bash'];
  });
  const body = { messages: [{ role: 'user', content: 'mail me at a.person@example.com' }], tools: ['Bash', 'Read'].map((name) => ({ type: 'function', function: { name } })) };
  const res = await t.post('/v1/chat/completions', { model: 'cloud/x', ...body });
  assert.equal(cloud.seen.at(-1)!.body.messages[0].content, 'mail me at [email]');
  assert.deepEqual(cloud.seen.at(-1)!.body.tools.map((x: any) => x.function.name), ['Read']);
  assert.match(res.headers.get('x-neverdark-adaptations')!, /removed by policy: Bash/);
  await t.post('/v1/chat/completions', { model: 'good/b', ...body });
  assert.match(good.seen.at(-1)!.body.messages[0].content, /example\.com/);
});

test('redaction helpers', () => {
  assert.ok(!redactSecrets('Authorization: Bearer abcdefghijklmnop').includes('abcdefghijklmnop'));
  assert.ok(!redactSecrets('api_key="abc123456789"').includes('abc123456789'));
  assert.equal(redactPii({ id: '123-45-6789', content: 'ssn 123-45-6789' }).body.content, 'ssn [ssn]');
});
