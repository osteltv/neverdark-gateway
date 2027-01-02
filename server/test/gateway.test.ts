import { parallelReply } from './parallelLoop.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

// Point the gateway at a throwaway data directory before any module reads config.
const dataDir = mkdtempSync(join(tmpdir(), 'ndg-test-'));
process.env.NDG_DATA_DIR = dataDir;
process.env.LOG_LEVEL = 'silent';

let receivedChat:unknown;
const upstreamState = { failNext: 0, waiting:0, disconnected:0 };

function startUpstream(): Promise<{ server: http.Server; port: number }> {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.headers['content-type']?.startsWith('multipart/form-data')) {
      if (!body.includes('beta') || body.includes('mock/beta') || !body.includes('fixture-bytes') ||
          req.headers.authorization !== 'Bearer sk-test') { res.writeHead(400); return res.end(); }
      return res.end(JSON.stringify(req.url?.includes('audio') ? {text:'heard'} : {data:[{b64_json:'AQ=='}]}));
    }
    const parsed = body ? JSON.parse(body) : {};
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (url.pathname === '/__control') {
      upstreamState.failNext = parsed.failNext ?? 0;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{}');
    }

    if (upstreamState.failNext > 0) {
      upstreamState.failNext -= 1;
      res.writeHead(503, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'upstream unavailable' } }));
    }

    if (['/v1/responses', '/v1/images/generations', '/v1/embeddings', '/v1/audio/speech'].includes(url.pathname)) {
      if (parsed.model !== 'beta' || req.headers.authorization !== 'Bearer sk-test') {
        res.writeHead(401);
        return res.end();
      }
      if (url.pathname === '/v1/audio/speech') {
        res.writeHead(200, { 'content-type': 'audio/mpeg' });
        return res.end('test-audio');
      }
      if (url.pathname === '/v1/responses' && parsed.stream && process.env.NDG_TEST_CODEX && parsed.client_metadata) {
        res.writeHead(200,{'content-type':'text/event-stream'});
        const item={id:'msg_ndg',type:'message',role:'assistant',content:[{type:'output_text',text:'fixture-confirmed',annotations:[]}],status:'completed'};
        const response={object:'response',id:'resp_codex',status:'completed',output:[item]};
        for (const event of [{type:'response.created',response:{...response,status:'in_progress',output:[]}},
          {type:'response.output_item.added',item:{...item,content:[],status:'in_progress'},output_index:0},
          {type:'response.output_text.delta',delta:'fixture-confirmed',item_id:item.id,output_index:0,content_index:0},
          {type:'response.output_item.done',item,output_index:0},{type:'response.completed',response}])
          res.write('data: '+JSON.stringify(event)+'\n\n');
        return res.end();
      }
      if (url.pathname === '/v1/responses' && parsed.stream) {
        res.writeHead(200, {'content-type':'text/event-stream'});
        if (parsed.input==='changed-id' || parsed.input==='failed-detail') {
          res.write('data: '+JSON.stringify({type:'response.created',response:{id:'resp_start',status:'in_progress'}})+'\n\n');
          const failed=parsed.input==='failed-detail';
          return res.end('data: '+JSON.stringify({type:failed?'response.failed':'response.completed',
            response:{object:'response',id:failed?'resp_start':'other',status:failed?'failed':'completed',output:[],
              error:failed?{message:'private diagnostics'}:null}})+'\n\n');
        }
        if (parsed.input==='provider-error' || parsed.input==='duplicate-start') {
          const start={type:'response.created',response:{id:'resp_start'}};
          res.write('data: '+JSON.stringify(start)+'\n\n');
          const failure={type:'error',error:{code:'rate_limit_exceeded',message:'private upstream diagnostics'}};
          return res.end('data: '+JSON.stringify(parsed.input==='duplicate-start'?start:failure)+'\n\n');
        }
        if (parsed.input==='fragment') {
          res.write(': ping\r\nevent: response.output_text.delta\rdata: {"type":"response.output_text.delta",\r');
          return res.end('\ndata: "delta":"Èdè"}\r\rdata: {"type":"response.completed"}');
        }
        if (['incomplete','failed','cancelled','unordered'].includes(parsed.input)) {
          res.write('data: {"type":"response.created","sequence_number":0,"response":{"id":"resp_status"}}\n\n');
          return res.end('data: '+JSON.stringify({type:'response.'+parsed.input,sequence_number:parsed.input==='unordered'?0:1,
            response:{id:'resp_status',object:'response',status:parsed.input,output:[],usage:null}})+'\n\n');
        }
        res.write('data: {"type":"response.output_text.delta","delta":"ok"}\r\n\r\n');
        return res.end('data: {"type":"response.completed","response":{"object":"response","id":"resp_stream","status":"completed","output":[],"usage":{"input_tokens":1,"output_tokens":2}}}\n\n');
      }
      if (url.pathname === '/v1/responses') {
        if (parsed.input==='bad-usage' || parsed.input==='bad-output' || parsed.input==='failure-body') {
          return res.end(JSON.stringify({object:'response',id:'resp_bad',status:parsed.input==='failure-body'?'failed':'completed',
            usage:parsed.input==='bad-usage'?{input_tokens:2,output_tokens:-1}:null,
            output:parsed.input==='bad-output'?[{id:'bad',type:'function_call',call_id:''}]:[],
            error:parsed.input==='failure-body'?{message:'private diagnostics'}:null}));
        }
        if (parsed.input==='hold') {
          upstreamState.waiting++;
          res.once('close',()=>{ upstreamState.disconnected++; });
          return;
        }
        if (parsed.input==='private failure') {
          res.writeHead(503);
          return res.end('private upstream details');
        }
        if (parsed.input==='background check' && (parsed.background!==false || parsed.store!==false)) {
          res.writeHead(400);
          return res.end();
        }
        const tool = parsed.tool_choice?.name;
        const output = tool ? [{id:'fc_retained',type:'function_call',name:tool,arguments:'{}',call_id:'call1'}] : [];
        return res.end(JSON.stringify({ object:'response', id:tool?'resp_call':'resp_next',status:'completed',store:parsed.store,output,
          metadata:{tools:parsed.tools,choice:parsed.tool_choice,tags:parsed.metadata,text:parsed.text,top_logprobs:parsed.top_logprobs,input:parsed.input,previous:parsed.previous_response_id,instructions:parsed.instructions} }));
      }
      if (url.pathname === '/v1/images/generations') return res.end(JSON.stringify({ data: [{ b64_json: 'dGVzdA==' }] }));
      return res.end(JSON.stringify({ data: [{ embedding: [1, 2] }], usage: { prompt_tokens: 3, total_tokens: 3 } }));
    }

    if (url.pathname === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'alpha', context_window: 14 }, { id: 'beta', context_window: 128 }] }));
    }

    if (url.pathname === '/v1/chat/completions') {
      receivedChat=parsed.messages;
      if (parsed.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'streamed' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } })}\n\n`);
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          choices: [{ index: 0, message: { role: 'assistant', content: `hello from ${parsed.model}` }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
        }),
      );
    }

    if (url.pathname === '/v1/messages') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({
          content: [{ type: 'text', text: 'anthropic style' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 8, output_tokens: 3 },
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
  const headers: Record<string, string> = { 'content-type': 'application/json' };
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

describe('cryptography', () => {
  it('encrypts and decrypts provider secrets', async () => {
    const { encryptSecret, decryptSecret, secretHint } = await import('../src/crypto.ts');
    const cipher = encryptSecret('sk-super-secret-value');
    expect(cipher).not.toContain('sk-super-secret-value');
    expect(decryptSecret(cipher)).toBe('sk-super-secret-value');
    expect(secretHint('sk-super-secret-value')).toBe('••••alue');
  });

  it('verifies passwords without storing them', async () => {
    const { hashPassword, verifyPassword } = await import('../src/crypto.ts');
    const hash = hashPassword('correct horse battery');
    expect(hash).not.toContain('correct horse battery');
    expect(verifyPassword('correct horse battery', hash)).toBe(true);
    expect(verifyPassword('wrong password', hash)).toBe(false);
  });
});

describe('pricing', () => {
  it('has no built-in price table and only estimates from a stored price', async () => {
    const pricing = await import('../src/pricing.ts');
    // Prices come from the provider's catalogue or from the operator, never
    // from a table shipped with the application.
    expect('REFERENCE_PRICES' in pricing).toBe(false);
    expect('referencePrice' in pricing).toBe(false);
    expect(pricing.estimateCostUsd({ input: 3, output: 15 }, 1_000_000, 1_000_000)).toBe(18);
    expect(pricing.estimateCostUsd({ input: 3, output: 15 }, 0, 0)).toBe(0);
  });
});

describe('anthropic translation', () => {
  it('maps tool results and system prompts onto canonical messages', async () => {
    const { toAnthropicMessages } = await import('../src/providers/anthropic.ts');
    const { system, messages } = toAnthropicMessages([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hi' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"q":"x"}' } }],
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'result text' },
    ]);
    expect(system).toBe('be brief');
    expect(messages).toHaveLength(3);
    expect(messages[1]).toEqual({
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'call_1', name: 'lookup', input: { q: 'x' } }],
    });
    expect(messages[2]).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'result text' }],
    });
  });
});

describe('gateway end to end', () => {
  let app: Awaited<ReturnType<typeof import('../src/index.ts').buildServer>>;
  let base = '';
  let upstream: http.Server;
  let jar: Jar;
  let apiKey = '';
  let providerId = '';

  beforeAll(async () => {
    const started = await startUpstream();
    upstream = started.server;
    const { buildServer } = await import('../src/index.ts');
    app = await buildServer();
    if (process.env.NDG_LOOP) app.addHook('onResponse',async(req,reply)=>{
      if (reply.statusCode>=400 && req.url.startsWith('/v1/')) {
        const b=req.body as any;
        console.log('fixture request',req.routeOptions.url,reply.statusCode,Object.keys(b??{}).join(','),b?.tools?.map?.((t:any)=>t.type+':'+t.name).slice(0,15).join(','),b?.max_tokens);
      }
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as AddressInfo;
    base = `http://127.0.0.1:${address.port}`;

    const setup = await call(base, '/api/auth/setup', {
      method: 'POST',
      body: { username: 'admin', password: 'integration-passphrase' },
    });
    expect(setup.status).toBe(200);
    const cookie = setup.setCookie.map((entry) => entry.split(';')[0]).join('; ');
    jar = { cookie, csrf: setup.json.csrfToken };

    const provider = await call(base, '/api/providers', {
      method: 'POST',
      jar,
      body: { name: 'mock', kind: 'openai', baseUrl: `http://127.0.0.1:${started.port}/v1`, apiKey: 'sk-test' },
    });
    expect(provider.status).toBe(201);
    expect(provider.json.modelsSynced).toBe(2);
    providerId = provider.json.provider.id;

    // Give the mock's "alpha" a configured price so it is a priceable model.
    // "beta" stays unpriced, which is what the cost-integrity tests assert on.
    const models = await call(base, `/api/providers/${providerId}/models`, { jar });
    const alpha = models.json.models.find((model: { modelId: string }) => model.modelId === 'alpha');
    const priced = await call(base, `/api/models/${alpha.id}`, { method: 'PATCH', jar, body: { inputPrice: 1, outputPrice: 1 } });
    expect(priced.json.model.priced).toBe(true);

    const key = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'test', budgetUsd: 'unlimited' } });
    apiKey = key.json.key;
  });

  afterAll(async () => {
    await app.close();
    upstream.close();
  });

  it('routes an authenticated coding client only to approved, verified zero-cost models', async () => {
    const { db } = await import('../src/db.ts');
    const { resolveRoute, resetCircuits, executeChat, recordFailure } = await import('../src/routing.ts');
    const hits:string[]=[];
    let failure=0;
    const toolPaths:string[]=[];
    const parallel=['claude','codex','grok'].includes(process.env.NDG_LOOP ?? '');
    let external=false;
    let observed=false;
    const fn=(id:string)=>({id,type:'function',function:{name:'read',arguments:'{"path":"marker.txt"}'}});
    const fixture=http.createServer(async(req,res)=>{
      let raw='';
      for await (const c of req) raw+=c;
      if(req.url?.endsWith('/models')) {
        res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify({data:[{id:'coder', context_length:4096}]}));
      }
      const body=JSON.parse(raw);
      hits.push(req.url!);
      const reading=external && parallel ? !!body.tools?.length : body.tools?.some((t:any)=>t.function.name==='read');
      if (external && reading) toolPaths.push(req.url!);
      if(failure && (!external || reading)) {
        const status=failure;
        failure=0;
        if(status===998) {
          res.writeHead(200,{'content-type':'text/event-stream'});
          return res.end('data: '+JSON.stringify({choices:[{index:0,delta:{tool_calls:[
            {index:0,id:'partial_call',type:'function',function:{name:'read',arguments:'{'}}]}}]})+'\n\n');
        }
        if(status===999) {
          res.writeHead(200,{'content-type':'text/event-stream'});
          return res.end('data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}\n\n');
        }
        res.writeHead(status);
        return res.end('private diagnostic');
      }
      if(external && parallel && reading) {
        observed=parallelReply(res,body,req.url!.endsWith('/responses'));
        return;
      }
      if(req.url?.endsWith('/responses')) {
        res.setHeader('content-type','application/json');
        return res.end(JSON.stringify({object:'response',id:'resp_auto_'+hits.length,model:body.model,status:'completed',output:[]}));
      }
      const usage={prompt_tokens:2,completion_tokens:1,total_tokens:3};
      if (reading) {
        const tool=body.messages.find((m:any)=>m.role==='tool' && m.tool_call_id==='read1');
        const firstRead=JSON.stringify(tool ?? {}).includes('fixture-marker-581');
        const second=body.messages.find((m:any)=>m.role==='tool' && m.tool_call_id==='read2');
        const done=firstRead && (!external || JSON.stringify(second ?? {}).includes('second-marker-792'));
        if (done && body.stream) observed=true;
        const calls=external?[fn(firstRead?'read2':'read1')]:[fn('read1'),fn('read2')];
        if(external) calls[0].function.arguments=JSON.stringify({
          [process.env.NDG_LOOP==='opencode'?'filePath':'path']:firstRead?'second.txt':'marker.txt'
        });
        const finish_reason=done?'stop':'tool_calls';
        const message=done?{role:'assistant',content:external?'second-marker-792':'fixture-marker-581'}:{role:'assistant',content:null,tool_calls:calls};
        if (!body.stream) {
          res.setHeader('content-type','application/json');
          return res.end(JSON.stringify({choices:[{index:0,message,finish_reason}],usage}));
        }
        res.writeHead(200,{'content-type':'text/event-stream'});
        const emit=(delta:any,finish_reason:string|null=null)=>res.write('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason}]})+'\n\n');
        emit({role:'assistant'});
        if(done) emit({content:message.content});
        else {
          emit({tool_calls:calls.map((c,index)=>({...c,index,function:{name:'read',arguments:'{'}}))});
          emit({tool_calls:calls.map((c,index)=>({index,function:{arguments:c.function.arguments.slice(1)}})).reverse()});
        }
        emit({},finish_reason);
        return res.end('data: [DONE]\n\n');
      }
      if(body.stream) {
        res.writeHead(200,{'content-type':'text/event-stream'});
        return res.end('data: '+JSON.stringify({choices:[{index:0,delta:{content:'ok'},finish_reason:'stop'}],usage})+'\n\ndata: [DONE]\n\n');
      }
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({choices:[{index:0,message:{role:'assistant',content:'ok'},finish_reason:'stop'}],usage}));
    });
    await new Promise<void>(done=>fixture.listen(0,'127.0.0.1',done));
    const admin=async(path:string,body?:unknown,method=body?'POST':'GET')=>call(base,'/api/'+path,{jar,method,body});
    const ids:string[]=[];
    try {
      for(const name of ['autofirst','autosecond']) {
        const baseUrl='http://127.0.0.1:'+(fixture.address() as AddressInfo).port+'/'+name;
        const p=(await admin('providers',{name,kind:'openai',baseUrl})).json.provider;
        expect((await admin('routes')).json.automatic.some((o:any)=>o.providerId===p.id)).toBe(false);
        expect((await admin('providers/'+p.id+'/test',{})).json.ok).toBe(true);
        const m=(await admin('providers/'+p.id+'/models')).json.models[0];
        ids.push(m.id);
        await admin('models/'+m.id,{chatFeatures:['chat/completions','stream']},'PATCH');
      }
      const targets=(await admin('routes')).json.automatic.filter((o:any)=>o.name.startsWith('auto'));
      expect(targets).toHaveLength(2);
      const route={alias:'autocode',strategy:'auto',targets};
      expect((await admin('routes',route)).status).toBe(400);
      for(const id of ids) await admin('models/'+id,{inputPrice:0,outputPrice:0},'PATCH');
      expect((await admin('routes',route)).status).toBe(201);
      const model=route.alias;
      const messages=[{role:'user' as const,content:'private prompt'}];
      const chat={model,messages};
      const routes=(extra={})=>resolveRoute(model,{...chat,...extra}).targets;
      expect(routes()).toHaveLength(2);
      expect(routes({max_tokens:4096})).toHaveLength(0);
      expect(routes({tools:[{}]})).toHaveLength(0);
      expect(routes({response_format:{type:'json_schema'}})).toHaveLength(0);
      expect(routes({messages:[{content:[{type:'image_url'}]}]})).toHaveLength(0);
      await admin('models/'+ids[1],{chatFeatures:['chat/completions','tools','stream','image_url','json_schema']},'PATCH');
      expect(routes({tools:[{}],response_format:{type:'json_schema'}})).toHaveLength(1);
      await admin('models/'+ids[0],{inputPrice:1},'PATCH');
      expect(routes()).toHaveLength(1);
      await admin('models/'+ids[0],{inputPrice:0},'PATCH');
      const key=(await admin('clients/codex-cli/provision',{budgetUsd:'unlimited',rotate:true})).json.key;
      const send=(stream=false,credential=key)=>fetch(base+'/v1/gateway/agent/chat/completions',{
        method:'POST',headers:{authorization:'Bearer '+credential,'content-type':'application/json'},body:JSON.stringify({...chat,stream})
      });
      const zero=(await admin('keys',{name:'zero-auto',budgetUsd:0})).json.key;
      expect((await call(base,'/v1/chat/completions',{method:'POST',bearer:zero,body:chat})).status).toBe(402);
      expect(hits).toHaveLength(0);
      failure=503;
      const result=await send();
      expect(result.status).toBe(200);
      expect(new Set(hits).size).toBe(2);
      const row=db.prepare("SELECT attempts,strategy FROM requests WHERE alias='autocode' ORDER BY ts DESC LIMIT 1").get() as any;
      expect(row.strategy).toBe('auto');
      expect(JSON.parse(row.attempts)).toHaveLength(2);
      expect(row.attempts).not.toMatch(/private/);
      failure=429;
      expect(await (await send(true)).text()).toContain('ok');
      expect(hits).toHaveLength(4);
      failure=400;
      expect((await send()).ok).toBe(false);
      expect(hits).toHaveLength(5);
      failure=999;
      await (await send(true)).text();
      expect(hits).toHaveLength(6);
      resetCircuits();
      const { ADAPTERS } = await import('../src/providers/index.ts');
      const stalled = vi.spyOn(ADAPTERS.openai, 'chat').mockImplementation(async (_provider, _request, signal) =>
        new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), {once:true})));
      try {
        const cancel = new AbortController();
        const pending = executeChat(chat, resolveRoute(model,chat), cancel.signal, 1000);
        cancel.abort();
        await expect(pending).rejects.toThrow();
        await expect(executeChat(chat, resolveRoute(model,chat), new AbortController().signal, 15)).rejects.toThrow();
        expect(stalled).toHaveBeenCalledTimes(2);
      } finally {
        stalled.mockRestore();
        resetCircuits();
      }
      const signal=AbortSignal.abort();
      await expect(executeChat(chat,resolveRoute(model,chat),signal,500)).rejects.toThrow();
      expect(hits).toHaveLength(6);
      resetCircuits();
      for (const id of ids) await admin('models/'+id,{endpoints:['responses'],chatFeatures:['chat/completions','stream','tools','tool_choice','parallel_tool_calls']},'PATCH');
      const nativeStart=hits.length;
      failure=503;
      const native=await call(base,'/v1/responses',{method:'POST',bearer:key,body:{model,input:'hello'}});
      expect(native.json).toMatchObject({model,status:'completed'});
      expect(hits.length).toBe(nativeStart+2);
      expect(hits[nativeStart]).not.toEqual(hits[nativeStart+1]);
      const turn=async(previous_response_id?:string)=>fetch(base+'/v1/responses',{
        method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json','x-ndg-local-continuation':'true'},
        body:JSON.stringify({model,input:'continue',previous_response_id})
      });
      const retained=await (await turn()).json() as {id:string};
      expect(retained.id).toMatch(/^resp_auto_/);
      const pinned=hits.at(-1);
      resetCircuits();
      const next=await (await turn(retained.id)).json();
      expect(next).toMatchObject({model,previous_response_id:retained.id});
      expect(hits.at(-1)).toBe(pinned);
      const ask=(history:unknown[],stream=false)=>call(base,'/v1/gateway/agent/chat/completions',{method:'POST',bearer:key,
        body:{model,messages:history,stream,parallel_tool_calls:true,tools:[{type:'function',function:{name:'read'}}]}});
      const answer=(await ask(messages)).json;
      expect(answer.model).toBe(model);
      const assistant=answer.choices[0].message;
      expect(assistant.tool_calls).toEqual([fn('read1'),fn('read2')]);
      const outputFor=(id:string)=>({role:'tool',tool_call_id:id,content:'fixture-marker-581'});
      const complete=[...messages,assistant,outputFor('read2'),outputFor('read1')];
      expect((await ask([...complete,outputFor('read1')])).status).toBe(400);
      expect((await ask(complete)).json.choices[0].message.content).toBe('fixture-marker-581');
      const sse=(await ask(messages,true)).text;
      expect(sse).toContain('read2');
      expect(sse).toContain('marker.txt');
      expect(sse).not.toContain('coder');
      const beforePartial=hits.length;
      failure=998;
      const broken=await ask(messages,true);
      expect(broken.status).toBe(502);
      expect(broken.text).not.toContain('partial_call');
      expect(hits.length).toBe(beforePartial+1);
      if (process.env.NDG_LOOP) {
        const {agentLoop}=await import('./agentLoop.ts');
        resetCircuits();
        external=true;
        failure=503;
        observed=false;
        const client=process.env.NDG_LOOP==='claude'?'claude-code':process.env.NDG_LOOP==='grok'?'grok-build':'codex-cli';
        const credential=client==='codex-cli'?key:(await admin('clients/'+client+'/provision',{budgetUsd:'unlimited'})).json.key;
        const ok=await agentLoop(base,credential);
        console.log('agent loop',process.env.NDG_LOOP,{ok,observed,toolPaths});
        expect(observed && ok).toBe(true);
        expect(toolPaths).toHaveLength(parallel?3:4);
        expect(toolPaths[0]).not.toEqual(toolPaths[1]);
      }
      resetCircuits();
      const first=routes()[0];
      for(let i=0;i<3;i++)recordFailure(first,'fixture');
      expect(routes()).toHaveLength(1);
      resetCircuits();
      expect(routes()).toHaveLength(2);
      db.prepare('UPDATE providers SET last_test_ok=0 WHERE id=?').run(first.providerId);
      expect(routes()).toHaveLength(1);
      db.prepare("UPDATE providers SET last_test_ok=1, base_url='https://changed.invalid/v1' WHERE id=?").run(first.providerId);
      expect(routes()).toHaveLength(1);
    } finally {
      resetCircuits();
      db.prepare("DELETE FROM routes WHERE alias='autocode'").run();
      fixture.close();
    }
  });

  it('rejects requests without a gateway key', async () => {
    const res = await call(base, '/v1/chat/completions', { method: 'POST', body: { model: 'mock/alpha', messages: [] } });
    expect(res.status).toBe(401);
    expect(res.json.error.code).toBe('invalid_api_key');
  });

  it('serves an OpenAI-compatible completion through a provider model', async () => {
    const res = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'mock/alpha', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(res.status).toBe(200);
    expect(res.json.choices[0].message.content).toBe('hello from alpha');
    expect(res.json.usage.total_tokens).toBe(14);
  });

  it('streams OpenAI-compatible chunks and a terminating [DONE]', async () => {
    const res = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'mock/alpha', stream: true, messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(res.status).toBe(200);
    expect(res.text).toContain('"content":"streamed"');
    expect(res.text).toContain('data: [DONE]');
  });

  it('falls back to the next target when the first one fails', async () => {
    const route = await call(base, '/api/routes', {
      method: 'POST',
      jar,
      body: {
        alias: 'fallback-route',
        strategy: 'priority',
        targets: [
          { providerId, model: 'alpha' },
          { providerId, model: 'beta' },
        ],
      },
    });
    expect(route.status).toBe(201);

    upstreamState.failNext = 1;
    const res = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'fallback-route', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(res.status).toBe(200);
    expect(res.json.choices[0].message.content).toBe('hello from beta');

    const logged = await call(base, '/api/requests?limit=1', { jar });
    const entry = logged.json.requests[0];
    expect(entry.alias).toBe('fallback-route');
    expect(entry.attempts).toHaveLength(2);
    expect(entry.attempts[0].ok).toBe(false);
    expect(entry.attempts[1].ok).toBe(true);
  });

  it('answers Anthropic-shaped clients on /v1/messages', async () => {
    const res = await call(base, '/v1/messages', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'mock/alpha', max_tokens: 64, messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(res.status).toBe(200);
    expect(res.json.type).toBe('message');
    // The target provider is OpenAI-compatible, so the Anthropic ingress translated
    // the request and translated the OpenAI answer back into Anthropic shape.
    expect(res.json.content[0]).toEqual({ type: 'text', text: 'hello from alpha' });
    expect(res.json.usage.input_tokens).toBe(10);
    expect(res.json.stop_reason).toBe('end_turn');
  });

  it('translates the Anthropic dialect onto an Anthropic upstream', async () => {
    const provider = await call(base, '/api/providers', {
      method: 'POST',
      jar,
      body: { name: 'mockclaude', kind: 'anthropic', baseUrl: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`, apiKey: 'sk-ant' },
    });
    expect(provider.status).toBe(201);
    const res = await call(base, '/v1/messages', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'mockclaude/alpha', max_tokens: 64, messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(res.status).toBe(200);
    expect(res.json.content[0]).toEqual({ type: 'text', text: 'anthropic style' });
    expect(res.json.usage.input_tokens).toBe(8);
  });

  it('returns 404 for an unknown model', async () => {
    const res = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'does-not-exist', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(res.status).toBe(404);
    expect(res.json.error.code).toBe('model_not_found');
  });

  it('blocks zero budgets on every inference family before routing', async () => {
    const issued = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'blocked', budgetUsd: 0 } });
    expect(issued.json.budgetUsd).toBe(0);
    for (const path of ['chat/completions','responses','embeddings','images/generations','audio/speech']) {
      const res = await call(base, '/v1/' + path, { method: 'POST', bearer: issued.json.key, body: { model: 'mock/alpha' } });
      expect(res.status, path).toBe(402);
    }
  });

  it('enforces a spend budget on the API key', async () => {
    const small = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'too-small', budgetUsd: 0.00001 } });
    expect((await call(base,'/v1/chat/completions',{method:'POST',bearer:small.json.key,
      body:{model:'mock/alpha',messages:[{role:'user',content:'hi'}]}})).status).toBe(402);
    const created = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'capped', budgetUsd: 0.000014 } });
    const cappedKey = created.json.key;
    const keyList = await call(base, '/api/keys', { jar });
    const cappedId = keyList.json.keys.find((key: { name: string }) => key.name === 'capped').id;
    await call(base, `/api/keys/${cappedId}/reset-spend`, { method: 'POST', jar });
    // Charge the key first so the budget is genuinely exhausted: 14 tokens at the
    // alpha price exactly exhaust the budget.
    const charged = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: cappedKey,
      body: { model: 'mock/alpha', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(charged.status).toBe(200);
    const res = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: cappedKey,
      body: { model: 'mock/alpha', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(res.status).toBe(402);
    expect(res.json.error.code).toBe('budget_exceeded');
  });

  it('serializes reservations across concurrent requests to a limited key', async () => {
    const issued = await call(base, '/api/keys', {method:'POST',jar,body:{name:'concurrent',budgetUsd:0.000014}});
    const run = () => call(base,'/v1/chat/completions',{method:'POST',bearer:issued.json.key,
      body:{model:'mock/alpha',messages:[{role:'user',content:'hi'}]}});
    expect((await Promise.all([run(),run()])).map(r => r.status).sort()).toEqual([200,402]);
  });

  it('refuses an unpriced model for a key that carries a spend budget', async () => {
    const created = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'budgeted', budgetUsd: 5 } });
    const budgeted = created.json.key as string;
    const res = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: budgeted,
      body: { model: 'mock/beta', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(res.status).toBe(402);
    expect(res.json.error.code).toBe('unpriced_model');
  });

  it('records unpriced usage as unpriced rather than a zero cost', async () => {
    const res = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: apiKey,
      body: { model: 'mock/beta', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(res.status).toBe(200);

    const log = await call(base, '/api/requests?search=beta', { jar });
    const row = log.json.requests[0];
    expect(row.model).toBe('beta');
    expect(row.unpriced).toBe(true);
    expect(row.costUsd).toBe(0);

    const caps = await call(base, '/v1/gateway/capabilities', { bearer: apiKey });
    const beta = caps.json.models.find((model: { id: string }) => model.id === 'mock/beta');
    expect(beta.priced).toBe(false);
  });

  it('keeps unpriced models unknown on toggle and gates native endpoints by permission and budget', async () => {
    const models = await call(base, '/api/providers/' + providerId + '/models', { jar });
    const beta = models.json.models.find((model: { modelId: string }) => model.modelId === 'beta');
    const patch = (body: unknown) => call(base, '/api/models/' + beta.id, { method: 'PATCH', jar, body });
    expect((await patch({ enabled: false })).json.model.priced).toBe(false);
    expect((await patch({ enabled: true })).json.model.priced).toBe(false);
    const send = (endpoint: string, fields: object, bearer = apiKey) => call(base, '/v1/' + endpoint,
      { method: 'POST', bearer, body: { model: 'mock/beta', ...fields } });
    expect((await send('embeddings', { input: 'test' })).status).toBe(400);
    expect((await send('responses', { input: 'test' }, '')).status).toBe(401);
    const endpoints = ['responses', 'embeddings', 'images/generations', 'audio/speech', 'audio/transcriptions', 'audio/translations', 'images/edits', 'images/variations'];
    expect((await patch({ endpoints })).json.model.priced).toBe(false);
    try {
      const clients = await call(base,'/api/clients',{jar});
      const agent = clients.json.clients.find((item:any)=>item.id==='codex-cli');
      expect(agent.responseModels).toContain('mock/beta');
      expect(agent.body).toContain('wire_api = "responses"');
      expect(agent.body).not.toContain(apiKey);
      if (process.env.NDG_TEST_CODEX) {
        const {execFile} = await import('node:child_process');
        const {writeFileSync}=await import('node:fs');
        const {codexProfile}=await import('../src/clients/registry.ts');
        const dir=mkdtempSync(join(tmpdir(),'ndg-codex-'));
        const issued=await call(base,'/api/clients/codex-cli/provision',{jar,method:'POST',body:{budgetUsd:'unlimited'}});
        writeFileSync(join(dir,'neverdark.config.toml'),codexProfile(base+'/v1','mock/beta')!);
        const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:dir,TMP:dir,USERPROFILE:dir,HOME:dir,CODEX_HOME:dir,
          NEVERDARK_API_KEY:issued.json.key,HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1,localhost'};
        const runCodex=()=>new Promise<boolean>(resolve=>execFile(process.env.NDG_TEST_CODEX!,
          ['exec','--ephemeral','--skip-git-repo-check','--sandbox','read-only','--profile','neverdark','Answer only fixture-confirmed. Do not use tools.'],
          {env,cwd:dir,timeout:16000,windowsHide:true},(error,out)=>{
            resolve(!error && out.includes('fixture-confirmed'));
          }).stdin?.end());
        expect(await runCodex()).toBe(true);
        const {db}=await import('../src/db.ts');
        const events=()=>db.prepare("SELECT model,provider_id,status,usage_reported FROM requests WHERE client_id='codex-cli' AND endpoint='/v1/responses'").all();
        expect(events()).toEqual([{model:'beta',provider_id:providerId,status:'success',usage_reported:0}]);
        const listing=await call(base,'/api/clients',{jar});
        const usage=listing.json.clients.find((c:any)=>c.id==='codex-cli').usage;
        expect(usage.missingUsage).toBe(1);
        expect(usage.lastSuccessAt).toBeGreaterThan(0);
        const setBudget=(budgetUsd:number|string)=>call(base,'/api/clients/codex-cli/provision',{jar,method:'POST',body:{budgetUsd}});
        expect((await setBudget(0)).status).toBe(200);
        expect((await send('responses',{input:'blocked'},issued.json.key)).status).toBe(402);
        expect(await runCodex()).toBe(false);
        expect((await setBudget('unlimited')).status).toBe(200);
        await patch({endpoints:[]});
        expect((await send('responses',{input:'disabled'},issued.json.key)).status).toBe(400);
        await patch({endpoints});
        expect((await call(base,'/api/clients/codex-cli',{jar,method:'DELETE',body:{}})).json.revoked).toBe(1);
        expect((await send('responses',{input:'revoked'},issued.json.key)).status).toBe(401);
        expect(await runCodex()).toBe(false);
        expect(events()).toHaveLength(1);
      }
      const limited = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'limited native', budgetUsd: 2 } });
      expect((await send('embeddings', { input: 'test' }, limited.json.key)).status).toBe(402);
      expect((await send('responses', { input: 'test', store: true })).status).toBe(400);
      expect((await send('responses', { input: 'test' })).json.store).toBe(false);
      const turn = async (body:object,token=apiKey) => fetch(base+'/v1/responses',{method:'POST',
        headers:{authorization:'Bearer '+token,'content-type':'application/json','x-ndg-local-continuation':'true'},
        body:JSON.stringify({model:'mock/beta',...body})});
      const scoped = [{type:'namespace',name:'local',description:'Local operations',
        tools:[{type:'function',name:'lookup',parameters:{type:'object'},strict:false}]}];
      const forwarded=await send('responses',{input:'test',tools:scoped,tool_choice:'auto'});
      expect(forwarded.json.metadata).toMatchObject({tools:scoped,choice:'auto'});
      for (const type of ['web_search','file_search','computer_use_preview','code_interpreter','image_generation','mcp','custom']) {
        for (const fields of [{tools:[{type}]},{tools:[{...scoped[0],tools:[{type}]}]},{tool_choice:{type}}]) {
          const rejected=await send('responses',{input:'test',...fields});
          expect(rejected.status).toBe(400);
          expect(rejected.json.error.code).toBe('unsupported_capability');
        }
      }
      const first = await turn({input:'lookup',instructions:'test',tools:[{type:'function',name:'lookup',parameters:{type:'object'}}],
        tool_choice:{type:'function',name:'lookup'}});
      const result = await first.json() as any;
      expect(result.metadata.instructions).toBe('test');
      expect(result.store).toBe(false);
      const format={type:'json_schema',name:'answer',schema:{type:'object',properties:{}},strict:true};
      const ref={input:[{type:'item_reference',id:'fc_retained'},{type:'function_call_output',call_id:'call1',output:'ok'}],
        text:{format},top_logprobs:3};
      const referenced=await send('responses',ref);
      expect(referenced.json.metadata).toMatchObject({text:{format},top_logprobs:3});
      expect(referenced.json.metadata.input[0].type).toBe('function_call');
      for (const bad of [{top_logprobs:21},{top_logprobs:1.5},{text:{format:{type:'json_schema'}}},{text:{unsupported:true}}])
        expect((await send('responses',{input:'test',...bad})).status).toBe(400);
      const tags={label:'Èdè Yorùbá',note:'🌐'.repeat(512)};
      expect((await send('responses',{input:'test',metadata:tags})).json.metadata.tags).toEqual(tags);
      for (const metadata of [[],{bad:false},{note:'🌐'.repeat(513)},{['x'.repeat(65)]:'a'},
        Object.fromEntries(Array.from({length:17},(_,i)=>[String(i),'x']))])
        expect((await send('responses',{input:'test',metadata})).status).toBe(400);
      const callItem=(call_id:string)=>({type:'function_call',name:'lookup',arguments:'{}',call_id});
      const outputItem=(call_id:string)=>({type:'function_call_output',call_id,output:[{type:'input_text',text:'ok'}]});
      const parallel=[callItem('left'),callItem('right'),outputItem('right'),outputItem('left')];
      expect((await send('responses',{input:parallel})).json.metadata.input).toEqual(parallel);
      expect((await send('responses',{input:[...parallel.slice(0,3),{role:'user',content:'continue'},parallel[3]]})).status).toBe(400);
      expect((await send('responses',{input:'test',tools:[{type:'function',name:'lookup',strict:'yes'}]})).status).toBe(400);
      expect((await send('responses',{input:[{role:'user',content:[{type:'input_image',detail:'bad',image_url:'data:image/png;base64,AA=='}]}]})).status).toBe(400);
      const caps=async (bearer:string)=>(await call(base,'/v1/gateway/capabilities',{bearer})).json;
      expect((await caps(apiKey)).capabilities.responses).toBe(true);
      expect((await caps(apiKey)).capabilities).toMatchObject({localBackgroundResponses:true,hostedResponseTools:false});
      expect((await caps(limited.json.key)).capabilities.localBackgroundResponses).toBe(false);
      expect((await caps(limited.json.key)).capabilities.responses).toBe(false);
      const {db}=await import('../src/db.ts');
      const transport=await import('../src/mcpTransport.ts');
      const mixed={content:[{type:'text',text:'hello'},{type:'resource',resource:{uri:'urn:m',text:'data'}},
        {type:'resource_link',name:'example',uri:'https://example.org/doc'}],
        structuredContent:{nullable:null,list:[1,2]},_meta:{trace:'ok'},isError:false};
      const fixture=vi.spyOn(transport,'postMcp').mockImplementation(async (_,headers,body)=>{
        const msg=JSON.parse(body);
        if (!msg.id) return new Response(null,{status:202});
        const result=msg.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{},resources:{}}}:
          msg.method==='tools/list'?{tools:[{name:'lookup',inputSchema:{type:'object'}}]}:
          msg.method==='resources/list'?{resources:[{uri:'urn:m',name:'example'}]}:
          msg.method==='resources/read'?{contents:[mixed.content[1].resource]}:mixed;
        return Response.json({jsonrpc:'2.0',id:msg.id,result});
      });
      db.prepare("INSERT INTO mcp_servers (id,name,url,enabled,status,created_at) VALUES ('fixture','Fixture','https://fixture.example',1,'unchecked',1)").run();
      const admin=(path:string,body:object)=>call(base,'/api/mcp/fixture/'+path,{jar,method:'POST',body});
      let item;
      try {
        const checkedAt=(await admin('refresh',{})).json.server.checkedAt;
        const approved={confirmed:true,checkedAt};
        const options={...approved,name:'lookup',arguments:{},callId:'call1'};
        expect((await admin('resources',{...approved,operation:'read',uri:'urn:m'})).json.contents).toEqual([mixed.content[1].resource]);
        expect((await admin('call',{...options,clientFormat:'invalid'})).status).toBe(400);
        expect((await admin('call',{...options,confirmed:false,clientFormat:'chat'})).status).toBe(400);
        const chat=(await admin('call',{...options,clientFormat:'chat'})).json;
        expect(chat).toMatchObject({serverId:'fixture',callId:'call1',toolName:'lookup',result:mixed});
        const messages=[{role:'user',content:'lookup'},{role:'assistant',content:null,
          tool_calls:[{id:'call1',type:'function',function:{name:'lookup',arguments:'{}'}}]},chat.clientItem];
        expect((await send('chat/completions',{model:'mock/alpha',messages})).status).toBe(200);
        expect(receivedChat).toEqual(messages);
        expect(JSON.parse(chat.clientItem.content)).toEqual(mixed);
        item=(await admin('call',{...options,clientFormat:'responses'})).json.clientItem;
      } finally {
        fixture.mockRestore();
        db.prepare("DELETE FROM mcp_servers WHERE id='fixture'").run();
      }
      const follow = {previous_response_id:result.id,input:[item]};
      const next = await (await turn(follow)).json() as any;
      expect(next.metadata.input.map((i:any)=>i.type)).toEqual([undefined,'function_call','function_call_output']);
      expect(JSON.parse(next.metadata.input[2].output)).toEqual(mixed);
      expect(next.metadata.previous).toBeUndefined();
      expect(next.previous_response_id).toBe(result.id);
      const other = await call(base,'/api/keys',{method:'POST',jar,body:{name:'separate',budgetUsd:'unlimited'}});
      expect((await turn(ref,other.json.key)).status).toBe(404);
      expect((await turn(follow,other.json.key)).status).toBe(404);
      const list=(query:string,token=apiKey,id=next.id)=>fetch(base+'/v1/responses/'+id+'/input_items?'+query,
        {headers:{authorization:'Bearer '+token}});
      expect((await list('',other.json.key)).status).toBe(404);
      const page=await list('limit=2');
      expect(page.headers.get('cache-control')).toBe('no-store');
      const batch=await page.json() as any;
      expect(batch.data.map((item:any)=>item.type)).toEqual(['function_call_output','function_call']);
      expect(batch.has_more).toBe(true);
      const tail=await (await list('after='+batch.last_id)).json() as any;
      expect(tail.has_more).toBe(false);
      expect(tail.data[0].content).toEqual([{type:'input_text',text:'lookup'}]);
      expect(await (await list('order=asc&limit=1')).json()).toMatchObject({first_id:tail.last_id});
      for (const bad of ['after=unknown','limit=101','order=random','include=unknown'])
        expect((await list(bad)).status).toBe(400);
      const lookup=(token:string,method='GET')=>fetch(base+'/v1/responses/'+result.id,{method,headers:{authorization:'Bearer '+token}});
      expect((await lookup(other.json.key)).status).toBe(404);
      expect((await lookup(other.json.key,'DELETE')).status).toBe(404);
      expect(await (await lookup(apiKey)).json()).toEqual(result);
      expect(await (await lookup(apiKey,'DELETE')).json()).toEqual({object:'response.deleted',id:result.id,deleted:true});
      expect((await lookup(apiKey)).status).toBe(404);
      expect((await turn(ref)).status).toBe(404);
      expect((await list('',apiKey,result.id)).status).toBe(404);
      expect((await turn(follow)).status).toBe(404);
      // Exercise cancellation over real sockets, using a dedicated key and the normal rate limiter.
      const worker=other.json.key;
      const launch=(input:unknown,fields:object={})=>turn({input,background:true,...fields},worker);
      const poll=(id:string,method='GET',bearer=worker)=>call(base,'/v1/responses/'+id+
        (method==='POST'?'/cancel':''),{method,bearer,body:method==='GET'?undefined:{}});
      expect((await send('responses',{input:'test',background:true})).status).toBe(400);
      expect((await launch('test',{stream:true})).status).toBe(400);
      expect((await launch('test',{store:false})).status).toBe(400);
      const jobs=await Promise.all(['hold','hold'].map(async input=>(await (await launch(input)).json()) as any));
      const [one,two]=jobs.map(j=>j.id);
      expect(one).not.toBe(two);
      await expect.poll(()=>upstreamState.waiting).toBe(2);
      expect((await launch('excess')).status).toBe(429);
      expect((await poll(one)).json).toMatchObject({status:'in_progress',background:true,usage:null});
      expect((await poll(one,'DELETE')).status).toBe(409);
      expect((await poll(one,'POST',apiKey)).status).toBe(404);
      expect((await poll(one,'GET',apiKey)).status).toBe(404);
      for (const id of [one,one,two]) expect((await poll(id,'POST')).json.status).toBe('cancelled');
      await expect.poll(()=>upstreamState.disconnected).toBe(2);
      expect((await poll(one)).json.status).toBe('cancelled');
      expect((await launch('test',{previous_response_id:one})).status).toBe(404);
      const background=await (await launch('background check',{store:true})).json() as any;
      expect(background).toMatchObject({status:'in_progress',store:true,background:true});
      await expect.poll(async ()=>(await poll(background.id)).json.status).toBe('completed');
      expect((await poll(background.id,'POST')).json).toMatchObject({id:background.id,status:'completed'});
      const failed=await (await launch('private failure')).json() as any;
      await expect.poll(async ()=>(await poll(failed.id)).json.status).toBe('failed');
      expect((await poll(failed.id)).text).not.toContain('private upstream details');
      const toolJob=await (await launch('tool',{tools:[{type:'function',name:'lookup'}],
        tool_choice:{type:'function',name:'lookup'}})).json() as any;
      await expect.poll(async ()=>(await poll(toolJob.id)).json.status).toBe('completed');
      const followJob=await (await launch(follow.input,{previous_response_id:toolJob.id})).json() as any;
      await expect.poll(async ()=>(await poll(followJob.id)).json.status).toBe('completed');
      const third=await (await launch('continue',{previous_response_id:followJob.id})).json() as any;
      await expect.poll(async ()=>(await poll(third.id)).json.status).toBe('completed');
      const chain=(await poll(third.id)).json;
      expect(chain.previous_response_id).toBe(followJob.id);
      expect(chain.metadata.input[1]).toMatchObject({id:'fc_retained',call_id:'call1',arguments:'{}'});
      expect(chain.metadata.input[2]).toMatchObject({type:'function_call_output',call_id:'call1'});
      expect((await launch('test',{previous_response_id:42})).status).toBe(400);
      for (const input of ['bad-output','bad-usage']) expect((await turn({input},worker)).status).toBe(502);
      const safe=await turn({input:'failure-body'},worker);
      expect(await safe.text()).not.toContain('private diagnostics');
      for (const input of ['changed-id','failed-detail']) {
        const events=await (await turn({input,stream:true},worker)).text();
        expect(events).toContain(input==='changed-id'?'event: error':'event: response.failed');
        expect(events).not.toContain('private diagnostics');
        expect(events).not.toContain('event: response.completed');
      }
      const clientPath='/api/clients/codex-cli';
      const provisionWorker=async()=> (await call(base,clientPath+'/provision',
        {jar,method:'POST',body:{budgetUsd:'unlimited',rotate:true}})).json.key;
      let credential=await provisionWorker();
      const descriptor=await call(base,'/v1/gateway/agent',{bearer:credential});
      expect(descriptor.json.client).toBe('codex-cli');
      expect(descriptor.json.responseModels).toContain('mock/beta');
      expect(descriptor.json.responseModels).not.toContain('mock/alpha');
      for (const rotate of [true,false]) {
        const active=await (await turn({input:'hold',background:true},credential)).json() as any;
        await expect.poll(()=>upstreamState.waiting).toBe(rotate?3:4);
        const replacement=rotate?await provisionWorker():undefined;
        if (!rotate) expect((await call(base,clientPath,{jar,method:'DELETE',body:{}})).json.revoked).toBe(1);
        await expect.poll(()=>upstreamState.disconnected).toBe(rotate?3:4);
        expect((await poll(active.id,'GET',credential)).status).toBe(401);
        if (replacement) {
          expect((await poll(active.id,'GET',replacement)).status).toBe(404);
          credential=replacement;
        }
      }
      const refusal={type:'refusal',refusal:'Unable to answer.'};
      const replay={type:'message',role:'assistant',status:'completed',content:[refusal]};
      expect((await send('responses',{input:[replay,{role:'user',content:'try another'}]})).status).toBe(200);
      for(const invalid of [{...replay,role:'user'},{...replay,content:[{type:'refusal'}]},
        {...replay,content:[{...refusal,file_url:'https://example.invalid'}]}])
        expect((await send('responses',{input:[invalid]})).status).toBe(400);
      const selection={type:'allowed_tools',mode:'required',tools:[{type:'function',name:'lookup'}]};
      expect((await send('responses',{input:'test',tool_choice:selection})).status).toBe(400);
      expect((await send('responses',{input:'test',tools:[{type:'function',name:'lookup'}],tool_choice:selection})).status).toBe(200);
      expect((await send('responses',{input:'test',max_output_tokens:-1})).status).toBe(400);
      expect((await turn({input:follow.input})).status).toBe(400);
      expect((await turn({input:'test',unsupported:true})).status).toBe(400);
      expect((await turn({input:'test',tool_choice:'required'})).status).toBe(400);
      for (const input of ['failed','cancelled','incomplete','unordered']) {
        const events = (await send('responses',{stream:true,input})).text;
        expect(events).toContain('event: response.created');
        expect(events).toContain(input==='unordered'?'event: error':'event: response.'+input);
        expect(events).not.toContain('response.completed');
        expect(events).not.toContain('total_tokens');
      }
      for (const invalid of [{temperature:-1},{top_p:2},{stream_options:false},
        {input:[{role:'user',content:[{type:'input_file',file_id:'other',file_data:'data:application/pdf;base64,YQ=='}]}]}])
        expect((await turn({input:'test',...invalid})).status).toBe(400);
      for(const input of ['provider-error','duplicate-start']) {
        const events=(await send('responses',{stream:true,input})).text;
        expect(events.match(/event: response.created/g)).toHaveLength(1);
        expect(events.match(/event: error/g)).toHaveLength(1);
        expect(events).toContain(input==='provider-error'?'rate_limit_exceeded':'upstream_error');
        expect(events).not.toContain('private upstream diagnostics');
        expect(events).not.toContain('response.completed');
      }
      const fragment = await send('responses',{stream:true,input:'fragment'});
      expect(fragment.text).toContain('"delta":"Èdè"');
      expect(fragment.text).not.toContain('response.completed');
      expect(fragment.text).toContain('event: error');
      expect(fragment.text).toContain('"sequence_number":1');
      const streamed = await send('responses',{stream:true,input:[{role:'user',content:'test'}]});
      expect(streamed.text).toContain('response.output_text.delta');
      expect(streamed.text).toContain('response.completed');
      for (const endpoint of endpoints.slice(4)) {
        const form = new FormData();
        form.set('model','mock/beta');
        form.set(endpoint.startsWith('audio') ? 'file' : 'image',new Blob(['fixture-bytes']),'fixture.bin');
        const upload = (token:string) => fetch(base+'/v1/'+endpoint,{method:'POST',headers:{authorization:'Bearer '+token},body:form});
        expect((await upload(limited.json.key)).status).toBe(402);
        expect((await upload(apiKey)).status).toBe(200);
        form.append('model','other');
        expect((await upload(apiKey)).status).toBe(400);
      }
      expect((await send('embeddings', { input: 'test' })).json.data[0].embedding).toEqual([1, 2]);
      expect((await send('images/generations', { prompt: 'test' })).json.data[0].b64_json).toBe('dGVzdA==');
      expect((await send('audio/speech', { input: 'test', voice: 'test' })).text).toBe('test-audio');
    } finally { await patch({ endpoints: [] }); }
  });

  it('stops treating a model as unpriced once its prices are set', async () => {
    const models = await call(base, `/api/providers/${providerId}/models`, { jar });
    const beta = models.json.models.find((model: { modelId: string }) => model.modelId === 'beta');
    const patched = await call(base, `/api/models/${beta.id}`, { method: 'PATCH', jar, body: { inputPrice: 2, outputPrice: 2 } });
    expect(patched.json.model.priced).toBe(true);

    const created = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'budgeted-after-price', budgetUsd: 5 } });
    const res = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: created.json.key,
      body: { model: 'mock/beta', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(res.status).toBe(200);

    const caps = await call(base, '/v1/gateway/capabilities', { bearer: created.json.key });
    const entry = caps.json.models.find((model: { id: string }) => model.id === 'mock/beta');
    expect(entry.priced).toBe(true);
  });

  it('protects admin mutations with a CSRF token', async () => {
    const res = await fetch(`${base}/api/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: jar.cookie },
      body: JSON.stringify({ name: 'no-csrf' }),
    });
    expect(res.status).toBe(403);
  });

  it('requires a gateway key for the capability descriptor', async () => {
    const res = await call(base, '/v1/gateway/capabilities');
    expect(res.status).toBe(401);
    expect(res.json.error.code).toBe('invalid_api_key');
  });

  it('reports only capabilities the gateway really implements', async () => {
    const res = await call(base, '/v1/gateway/capabilities', { bearer: apiKey });
    expect(res.status).toBe(200);
    expect(res.json.object).toBe('gateway.capabilities');
    expect(res.json.contractVersion).toBe('1');
    expect(res.json.capabilities.chatCompletion).toBe(true);
    expect(res.json.capabilities.streaming).toBe(true);
    // Not implemented, so they must not be advertised.
    expect(res.json.capabilities.embeddings).toBe(false);
    expect(res.json.capabilities.structuredOutput).toBe(false);
    expect(res.json.capabilities.mcpToolInvocation).toBe(false);
    expect(res.json.protocols.openai.chatCompletions.endsWith('/v1/chat/completions')).toBe(true);
    expect(res.json.protocols.anthropic.messages.endsWith('/v1/messages')).toBe(true);
    const ids = res.json.models.map((model: { id: string }) => model.id);
    expect(ids).toContain('mock/alpha');
    expect(res.json.key.name).toBe('test');
    expect(res.json.key.client).toBeNull();
    expect(res.json.limits.length).toBeGreaterThan(0);
  });

  it('attributes usage to a client label and reflects the remaining budget', async () => {
    const created = await call(base, '/api/keys', { method: 'POST', jar, body: { name: 'editor key', budgetUsd: 5, client: 'my-editor' } });
    expect(created.status).toBe(201);
    const clientKey = created.json.key as string;

    const caps = await call(base, '/v1/gateway/capabilities', { bearer: clientKey });
    expect(caps.json.key.client).toBe('my-editor');
    expect(caps.json.key.remainingUsd).toBe(5);

    const completion = await call(base, '/v1/chat/completions', {
      method: 'POST',
      bearer: clientKey,
      body: { model: 'mock/alpha', messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(completion.status).toBe(200);

    const list = await call(base, '/api/keys', { jar });
    const row = list.json.keys.find((key: { name: string }) => key.name === 'editor key');
    expect(row.client).toBe('my-editor');
    expect(row.requestCount).toBeGreaterThanOrEqual(1);
  });

  it('keeps the session cookie persistent only when asked to stay signed in', async () => {
    const staying = await call(base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'integration-passphrase', remember: true },
    });
    expect(staying.status).toBe(200);
    expect(staying.setCookie[0]).toContain('Max-Age=');

    const transient = await call(base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'integration-passphrase', remember: false },
    });
    expect(transient.status).toBe(200);
    expect(transient.setCookie[0]).not.toContain('Max-Age=');
  });
});
