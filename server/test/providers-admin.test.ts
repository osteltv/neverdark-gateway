import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// A clean data directory: this file drives the real Fastify app over HTTP, so
// every provider, route and key below is created the way an operator creates it.
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-providers-'));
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

interface ProviderBody {
  id: string;
  name: string;
  lastTestOk: boolean | null;
  lastTestError: string | null;
}

interface RouteBody {
  id: string;
  alias: string;
  enabled: boolean;
  targets: { providerId: string; model: string }[];
}

/**
 * Credential verification for a provider whose catalogue is public.
 *
 * These cases stub `fetch` instead of calling OpenRouter: the defect is about
 * which endpoint the connection test trusts, and no real credential or network
 * access belongs in a test. The stubbed upstream answers `/models` with a
 * catalogue for anybody and `/key` with the authentication result, which is
 * exactly the situation that made the old probe report success.
 */
describe('OpenRouter credential verification', () => {
  const secret = 'sk-or-v1-test-secret-never-leak';

  async function providerRow() {
    const { encryptSecret } = await import('../src/crypto.ts');
    return {
      id: 'prv_openrouter_test',
      name: 'openrouter',
      kind: 'openai' as const,
      base_url: 'https://openrouter.ai/api/v1',
      api_key_enc: encryptSecret(secret),
      api_key_hint: '••••leak',
      enabled: 1,
      headers_enc: null,
      notes: null,
      created_at: 0,
      updated_at: 0,
      last_test_at: null,
      last_test_ok: null,
      last_test_error: null,
    };
  }

  async function withFetch<T>(handler: (url: string, options?: RequestInit) => Response | Promise<Response>, run: (calls: string[]) => Promise<T>) {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: any, options?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      return handler(url, options);
    }) as typeof fetch;
    try {
      return await run(calls);
    } finally {
      globalThis.fetch = original;
    }
  }

  it('keeps missing usage distinct from zero and credentials out of errors', async () => {
    const { reportedUsage, upstreamFailure } = await import('../src/providers/http.ts');
    expect(reportedUsage(0, 0)).toEqual({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
    expect(reportedUsage(undefined, 4)).toBeUndefined();
    expect(reportedUsage(-5, 2)).toBeUndefined();
    const response = Response.json({ error: { message: secret } }, { status: 401 });
    const failure = await upstreamFailure(response);
    expect(failure.status).toBe(401);
    expect(failure.message).not.toContain(secret);
  });

  it('fails when the public catalogue answers but the key is rejected', async () => {
    const { openaiAdapter } = await import('../src/providers/openai.ts');
    await withFetch(
      (url) =>
        url.endsWith('/key')
          ? new Response(JSON.stringify({ error: { message: 'No auth credentials found' } }), { status: 401 })
          : new Response(JSON.stringify({ data: [{ id: 'public-model' }] }), { status: 200 }),
      async (calls) => {
        await expect(openaiAdapter.probe(await providerRow(), new AbortController().signal)).rejects.toThrow(/401/);
        // The public catalogue was never treated as proof of anything.
        expect(calls.some((url) => url.endsWith('/models'))).toBe(false);
        expect(calls).toEqual(['https://openrouter.ai/api/v1/key']);
      },
    );
  });

  it('passes when the authenticated key endpoint accepts the credential', async () => {
    const { openaiAdapter } = await import('../src/providers/openai.ts');
    await withFetch(
      () => new Response(JSON.stringify({ data: { label: 'test key', usage: 0 } }), { status: 200 }),
      async (calls) => {
        await expect(openaiAdapter.probe(await providerRow(), new AbortController().signal)).resolves.toBeUndefined();
        expect(calls).toEqual(['https://openrouter.ai/api/v1/key']);
      },
    );
  });

  it('fails on a malformed answer instead of assuming success', async () => {
    const { openaiAdapter } = await import('../src/providers/openai.ts');
    await withFetch(
      () => new Response('<html>not json</html>', { status: 200 }),
      async () => {
        await expect(openaiAdapter.probe(await providerRow(), new AbortController().signal)).rejects.toThrow(/not JSON/i);
      },
    );
    await withFetch(
      () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      async () => {
        await expect(openaiAdapter.probe(await providerRow(), new AbortController().signal)).rejects.toThrow(/key metadata/i);
      },
    );
  });

  it('reports a network failure without exposing the credential', async () => {
    const { openaiAdapter } = await import('../src/providers/openai.ts');
    await withFetch(
      () => {
        throw new TypeError('fetch failed');
      },
      async () => {
        const failure = await openaiAdapter.probe(await providerRow(), new AbortController().signal).catch((error: Error) => error);
        expect(failure).toBeInstanceOf(Error);
        expect(String((failure as Error).message)).not.toContain(secret);
        expect(String((failure as Error).message)).toMatch(/fetch failed/);
      },
    );
  });

  it('does not verify credentials from an anonymous catalogue', async () => {
    const { openaiAdapter } = await import('../src/providers/openai.ts');
    const row = { ...(await providerRow()), base_url: 'https://api.example.com/v1' };
    await withFetch(() => Response.json({ data: [] }), async () => {
      await expect(openaiAdapter.probe(row, new AbortController().signal)).rejects.toThrow(/credential validity/);
    });
  });

  it('keeps using the authenticated model list for other OpenAI-compatible hosts', async () => {
    const { openaiAdapter } = await import('../src/providers/openai.ts');
    const row = { ...(await providerRow()), base_url: 'https://api.example.com/v1' };
    await withFetch(
      (_, options) => new Headers(options?.headers).get('authorization') === 'Bearer ' + secret
        ? Response.json({ data: [{ id: 'some-model' }] }) : new Response(null, { status: 401 }),
      async (calls) => {
        await expect(openaiAdapter.probe(row, new AbortController().signal)).resolves.toBeUndefined();
        expect(calls).toEqual(['https://api.example.com/v1/models', 'https://api.example.com/v1/models']);
      },
    );
  });
});

