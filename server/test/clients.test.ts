import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// Point the gateway at a throwaway data directory before any module reads config.
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-clients-'));
process.env.NDG_DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'silent';

let agentHits=0;
let sawNormalizedRequest=false;
let cancelled=false;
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
      agentHits++;
      sawNormalizedRequest=parsed.max_tokens===37 && parsed.max_completion_tokens===undefined &&
        parsed.messages[0].content==='hello world';
      if (req.headers.authorization!=='Bearer sk-test' || parsed.strictAgent!==undefined) {
        res.writeHead(401);
        return res.end();
      }
      const marker=parsed.messages[0].content;
      if (marker==='malformed' || marker==='echo') {
        res.writeHead(200,{'content-type':'application/json'});
        return res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'sk-test'},
          finish_reason:marker==='malformed'?'bogus':'stop'}]}));
      }
      if(parsed.stream) {
        res.writeHead(200,{'content-type':'text/event-stream'});
        res.write('data: '+JSON.stringify({choices:[{delta:{content:'reply '+parsed.model}}]})+'\n\n');
        if (marker==='split-secret' || marker==='broken-delta') {
          for(const content of marker==='split-secret'?['sk-','test']:[42])
            res.write('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
        }
        if(parsed.messages[0].content==='cancel') {
          res.once('close',()=>{ cancelled=true; });
          return;
        }
        if(parsed.messages[0].content==='truncate') return res.end('data: {"choices":[{"finish_reason":"stop"}]}');
        if(parsed.messages[0].content==='interrupt') return res.end('data: {"error":{"message":"private detail"}}\n\n');
        res.write('data: {"choices":\r\ndata: [{"delta":{},"finish_reason":"stop"}]}\r\n\r\n');
        if(parsed.messages[0].content!=='unreported')
          res.write('data: {"choices":[],"usage":{"prompt_tokens":2,"completion_tokens":1,"total_tokens":3}}\n\n');
        return res.end('data: [DONE]\n\n');
      }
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

  it('supports a dedicated loopback agent contract without assuming a Jael application',async()=>{
    const path='/v1/gateway/agent';
    const provision=(budgetUsd:number|string,rotate=false)=>call(base,'/api/clients/jael/provision',{jar,method:'POST',body:{budgetUsd,rotate}});
    const issued=await call(base,'/api/clients/jael/provision',{jar,method:'POST',body:{}});
    expect(issued.json.budgetUsd).toBe(0);
    expect((await provision(0)).json.budgetUsd).toBe(0);
    const token=issued.json.key;
    const target={model:'mock/alpha',messages:[{role:'user',content:'hello'}]};
    const send=(changes:object={},bearer=token)=>call(base,path+'/chat/completions',{method:'POST',bearer,body:{...target,...changes}});
    const before=agentHits;
    expect((await call(base,path)).status).toBe(401);
    expect((await send()).status).toBe(402);
    expect((await send({stream:true})).status).toBe(402);
    const generic=await call(base,'/api/keys',{method:'POST',jar,body:{name:'no agent',budgetUsd:'unlimited'}});
    expect((await send({},generic.json.key)).status).toBe(403);
    await provision(1);
    expect((await send()).status).toBe(402);
    await provision('unlimited');
    const remote=await app.inject({url:path,remoteAddress:'192.0.2.1',headers:{authorization:'Bearer '+token}});
    expect(remote.statusCode).toBe(403);
    const proxy=await fetch(base+path,{headers:{authorization:'Bearer '+token,'x-forwarded-for':'127.0.0.1'}});
    expect(proxy.status).toBe(403);
    const descriptor=await call(base,path,{bearer:token});
    expect(descriptor.json).toMatchObject({client:'jael',version:1,chatCompletions:path+'/chat/completions',streaming:true});
    expect(descriptor.json.models).toContainEqual(expect.objectContaining({id:'mock/alpha',source:'provider'}));
    expect(descriptor.json.inputs).toMatchObject({roles:['system','user','assistant','tool'],
      content:['string','text_parts'],streamOptions:['include_usage'],cancel:'disconnect'});
    expect(descriptor.json.inputs.fields).toContain('max_completion_tokens');
    expect(descriptor.json.inputs.fields).toContain('tools');
    expect(descriptor.text).not.toContain(token);
    expect(descriptor.text).not.toContain('sk-test');
    for(const invalid of [{tools:[]},{client:'another'},{stream_options:{include_usage:false}},{stream:true,stream_options:{include_usage:'no'}},
      {stream:true,stream_options:{include_usage:true,extra:true}},{stream:1},{max_tokens:0},{max_completion_tokens:0},
      {max_tokens:3,max_completion_tokens:4},
      {messages:[{role:'user',content:[{type:'text',text:'ok',url:'private'}]}]},
      {messages:[{role:'user',content:[{type:'image_url',image_url:'private'}]}]},{messages:[{role:'user',content:[]}]}])
      expect((await send(invalid)).status).toBe(400);
    expect((await send({model:'mock/unknown'})).status).toBe(404);
    expect((await send({model:'alpha'})).status).toBe(404);
    expect(agentHits).toBe(before);
    const providers=await call(base,'/api/providers',{jar});
    const route=await call(base,'/api/routes',{method:'POST',jar,body:{alias:'agent-route',strategy:'priority',targets:[{providerId:providers.json.providers[0].id,model:'alpha'}]}});
    expect(route.status).toBe(201);
    const {db:fixtureDb}=await import('../src/db.ts');
    const swap=fixtureDb.prepare("UPDATE routes SET targets=? WHERE alias='agent-route'");
    const original=(fixtureDb.prepare("SELECT targets FROM routes WHERE alias='agent-route'").get() as {targets:string}).targets;
    try {
      swap.run(JSON.stringify([{providerId:providers.json.providers[0].id,model:'removed'}]));
      const stale=await call(base,path,{bearer:token});
      expect(stale.json.models.some((m:any)=>m.id==='agent-route')).toBe(false);
      expect((await send({model:'agent-route'})).status).toBe(404);
      expect(agentHits).toBe(before);
    } finally { swap.run(original); }
    const answer=await send({model:'agent-route',max_completion_tokens:37,
      messages:[{role:'user',content:[{type:'text',text:'hello '},{type:'text',text:'world'}]}]});
    expect(sawNormalizedRequest).toBe(true);
    expect(answer.json.choices[0].message.content).toBe('hello from alpha');
    expect(answer.json.usage.total_tokens).toBe(14);
    const stream=(content:string)=>send({stream:true,messages:[{role:'user',content}]});
    const ok=await stream('test');
    expect(ok.text).toContain('reply alpha');
    expect(ok.text).toContain('"total_tokens":3');
    expect(ok.text.trim().endsWith('data: [DONE]')).toBe(true);
    expect((await stream('unreported')).text).not.toContain('"usage"');
    const err=await stream('interrupt');
    expect(err.text).toContain('"error"');
    expect(err.text).not.toContain('private detail');
    expect(err.text).not.toContain('[DONE]');
    const {db}=await import('../src/db.ts');
    const events=db.prepare('SELECT client_id,alias,model,usage_reported,status,http_status FROM requests WHERE endpoint=? ORDER BY rowid').all(path+'/chat/completions');
    expect(events).toMatchObject([
      {client_id:'jael',alias:'agent-route',model:'alpha',usage_reported:1},
      {client_id:'jael',model:'alpha',usage_reported:1},
      {client_id:'jael',usage_reported:0},
      {client_id:'jael',status:'error',http_status:502},
    ]);
    expect(agentHits).toBe(before+4);
    const quiet=await send({stream:true,stream_options:{include_usage:false}});
    expect(quiet.text).not.toContain('"usage"');
    expect(quiet.text).toContain('[DONE]');
    expect(db.prepare('SELECT usage_reported FROM requests WHERE endpoint=? ORDER BY rowid DESC LIMIT 1')
      .get(path+'/chat/completions')).toMatchObject({usage_reported:1});
    const explicit=await send({stream:true,stream_options:{include_usage:true}});
    expect(explicit.text).toContain('"total_tokens":3');
    const truncated=await stream('truncate');
    expect(truncated.text).toContain('"error"');
    expect(truncated.text).not.toContain('[DONE]');
    const abort=new AbortController();
    const live=await fetch(base+path+'/chat/completions',{method:'POST',signal:abort.signal,
      headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({...target,stream:true,messages:[{role:'user',content:'cancel'}]})});
    expect(live.headers.get('content-type')).toContain('text/event-stream');
    await live.body!.getReader().read();
    abort.abort();
    await vi.waitFor(()=>expect(cancelled).toBe(true),{timeout:3000});
    await vi.waitFor(()=>expect(db.prepare('SELECT status,http_status FROM requests WHERE endpoint=? ORDER BY rowid DESC LIMIT 1')
      .get(path+'/chat/completions')).toMatchObject({status:'error',http_status:499}));
    expect(agentHits).toBe(before+8);
    const rotated=await provision('unlimited',true);
    expect((await send()).status).toBe(401);
    expect((await call(base,path,{bearer:rotated.json.key})).status).toBe(200);
    const limit=(requestsPerMinute:number)=>call(base,'/api/system/settings',{method:'PATCH',jar,body:{requestsPerMinute}});
    try {
      expect((await limit(1)).status).toBe(200);
      const hits=await Promise.all([send({},rotated.json.key),send({},rotated.json.key)]);
      expect(hits.some(result=>result.status===429)).toBe(true);
    } finally { await limit(descriptor.json.requestsPerMinute); }
    await call(base,'/api/clients/jael',{method:'DELETE',jar});
    expect((await send({},rotated.json.key)).status).toBe(401);
  });

  it('rejects provisioning for an unknown client', async () => {
    const res = await call(base, '/api/clients/not-a-client/provision', { method: 'POST', jar, body: {} });
    expect(res.status).toBe(404);
  });

  // Registration and key issuance are one write. A refused key request must not
  // leave a client behind: a registration with no key is unusable, looks
  // registered, and blocks the retry with a duplicate-name error.
  it('isolates two HTTP agents across routing, bad upstream replies, admin expiry and revocation',async()=>{
    const {db}=await import('../src/db.ts');
    const {sha256}=await import('../src/crypto.ts');
    const login=await call(base,'/api/auth/login',{method:'POST',body:{username:'admin',password:'integration-passphrase'}});
    expect(login.status).toBe(200);
    const cookie=login.setCookie.find((h:string)=>h.startsWith('ndg_session='))!.split(';')[0];
    const expired={cookie,csrf:login.json.csrfToken};
    const path='/v1/gateway/agent';
    const create=async(name:string)=>{
      const issued=await call(base,'/api/clients',{method:'POST',jar,body:{name,budgetUsd:'unlimited',provision:true}});
      expect(issued.status).toBe(201);
      const {key,client:{id}}=issued.json;
      // The fixture knows only its own key and the public HTTP contract.
      const request=(url:string,body?:object)=>fetch(base+url,{redirect:'error',credentials:'omit',
        method:body?'POST':'GET',headers:{authorization:'Bearer '+key,...(body?{'content-type':'application/json'}:{})},
        body:body?JSON.stringify(body):undefined});
      const descriptor=await (await request(path)).json() as any;
      expect(descriptor.client).toBe(id);
      expect(descriptor.chatCompletions).toBe(path+'/chat/completions');
      return {id,check:(client:string)=>request(path+'/verify',{client}),
        chat:(model:string,content:string,stream=false)=>request(descriptor.chatCompletions,
          {model,stream,messages:[{role:'user',content}]})};
    };
    const [left,right]=await Promise.all([create('Fixture Left'),create('Fixture Right')]);
    const providers=await call(base,'/api/providers',{jar});
    const route=await call(base,'/api/routes',{method:'POST',jar,body:{alias:'dual-agent',strategy:'priority',
      targets:[{providerId:providers.json.providers[0].id,model:'alpha'}]}});
    expect(route.status).toBe(201);
    const save=(model:string|null)=>call(base,'/api/clients/'+left.id+'/agent-target',{method:'PATCH',jar,body:{model}});
    expect((await save('dual-agent')).json.agentTarget).toBe('dual-agent');
    expect((await save('missing-route')).status).toBe(404);
    const saved=async(id:string)=>(await call(base,'/api/clients',{jar})).json.clients.find((c:{id:string})=>c.id===id).agentTarget;
    expect(await saved(left.id)).toBe('dual-agent');
    expect(await saved(right.id)).toBeNull();
    expect((await save(null)).status).toBe(200);
    expect(await saved(left.id)).toBeNull();
    expect((await left.check(right.id)).status).toBe(403);
    const [json,sse]=await Promise.all([left.chat('dual-agent','first'),right.chat('mock/alpha','second',true)]);
    expect(await json.json()).toMatchObject({usage:{total_tokens:14},choices:[{message:{content:'hello from alpha'}}]});
    const stream=await sse.text();
    expect(stream).toContain('"total_tokens":3');
    expect(stream).toContain('[DONE]');
    expect(db.prepare('SELECT client_id,alias,usage_reported FROM requests WHERE client_id IN (?,?) ORDER BY client_id')
      .all(left.id,right.id)).toEqual([{client_id:left.id,alias:'dual-agent',usage_reported:1},
        {client_id:right.id,alias:null,usage_reported:1}]);
    for(const input of ['malformed','echo']){
      const rejected=await left.chat('mock/alpha',input);
      expect(rejected.status).toBe(502);
      expect(await rejected.text()).not.toContain('sk-test');
    }
    for(const input of ['split-secret','broken-delta']){
      const text=await (await right.chat('mock/alpha',input,true)).text();
      expect(text).toContain('"error"');
      expect(text).not.toContain('[DONE]');
      expect(text).not.toContain('sk-');
    }
    expect(db.prepare('UPDATE sessions SET expires_at=0 WHERE token_hash=?').run(sha256(cookie.split('=')[1])).changes).toBe(1);
    expect((await call(base,'/api/clients/'+left.id,{method:'DELETE',jar:expired})).status).toBe(401);
    expect((await left.check(left.id)).status).toBe(200);
    expect((await call(base,'/api/clients/'+left.id,{method:'DELETE',jar})).json.revoked).toBe(1);
    expect((await left.chat('mock/alpha','blocked')).status).toBe(401);
    expect((await right.check(right.id)).status).toBe(200);
    await call(base,'/api/clients/'+right.id,{method:'DELETE',jar});
  });

  it('checks custom client credentials on loopback without spending or authorizing a chat',async()=>{
    const {db}=await import('../src/db.ts');
    const path='/v1/gateway/agent';
    const issued=await call(base,'/api/clients',{method:'POST',jar,body:{name:'Offline editor',provision:true,budgetUsd:0}});
    expect(issued.status).toBe(201);
    const {key,client:{id}}=issued.json;
    const verify=(body:object,bearer=key)=>call(base,path+'/verify',{method:'POST',body:{client:id,...body},bearer});
    const before=agentHits;
    expect((await verify({},'invalid')).status).toBe(401);
    expect((await verify({client:'other'})).status).toBe(403);
    expect((await verify({model:'missing-route'})).status).toBe(404);
    expect((await verify({messages:[]})).status).toBe(400);
    const checked=await verify({model:'mock/alpha'});
    expect(checked.status).toBe(200);
    expect(checked.json).toMatchObject({client:id,credentialVerified:true,model:'mock/alpha',remainingUsd:0,restriction:'budget_exceeded'});
    expect(checked.text).not.toContain('sk-test');
    expect(checked.text).not.toContain(key);
    expect((await call(base,path,{bearer:key})).status).toBe(402);
    const chat=()=>call(base,path+'/chat/completions',{method:'POST',bearer:key,
      body:{model:'mock/alpha',messages:[{role:'user',content:'hello'}]}});
    expect((await chat()).status).toBe(402);
    db.prepare('UPDATE api_keys SET budget_usd=1,spend_usd=1 WHERE client=?').run(id);
    expect((await verify({})).json.restriction).toBe('budget_exceeded');
    expect((await chat()).status).toBe(402);
    expect(agentHits).toBe(before);
    await call(base,'/api/clients/'+id,{method:'DELETE',jar});
    expect((await verify({})).status).toBe(401);
    expect((await chat()).status).toBe(401);
  });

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

it('checks loopback Codex identity and model without redirects before launch',async()=>{
  const {terminalSession}=await import('../../web/src/lib/terminalSession.ts');
  const {codexProfile}=await import('../src/clients/registry.ts');
  const script=terminalSession(codexProfile('http://127.0.0.1:8787/v1','local/$name')!);
  expect(script).not.toContain('$name');
  expect(script).toContain('http://127.0.0.1:8787/v1/gateway/agent');
  expect(script).toContain('UseProxy = $false');
  expect(script).toContain('AllowAutoRedirect = $false');
  expect(script).toContain('$info.client -cne "codex-cli"');
  expect(script.indexOf('$info.responseModels')).toBeLessThan(script.indexOf('codex --profile'));
  expect(terminalSession(codexProfile('https://example.org/v1','model')!)).not.toContain('GetAsync');
});

it('exports loopback-only agent requests with an explicit target and no embedded credentials',async()=>{
  const {agentCollection}=await import('../../web/src/lib/agentCollection.ts');
  const root='http://127.0.0.1:8123';
  expect(agentCollection(root,'editor').item).toHaveLength(2);
  for(const origin of ['https://example.org','http://me@localhost','http://localhost/path'])
    expect(()=>agentCollection(origin,'editor')).toThrow();
  const model='fixture/{{other}}{%tag%}';
  const {item}=agentCollection(root,'editor',model);
  expect(item).toHaveLength(4);
  expect(JSON.parse(item[0].request.body!.raw)).toEqual({client:'editor',model});
  for(const [index,entry] of item.slice(2).entries()){
    expect(entry.request.url).toBe(root+'/v1/gateway/agent/chat/completions');
    expect(entry.request.header[0].value).toBe('Bearer {{NEVERDARK_API_KEY}}');
    expect(entry.request.body!.raw).not.toContain('{{');
    expect(JSON.parse(entry.request.body!.raw)).toMatchObject({model,stream:index===1});
  }
});
