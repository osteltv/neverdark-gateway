import {it, expect, vi, afterEach} from 'vitest';
import dns from 'node:dns/promises';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import {destination,postMcp} from '../src/mcpTransport.ts';
import * as transport from '../src/mcpTransport.ts';
import {resourceOperation,mcpFailure,discoverMcpServer,invokeTool,validator,toolResult} from '../src/mcp.ts';

afterEach(() => { vi.restoreAllMocks(); });
it('rejects local, special, metadata and mapped addresses', async () => {
  for (const h of ['127.1','[::ffff:127.0.0.1]','[fc00::1]','169.254.169.254','168.63.129.16','10.0.0.1','192.168.1.1','localhost.'])
    await expect(destination('http://'+h)).rejects.toThrow();
});
it('pins the public answer, rejects redirects and revalidates mixed DNS', async () => {
  const dnsMock = vi.spyOn(dns,'lookup').mockResolvedValueOnce([{address:'8.8.8.8',family:4}] as never)
    .mockResolvedValueOnce([{address:'8.8.8.8',family:4},{address:'::1',family:6}] as never);
  const send = vi.spyOn(http,'request').mockImplementation(((_url: URL, opts:any, cb:any) => {
    opts.lookup('fixture.example',{},(_:unknown,address:string) => expect(address).toBe('8.8.8.8'));
    return Object.assign(new EventEmitter(),{end:()=>cb({statusCode:302,destroy:vi.fn(),headers:{location:'http://localhost'}})});
  }) as any);
  const run = () => postMcp('http://fixture.example',{},'{}',new AbortController().signal);
  await expect(run()).rejects.toThrow('refused');
  await expect(run()).rejects.toThrow('destination');
  expect(send).toHaveBeenCalledTimes(1);
  expect(dnsMock).toHaveBeenCalledTimes(2);
});
it('checks unicode length, numeric boundaries, enums and unsupported constraints', () => {
  const str = validator({type:'string',minLength:1,maxLength:1});
  expect(str.parse(String.fromCodePoint(128512))).toBeTruthy();
  for (const v of ['','ab']) expect(str.safeParse(v).success).toBe(false);
  const n = validator({type:'integer',minimum:1,maximum:3});
  for (const v of [1,3]) expect(n.parse(v)).toBe(v);
  for (const v of [0,4]) expect(n.safeParse(v).success).toBe(false);
  expect(validator({type:'string',enum:['ok']}).safeParse('no').success).toBe(false);
  expect(() => validator({type:'string',pattern:'x'})).toThrow();
});
it('retains inert resources and refuses partially understood results', () => {
  const text = {type:'text',text:'hello'}, link = {type:'resource_link',uri:'resource://fixture/x',name:'x'};
  expect(toolResult({content:[text,link]})).toMatchObject({text:'hello',resources:[link]});
  expect(() => toolResult({content:[text,{type:'unknown'}]})).toThrow();
});