describe('provider administration over HTTP', () => {
  let app: Awaited<ReturnType<typeof import('../src/index.ts').buildServer>>;
  let base = '';
  let jar: Jar;
  let upstream: Server;
  let upstreamBase = '';

  async function createProvider(name: string, options: { baseUrl?: string; apiKey?: string } = {}) {
    const res = await call(base, '/api/providers', {
      method: 'POST',
      jar,
      body: {
        name,
        kind: 'openai',
        baseUrl: options.baseUrl ?? 'http://127.0.0.1:9/v1',
        apiKey: options.apiKey ?? 'sk-test-key',
        syncModels: false,
      },
    });
    expect(res.status).toBe(201);
    return res.json.provider as ProviderBody;
  }

  async function routes(): Promise<RouteBody[]> {
    const res = await call(base, '/api/routes', { jar });
    expect(res.status).toBe(200);
    return res.json.routes as RouteBody[];
  }

  beforeAll(async () => {
    // A local upstream that plays both roles: a rejected key everywhere, except
    // under /good/ where it answers the model list as a valid key would.
    upstream = createServer((req, res) => {
      const url = req.url ?? '';
      if (url.includes('/good/') && req.headers.authorization === 'Bearer sk-test-key') {
        res.writeHead(200, { 'content-type': 'application/json' });
        // `gpt-4o` used to carry a price from the application's own table; the
        // catalogue below publishes no prices, so it must arrive unpriced.
        res.end(JSON.stringify({ data: [{ id: 'mock-model', context_window: 8192 }, { id: 'gpt-4o' }] }));
        return;
      }
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const address = upstream.address() as AddressInfo;
    upstreamBase = `http://127.0.0.1:${address.port}`;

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
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  it('uses Workers AI account discovery and explicitly confirmed inference only', async () => {
    const root = 'https://api.cloudflare.com/client/v4/accounts/abc123/ai';
    const model = '@cf/qwen/qwen3.8-27b';
    const secret = 'fixture-never-echo-this-token';
    const provider = await createProvider('workers', {baseUrl: root+'/v1', apiKey: secret});
    const action = (path:string, body?:unknown) => call(base, '/api/providers/'+provider.id+'/'+path, {method:'POST',jar,body});
    const original = globalThis.fetch;
    let status = 200;
    const calls: string[] = [];
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith(base+'/')) return original(input,init);
      calls.push(url);
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer '+secret);
      expect(init?.redirect).toBe('error');
      if (status !== 200) return Response.json({success:false,errors:[{message:secret}]},{status});
      if (url.startsWith(root+'/models/search?')) {
        const query = new URL(url).searchParams;
        expect(query.get('task')).toBe('Text Generation');
        const page = Number(query.get('page'));
        return Response.json({success:true,result:page === 1
          ? [{id:'uuid',name:model},{name:'not-an-inference-id'},{name:'@cf/image/one',task:{name:'Text to Image'}}]
          : [{name:model},{name:'@cf/test/second'}], result_info:{page:String(page),total_pages:2}});
      }
      expect(url).toBe(root+'/v1/chat/completions');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toMatchObject({model,max_tokens:1,stream:false});
      return Response.json({choices:[{message:{role:'assistant',content:'OK'},finish_reason:'stop'}]});
    };
    try {
      expect((await action('test',{model})).status).toBe(400);
      expect(calls).toHaveLength(0);
      const sync = await action('sync');
      expect(sync.json.models.map((m:any)=>m.modelId).sort()).toEqual([model,'@cf/test/second']);
      expect(calls).toHaveLength(2);
      expect(sync.json.skipped).toBe(2);
      const saved = async () => (await call(base, '/api/providers', {jar})).json.providers.find((p:any)=>p.id===provider.id);
      expect((await saved()).testModels).toEqual([model,'@cf/test/second']);
      const confirm = {model,confirmInference:true};
      expect((await action('test',confirm)).json.ok).toBe(true);
      for (status of [401,403,400,404,429]) {
        const response = await action('test',confirm);
        expect(response.json).toMatchObject({ok:false,status});
        expect(JSON.stringify(response.json)).not.toContain(secret);
      }
      status = 503;
      const failed = await action('sync');
      expect(failed.status).toBe(502);
      expect(failed.json.error.code).toBe('workers_discovery_503');
      expect(failed.json.error.message).toBe("Workers AI discovery failed.");
      expect((await saved()).testModels).toEqual([model,'@cf/test/second']);
      expect(JSON.stringify(failed.json)).not.toContain(secret);
      expect(calls).toHaveLength(9);
      status = 403;
      expect((await action('sync')).json.error.code).toBe('workers_discovery_403');
      globalThis.fetch = async (input,init) => String(input).startsWith(base+'/') ? original(input,init) :
        Response.json({success:true,result:[{name:'unsupported'}]});
      expect((await action('sync')).json.error.code).toBe('workers_empty');
      expect((await saved()).testModels).toEqual([model,'@cf/test/second']);
      await call(base, '/api/models/'+sync.json.models[0].id, {method:'PATCH',jar,body:{enabled:false}});
      expect((await saved()).testModels).toEqual([sync.json.models[1].modelId]);
      globalThis.fetch = async (input,init) => String(input).startsWith(base+'/') ? original(input,init) :
        Response.json({success:false, errors:[{message:secret}]});
      expect((await action('test',confirm)).json).toMatchObject({ok:false,status:502});
      expect((await action('sync')).status).toBe(502);
    } finally {
      globalThis.fetch = original;
      await call(base, '/api/providers/'+provider.id, {method:'DELETE',jar});
    }
  });

  describe('renaming a provider', () => {
    it('applies the creation rules to an edit', async () => {
      const alpha = await createProvider('alpha');
      await createProvider('beta');

      const invalid = await call(base, `/api/providers/${alpha.id}`, { method: 'PATCH', jar, body: { name: 'has spaces!' } });
      expect(invalid.status).toBe(400);

      const duplicate = await call(base, `/api/providers/${alpha.id}`, { method: 'PATCH', jar, body: { name: 'BETA' } });
      expect(duplicate.status).toBe(409);

      const unchanged = await call(base, `/api/providers/${alpha.id}`, { method: 'PATCH', jar, body: { name: 'alpha' } });
      expect(unchanged.status).toBe(200);
      expect(unchanged.json.provider.name).toBe('alpha');

      const renamed = await call(base, `/api/providers/${alpha.id}`, { method: 'PATCH', jar, body: { name: 'alpha-renamed' } });
      expect(renamed.status).toBe(200);
      expect(renamed.json.provider.name).toBe('alpha-renamed');

      const missing = await call(base, '/api/providers/prv_missing', { method: 'PATCH', jar, body: { name: 'whatever' } });
      expect(missing.status).toBe(404);
    });
  });

  describe('deleting a provider that routes use', () => {
    it('deletes a provider nothing references', async () => {
      const unused = await createProvider('unused');
      const removed = await call(base, `/api/providers/${unused.id}`, { method: 'DELETE', jar });
      expect(removed.status).toBe(200);
      expect(removed.json.ok).toBe(true);
    });

    it('refuses to leave a route pointing at a deleted provider', async () => {
      const used = await createProvider('used');
      const created = await call(base, '/api/routes', {
        method: 'POST',
        jar,
        body: { alias: 'one-route', strategy: 'priority', targets: [{ providerId: used.id, model: 'mock-model' }] },
      });
      expect(created.status).toBe(201);

      const refused = await call(base, `/api/providers/${used.id}`, { method: 'DELETE', jar });
      expect(refused.status).toBe(409);
      expect(refused.json.error.code).toBe('provider_in_use');
      expect(refused.json.error.routes).toEqual([
        { id: expect.any(String), alias: 'one-route', enabled: true, removedTargets: 1, remainingTargets: 0, disabled: true },
      ]);

      // Nothing changed: the provider and the route's target are both intact.
      const stillThere = (await routes()).find((route) => route.alias === 'one-route')!;
      expect(stillThere.enabled).toBe(true);
      expect(stillThere.targets.map((target) => ({ providerId: target.providerId, model: target.model }))).toEqual([
        { providerId: used.id, model: 'mock-model' },
      ]);
      const providers = await call(base, '/api/providers', { jar });
      expect((providers.json.providers as ProviderBody[]).some((provider) => provider.id === used.id)).toBe(true);

      // Confirming removes the target and disables the route rather than deleting it.
      const confirmed = await call(base, `/api/providers/${used.id}?removeTargets=true`, { method: 'DELETE', jar });
      expect(confirmed.status).toBe(200);
      expect(confirmed.json.routesUpdated).toBe(1);
      expect(confirmed.json.routesDisabled).toEqual(['one-route']);

      const emptied = (await routes()).find((route) => route.alias === 'one-route')!;
      expect(emptied.targets).toEqual([]);
      expect(emptied.enabled).toBe(false);
      const after = await call(base, '/api/providers', { jar });
      expect((after.json.providers as ProviderBody[]).some((provider) => provider.id === used.id)).toBe(false);
    });

    it('prunes a shared provider from every route and keeps the valid targets', async () => {
      const shared = await createProvider('shared');
      const keeper = await createProvider('keeper');

      for (const [alias, targets] of [
        ['multi-a', [{ providerId: shared.id, model: 'mock-model' }, { providerId: keeper.id, model: 'mock-model' }]],
        ['multi-b', [{ providerId: shared.id, model: 'mock-model' }]],
      ] as const) {
        const res = await call(base, '/api/routes', { method: 'POST', jar, body: { alias, strategy: 'priority', targets } });
        expect(res.status).toBe(201);
      }

      const refused = await call(base, `/api/providers/${shared.id}`, { method: 'DELETE', jar });
      expect(refused.status).toBe(409);
      expect(refused.json.error.routes.map((route: { alias: string }) => route.alias)).toEqual(['multi-a', 'multi-b']);

      const confirmed = await call(base, `/api/providers/${shared.id}?removeTargets=true`, { method: 'DELETE', jar });
      expect(confirmed.status).toBe(200);
      expect(confirmed.json.routesUpdated).toBe(2);
      expect(confirmed.json.routesDisabled).toEqual(['multi-b']);

      const all = await routes();
      const multiA = all.find((route) => route.alias === 'multi-a')!;
      expect(multiA.enabled).toBe(true);
      expect(multiA.targets.map((target) => ({ providerId: target.providerId, model: target.model }))).toEqual([
        { providerId: keeper.id, model: 'mock-model' },
      ]);
      expect(all.find((route) => route.alias === 'multi-b')!.enabled).toBe(false);
    });
  });

  it('never carries credentials to a different provider origin without replacement',async()=>{
    const created=await createProvider('origin-guard',{baseUrl:'https://first.example/v1'});
    const {getProvider}=await import('../src/providers/index.ts');
    const patch=(body:object)=>call(base,'/api/providers/'+created.id,{method:'PATCH',jar,body});
    const original=getProvider(created.id)!;
    for(const baseUrl of ['https://second.example','http://first.example','https://first.example:8443'])
      expect((await patch({baseUrl})).status).toBe(409);
    for(const baseUrl of ['https://user:pw@first.example','https://first.example/?token=fixture','','https://'])
      expect((await patch({baseUrl})).status).toBe(400);
    expect(getProvider(created.id)).toEqual(original);
    expect((await patch({baseUrl:'https://FIRST.example:443/v2',headers:{'X-Test':'fixture'}})).status).toBe(200);
    expect(getProvider(created.id)?.api_key_enc).toBe(original.api_key_enc);
    const next={baseUrl:'https://second.example/v1',apiKey:'other-fixture'};
    expect((await patch(next)).status).toBe(409);
    expect((await patch({...next,headers:{}})).status).toBe(200);
    expect(getProvider(created.id)?.api_key_enc).not.toBe(original.api_key_enc);
  });

  describe('discovered prices', () => {
    it('rejects stale discovery after a configuration change without inserting old models', async () => {
      const created = await createProvider('stale-catalogue', {baseUrl:upstreamBase+'/good/v1'});
      const {getProvider,updateProvider,syncProviderModels,listModels}=await import('../src/providers/index.ts');
      const original=getProvider(created.id)!;
      const pending=syncProviderModels(original);
      updateProvider(created.id,{enabled:false});
      await expect(pending).rejects.toThrow('changed during discovery');
      expect(listModels(created.id)).toHaveLength(0);
    });
    it('leaves a model with no published price unpriced instead of using a built-in table', async () => {
      const provider = await createProvider('catalogue', { baseUrl: `${upstreamBase}/good/v1` });
      const synced = await call(base, `/api/providers/${provider.id}/sync`, { method: 'POST', jar });
      expect(synced.status).toBe(200);

      const models = synced.json.models as { modelId: string; priced: boolean; inputPrice: number; outputPrice: number }[];
      const known = models.find((model) => model.modelId === 'gpt-4o')!;
      expect(known.priced).toBe(false);
      expect(known.inputPrice).toBe(0);
      expect(known.outputPrice).toBe(0);
    });
  });

  describe('API key budgets', () => {
    it('keeps an explicit zero, uses the default only when omitted, and rejects invalid values', async () => {
      const saved = await call(base, '/api/system/settings', { method: 'PATCH', jar, body: { defaultKeyBudgetUsd: 2.5 } });
      expect(saved.status).toBe(200);
      expect(saved.json.settings.defaultKeyBudgetUsd).toBe(2.5);

      const omitted = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'default-key' } });
      expect(omitted.status).toBe(201);
      expect(omitted.json.budgetUsd).toBe(2.5);

      const zero = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'zero-key', budgetUsd: 0 } });
      expect(zero.status).toBe(201);
      expect(zero.json.budgetUsd).toBe(0);

      const positive = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'positive-key', budgetUsd: 3.25 } });
      expect(positive.status).toBe(201);
      expect(positive.json.budgetUsd).toBe(3.25);

      // Omitting the field is the only way to ask for the default; an explicit
      // null is a malformed budget, not an absent one.
      const nullBudget = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'null-key', budgetUsd: null } });
      expect(nullBudget.status).toBe(400);

      for (const invalid of [-1, '5', 'abc', true]) {
        const rejected = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'bad-key', budgetUsd: invalid } });
        expect(rejected.status, `budget ${String(invalid)}`).toBe(400);
      }

      // The stored value is what the UI shows, so zero must survive a reload.
      const listed = await call(base, '/api/keys', { jar });
      const stored = (listed.json.keys as { name: string; budgetUsd: number }[]).find((key) => key.name === 'zero-key')!;
      expect(stored.budgetUsd).toBe(0);
    });
  });

  describe('the onboarding provider step', () => {
    async function providerStep() {
      const res = await call(base, '/api/system/onboarding', { jar });
      expect(res.status).toBe(200);
      return (res.json.steps as { id: string; done: boolean; count: number; note: string | null }[]).find(
        (step) => step.id === 'provider',
      )!;
    }

    // Intended behaviour changed: an enabled provider that has never answered a
    // connection test used to complete this step. A stored provider row is not
    // evidence that its credentials work, so the step stays open until a test
    // passes — the same rule AGENTS.md states for the checklist.
    it('does not complete the step for a provider that has never been tested', async () => {
      const step = await providerStep();
      expect(step.count).toBeGreaterThan(0);
      expect(step.done).toBe(false);
      expect(step.note).toMatch(/Not tested yet/);
    });

    it('does not count a failed connection test as a completed step', async () => {
      const failing = await createProvider('failing', { baseUrl: `${upstreamBase}/bad/v1`, apiKey: 'sk-live-do-not-leak' });
      const tested = await call(base, `/api/providers/${failing.id}/test`, { method: 'POST', jar });
      expect(tested.status).toBe(200);
      expect(tested.json.ok).toBe(false);
      expect(String(tested.json.error)).not.toContain('sk-live-do-not-leak');

      const step = await providerStep();
      expect(step.done).toBe(false);
      expect(step.note).toMatch(/failed/i);
    });

    it('completes once a provider actually answers its connection test', async () => {
      const working = await createProvider('working', { baseUrl: `${upstreamBase}/good/v1` });
      const tested = await call(base, `/api/providers/${working.id}/test`, { method: 'POST', jar });
      expect(tested.status).toBe(200);
      expect(tested.json.ok).toBe(true);

      const step = await providerStep();
      expect(step.done).toBe(true);
      expect(step.note).toMatch(/failed their last connection test/);
      const changed = await call(base, '/api/providers/' + working.id, { method: 'PATCH', jar, body: { apiKey: 'new-test-key' } });
      expect(changed.json.provider.lastTestOk).toBeNull();
      expect((await providerStep()).done).toBe(false);
    });
  });
});
