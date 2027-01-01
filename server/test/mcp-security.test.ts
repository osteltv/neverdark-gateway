import {it, expect, vi, afterEach} from 'vitest';
import dns from 'node:dns/promises';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import {destination,postMcp} from '../src/mcpTransport.ts';
import {validator,toolResult} from '../src/mcp.ts';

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