it('preserves mixed media, resources, annotations and structured results in order',()=>{
  const content=[
    {type:'text',text:'hello',annotations:{priority:1}},
    {type:'image',mimeType:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='},
    {type:'audio',mimeType:'audio/wav',data:'UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQIAAACAgA=='},
    {type:'resource',resource:{uri:'urn:test:1',mimeType:'application/octet-stream',blob:'AQI='}},
    {type:'resource',resource:{uri:'urn:test:2',text:'<script>not executed</script>'}},
    {type:'resource_link',name:'doc',uri:'https://example.org/doc',size:12},
  ];
  const raw={content,structuredContent:{count:6},_meta:{trace:'ok'}};
  expect(toolResult(raw)).toMatchObject({...raw,isError:false,text:'hello'});
});
it('preserves structured execution errors separately from schema failures',()=>{
  const raw={isError:true,content:[{type:'text',text:'failed'}],structuredContent:{code:42}};
  expect(toolResult(raw,{type:'string'})).toMatchObject(raw);
  expect(()=>toolResult({...raw,isError:false},{type:'string'})).toThrow();
});
it('rejects malformed, sensitive or oversized output without affecting later calls',()=>{
  for (const block of [{type:'image',data:'@@',mimeType:'image/png'},{type:'audio',data:'AQI=',mimeType:'audio/wav'},
    {type:'resource_link',uri:'file:///private',name:'x'},{type:'resource',resource:{uri:'urn:x'}},
    {type:'text',text:'fixture-secret'},{type:'text',text:'x'.repeat(1048577)}])
    expect(()=>toolResult({content:[block]},undefined,['Bearer fixture-secret'])).toThrow();
  expect(toolResult({content:[{type:'text',text:'safe'}]}).text).toBe('safe');
});

it('pages discovery, rechecks definitions and closes pinned sessions even on a cursor loop',async()=>{
  let loop=false, changed=false, closed=0, calls=0;
  vi.spyOn(transport,'postMcp').mockImplementation(async (_,headers,body,_signal,method)=>{
    if(method==='DELETE') {
      expect(headers['mcp-session-id']).toBe('session-1');
      closed++;
      return new Response(null,{status:204});
    }
    const msg=JSON.parse(body);
    if(msg.method!=='initialize') expect(headers['mcp-session-id']).toBe('session-1');
    if(!msg.id) return new Response(null,{status:202});
    if(msg.method==='tools/call') calls++;
    const result=msg.method==='initialize'?{protocolVersion:'2025-06-18'}:
      msg.method==='tools/list'?{tools:[{name:msg.params.cursor?'second':'first',annotations:{destructiveHint:changed},inputSchema:{type:'object'}}],
        nextCursor:!msg.params.cursor||loop?'next':undefined}:{content:[{type:'text',text:'ok'}]};
    return new Response('event: message\r\ndata: {"jsonrpc":"2.0",\r\ndata: "id":'+msg.id+',"result":'+JSON.stringify(result)+'}\r\n\r\n',
      {headers:{'content-type':'text/event-stream','mcp-session-id':'session-1'}});
  });
  const url='https://fixture.example', signal=new AbortController().signal;
  const list=await discoverMcpServer(url,{},signal);
  expect(list.tools.map(t=>t.name)).toEqual(['first','second']);
  expect((await invokeTool(url,{},list.tools[1],{},signal)).text).toBe('ok');
  changed=true;
  await expect(invokeTool(url,{},list.tools[1],{},signal)).rejects.toThrow('Tool changed');
  changed=false;
  await expect(invokeTool(url,{},list.tools[1],{},signal,()=>false)).rejects.toThrow('Confirmation expired');
  expect(calls).toBe(1);
  loop=true;
  await expect(invokeTool(url,{},list.tools[1],{},signal)).rejects.toThrow('pagination');
  expect(calls).toBe(1);
  expect(closed).toBe(5);
});

it('handles byte-fragmented UTF-8, CR and CRLF, ignoring progress and rejecting unfinished frames',async()=>{
  let terminated=true;
  vi.spyOn(transport,'postMcp').mockImplementation(async (_url,_headers,body)=>{
    const msg=JSON.parse(body);
    if (!msg.id) return new Response(null,{status:202});
    const result=msg.method==='initialize'?{protocolVersion:'2025-06-18'}:
      {tools:[{name:'lookup',description:'Èdè Yorùbá',inputSchema:{type:'object'}}]};
    const bytes=Buffer.from(': ping\r\rdata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n'+
      'data: '+JSON.stringify({jsonrpc:'2.0',id:msg.id,result})+(terminated?'\r\r':'\r'));
    return new Response(new ReadableStream({start(controller){
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    }}),{headers:{'content-type':'Text/Event-Stream; charset=utf-8'}});
  });
  const read=()=>discoverMcpServer('https://fixture.example',{},new AbortController().signal);
  expect((await read()).tools[0].description).toBe('Èdè Yorùbá');
  terminated=false;
  await expect(read()).rejects.toThrow('invalid response');
});

it('enforces collection sizes, exclusive limits and constants on nested MCP inputs',()=>{
  const schema=validator({type:'object',minProperties:1,maxProperties:1,properties:{
    list:{type:'array',minItems:1,maxItems:2,items:{type:'integer',exclusiveMinimum:0,exclusiveMaximum:3}},
    mode:{type:'string',const:'read'},
  }});
  for (const args of [{list:[1,2]},{mode:'read'}]) expect(schema.parse(args)).toEqual(args);
  for (const args of [{},{list:[]},{list:[1,2,1]},{list:[0]},{list:[3]},{mode:'write'},{mode:'read',list:[1]}])
    expect(schema.safeParse(args).success).toBe(false);
  expect(()=>validator({type:'array',items:{type:'null'},minItems:-1})).toThrow();
  expect(()=>validator({type:'number',exclusiveMinimum:true})).toThrow();
});

it('does not send authentication headers over cleartext MCP connections',async()=>{
  const send=vi.spyOn(http,'request').mockImplementation(()=>{throw new Error('unexpected request');});
  for(const name of ['Authorization','X-Api-Key','authorization'])
    await expect(postMcp('http://8.8.8.8/mcp',{[name]:'fixture'},'{}',AbortSignal.timeout(1000))).rejects.toThrow('Credentials require HTTPS');
  expect(send).not.toHaveBeenCalled();
});

it('validates local definitions, nullable fields and bounded alternatives without network access',()=>{
  const schema=validator({type:'object',$defs:{limit:{type:'integer',minimum:1}},required:['page','mode'],
    properties:{page:{$ref:'#/$defs/limit'},mode:{anyOf:[{type:'null'},{type:'string',enum:['list']}]},
      note:{type:['null','string'],minLength:1}}});
  expect(schema.parse({page:2,mode:null,note:null})).toEqual({page:2,mode:null,note:null});
  for(const invalid of [{page:0,mode:null},{page:1},{page:1,mode:false},{page:1,mode:'list',note:''}])
    expect(schema.safeParse(invalid).success).toBe(false);
  const exclusive=validator({oneOf:[{type:'integer'},{type:'number'}]});
  expect(exclusive.safeParse(1).success).toBe(false);
  expect(exclusive.parse(1.5)).toBe(1.5);
  const range=validator({allOf:[{type:'number',minimum:1},{type:'number',maximum:2}]});
  expect(range.safeParse(3).success).toBe(false);
  expect(range.parse(2)).toBe(2);
  for(const invalid of [{$ref:'https://example.org/schema'},{$defs:{a:{$ref:'#/$defs/a'}},$ref:'#/$defs/a'},
    {anyOf:[{type:'string'}],minLength:4},{oneOf:[]},{anyOf:Array(17).fill({type:'null'})}])
    expect(()=>validator(invalid)).toThrow();
});

it('checks unique MCP array items by JSON value including nested object keys',()=>{
  const spec={type:'array',uniqueItems:true,items:{type:'object',properties:{
    a:{type:'integer'},b:{type:'array',items:{type:'integer'}}}}};
  const check=validator(spec);
  const first={a:1,b:[2,3]};
  expect(check.safeParse([first,{b:[2,3],a:1}]).success).toBe(false);
  expect(check.safeParse([first,{b:[3,2],a:1}]).success).toBe(true);
  expect(validator({...spec,uniqueItems:false}).safeParse([first,first]).success).toBe(true);
  expect(()=>validator({...spec,uniqueItems:'true'})).toThrow();
});

it('checks decimal and exponent multipleOf constraints without tolerance gaps',()=>{
  const tenths=validator({type:'number',multipleOf:0.1});
  for (const value of [0,-0.3,0.3,8]) expect(tenths.safeParse(value).success).toBe(true);
  for (const value of [0.11,0.30000000000000004]) expect(tenths.safeParse(value).success).toBe(false);
  expect(validator({type:'number',multipleOf:2e-8}).safeParse(6e-8).success).toBe(true);
  expect(validator({type:'integer',multipleOf:2}).safeParse(3).success).toBe(false);
  for (const multipleOf of [0,-1,'2',Infinity]) expect(()=>validator({type:'number',multipleOf})).toThrow();
});

it('cancels only the active negotiated MCP request and closes without replay',async()=>{
  const controller=new AbortController();
  const events:string[]=[];
  const notices:any[]=[];
  vi.spyOn(transport,'postMcp').mockImplementation(async (_,headers,body,signal,method)=>{
    if(method==='DELETE'){events.push('close');return new Response(null,{status:204});}
    const msg=JSON.parse(body);
    events.push(msg.method);
    if(msg.method==='notifications/cancelled') notices.push([msg,headers['mcp-session-id'],signal.aborted]);
    if(!msg.id) return new Response(null,{status:202});
    if(msg.method==='tools/call'){
      controller.abort();
      signal.throwIfAborted();
    }
    const result=msg.method==='initialize'?{protocolVersion:'2025-06-18'}:
      {tools:[{name:'read',inputSchema:{type:'object'}}]};
    return Response.json({jsonrpc:'2.0',id:msg.id,result},{headers:{'mcp-session-id':'fixture-session'}});
  });
  const url='https://fixture.example';
  const list=await discoverMcpServer(url,{},controller.signal);
  events.length=0;
  await expect(invokeTool(url,{},list.tools[0],{},controller.signal)).rejects.toMatchObject({name:'AbortError'});
  expect(events).toEqual(['initialize','notifications/initialized','tools/list','tools/call','notifications/cancelled','close']);
  expect(notices).toEqual([[{jsonrpc:'2.0',method:'notifications/cancelled',params:{requestId:3}},'fixture-session',false]]);
});

it('validates decoded MCP resources without replacing their wire data',()=>{
  const wrap=(mimeType:string,data:string)=>({content:[{type:'resource',resource:{
    uri:'urn:fixture',mimeType,blob:Buffer.from(data).toString('base64')}}]});
  expect(()=>toolResult({content:[{type:'resource',resource:{uri:'urn:x',mimeType:'application/json',text:'{"api_key":"private"}'}}]})).toThrow();
  const ok=wrap('application/json','{"name":"Èdè Yorùbá"}');
  expect(toolResult(ok)).toMatchObject(ok);
  expect(()=>toolResult(wrap('application/json','{"password":"private"}'))).toThrow();
  expect(()=>toolResult(wrap('application/json','{'))).toThrow();
  expect(()=>toolResult(wrap('application/octet-stream','fixture-secret'),undefined,['Bearer fixture-secret'])).toThrow();
  expect(()=>toolResult(wrap('text/plain','/home/example/private'))).toThrow();
  expect(()=>toolResult({content:[{type:'resource',resource:{uri:'urn:x',mimeType:'image/png',text:'x'}}]})).toThrow();
});

it('distinguishes protocol, transport, timeout and malformed replies without forwarding diagnostics',async()=>{
  const rpc=vi.spyOn(transport,'postMcp');
  const signal=new AbortController().signal;
  const failure=async()=>discoverMcpServer('https://fixture.example',{},signal).catch(e=>mcpFailure(e,signal));
  rpc.mockResolvedValueOnce(Response.json({jsonrpc:'2.0',id:1,error:{code:-32602,message:'/home/private'}}));
  const protocol=await failure();
  expect(protocol).toMatchObject({error:{code:'mcp_protocol',rpcCode:-32602}});
  expect(JSON.stringify(protocol)).not.toContain('private');
  rpc.mockRejectedValueOnce(new Error('private'));
  expect(await failure()).toMatchObject({error:{code:'mcp_transport'}});
  rpc.mockResolvedValueOnce(Response.json({jsonrpc:'2.0',id:2,result:{}}));
  expect(await failure()).toMatchObject({error:{code:'mcp_invalid_response'}});
  expect(mcpFailure(null,AbortSignal.abort(new DOMException('','TimeoutError'))).status).toBe(504);
  expect(mcpFailure(null,AbortSignal.abort()).status).toBe(499);
});

it('isolates concurrent resource sessions, validates pages, preserves read metadata and closes on failure',async()=>{
  let next=0, duplicate=false,expired=false;
  const active=new Map<string,number>();
  const closes:string[]=[];
  vi.spyOn(transport,'postMcp').mockImplementation(async (_,headers,body,_signal,method)=>{
    const sid=headers['mcp-session-id']??'session-'+(++next);
    if(method==='DELETE'){closes.push(sid);active.delete(sid);return new Response(null,{status:204});}
    const msg=JSON.parse(body);
    if(!msg.id) return new Response(null,{status:202});
    expect(msg.id).toBe((active.get(sid)??0)+1);
    active.set(sid,msg.id);
    const last=msg.params.cursor!==undefined;
    if (last) expect(msg.params.cursor).toBe(sid+'-next');
    if(expired && last) return new Response(null,{status:404});
    const suffix=last&&!duplicate?'b':'a';
    const result=msg.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{resources:{}}}:
      msg.method==='resources/read'?{contents:[{uri:msg.params.uri,text:'hello',mimeType:'text/plain',annotations:{priority:0}}],_meta:{optional:null}}:
      msg.method==='resources/templates/list'?{resourceTemplates:[{name:suffix,uriTemplate:'urn:'+suffix+':{id}'}],nextCursor:last?null:sid+'-next'}:
      {resources:[{name:suffix,uri:'urn:'+suffix}],_meta:{part:suffix},nextCursor:last?null:sid+'-next'};
    return Response.json({jsonrpc:'2.0',id:msg.id,result},{headers:{'mcp-session-id':sid}});
  });
  const run=(op:'list'|'templates'|'read',uri?:string)=>resourceOperation('https://example.org',{},new AbortController().signal,op,uri,()=>true);
  const [list,templates,read]=await Promise.all([run('list'),run('templates'),run('read','urn:b')]);
  expect(list).toMatchObject({pageMetadata:[{part:'a'},{part:'b'}]});
  expect('resources' in list && list.resources).toHaveLength(2);
  expect('resourceTemplates' in templates && templates.resourceTemplates).toHaveLength(2);
  expect(read).toMatchObject({contents:[{uri:'urn:b',text:'hello',annotations:{priority:0}}],_meta:{optional:null}});
  await expect(run('read','urn:c')).rejects.toThrow(/listed/);
  const expand=(value:string)=>resourceOperation('https://example.org',{},new AbortController().signal,
    'read','urn:b:42',()=>true,{uriTemplate:'urn:b:{id}',variables:{id:value}});
  expect(await expand('42')).toMatchObject({contents:[{uri:'urn:b:42'}]});
  await expect(expand('43')).rejects.toThrow(/template/);
  duplicate=true;
  await expect(run('templates')).rejects.toThrow(/Ambiguous/);
  duplicate=false;
  expired=true;
  await expect(run('list')).rejects.toMatchObject({code:'mcp_session_expired'});
  expect(active.size).toBe(0);
  expect(new Set(closes).size).toBe(8);
});

it('preserves session expiry at the HTTP boundary without exposing a remote body',async()=>{
  const destroy=vi.fn();
  vi.spyOn(http,'request').mockImplementation(((_url:URL,_opts:any,cb:any)=>
    Object.assign(new EventEmitter(),{end:()=>cb({statusCode:404,destroy})})) as any);
  const signal=new AbortController().signal;
  const response=await postMcp('http://8.8.8.8',{'mcp-session-id':'fixture'},'{}',signal);
  expect(response.status).toBe(404);
  expect(response.body).toBeNull();
  expect(destroy).toHaveBeenCalledOnce();
  await expect(postMcp('http://8.8.8.8',{},'{}',signal)).rejects.toThrow('refused');
});

it('retains empty and nullable structured fields and rejects ambiguous binary blocks',()=>{
  const empty={content:[],structuredContent:{optional:null},_meta:{detail:null}};
  expect(toolResult(empty)).toMatchObject(empty);
  expect(()=>toolResult({content:[{type:'resource',resource:{uri:'urn:x',text:'x',blob:'AQI='}}]})).toThrow();
});
