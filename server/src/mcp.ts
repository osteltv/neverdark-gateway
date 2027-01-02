import { createHash } from 'node:crypto';
import { postMcp } from './mcpTransport.ts';
/**
 * Minimal, real MCP client for remote servers that speak the Streamable HTTP
 * transport (JSON-RPC 2.0 over POST, answering with JSON or an SSE stream).
 *
 * Discovery and explicitly confirmed administrator calls. Never retry side effects.
 */

import { z } from 'zod';
import { config } from './env.ts';

const PROTOCOL_VERSION = '2025-06-18';
// Reported to remote MCP servers during `initialize`; it must be this build's version.
const CLIENT_INFO = { name: 'neverdark-gateway', version: config.version };

export interface McpTool {
  name: string;
  description: string;
  inputSchema: unknown;
  outputSchema?: unknown;
  executable: boolean;
  definitionHash?: string;
}

export interface McpDiscoveryResult {
  serverInfo: { name: string; version: string } | null;
  protocolVersion: string | null;
  tools: McpTool[];
  pageMetadata?: (Record<string,unknown>|null)[];
}

interface RpcResponse {
  json: any;
  sessionId: string | null;
}

// Consume each decoded character once, including CRLF split across network chunks.
// Only a blank line dispatches an event. A socket close cannot complete a frame.
function sseReader(id:unknown) {
  let line='';
  let cr=false;
  let data:string[]=[];
  return (chunk:string) => {
    for (const char of chunk) {
      const skip=cr && char==='\n';
      cr=char==='\r';
      if (skip) continue;
      if (!cr && char!=='\n') { line+=char; continue; }
      if (!line && data.length) {
        const text=data.join('\n');
        data=[];
        if (!text.trim()) continue;
        const message=JSON.parse(text);
        if (message?.id===id && !Object.hasOwn(message,'method')) return message;
      }
      if (line==='data' || line.startsWith('data:')) data.push(line.slice(5).replace(/^ /,''));
      line='';
    }
    return null;
  };
}

class McpFailure extends Error {
  constructor(readonly code:string, message:string, readonly status=502,readonly rpcCode?:number) { super(message); }
}
export function mcpFailure(error:unknown, signal:AbortSignal) {
  const issue=signal.aborted ? (signal.reason?.name==='TimeoutError' ?
    new McpFailure('mcp_timeout','MCP request timed out.',504) :
    new McpFailure('mcp_cancelled','MCP request cancelled.',499)) :
    error instanceof McpFailure ? error : new McpFailure('mcp_invalid_response','Invalid or unsupported MCP response.');
  return {status:issue.status,error:{code:issue.code,message:issue.message,rpcCode:issue.rpcCode}};
}

async function rpc(
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  sessionId: string | null,
  signal: AbortSignal,
): Promise<RpcResponse> {
  const requestHeaders: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...headers,
  };
  if (sessionId) requestHeaders['mcp-session-id'] = sessionId;

  if (payload.method !== 'initialize') requestHeaders['mcp-protocol-version'] = headers['mcp-protocol-version'] ?? PROTOCOL_VERSION;
  signal.throwIfAborted();
  const transport=()=>new McpFailure('mcp_transport','MCP transport failed.');
  const res = await postMcp(url, requestHeaders, JSON.stringify(payload), signal).catch(()=>{signal.throwIfAborted(); throw transport();});
  const returnedSession = res.headers.get('mcp-session-id') ?? sessionId;
  if (returnedSession !== null && ((payload.method!=='initialize' && sessionId===null) ||!/^[!-~]{1,256}$/.test(returnedSession) ||
      sessionId !== null && returnedSession !== sessionId)) {
    await res.body?.cancel();
    throw new Error('Invalid MCP session');
  }
  if (!res.ok || payload.id == null) {
    await res.body?.cancel();
    if (!res.ok) throw res.status===404 && sessionId ?
      new McpFailure('mcp_session_expired','MCP session expired. Refresh discovery.',409) : transport();
    return { json: null, sessionId: returnedSession };
  }
  if (!res.body) throw new Error('Empty MCP response');
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  const stream = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='text/event-stream' ? sseReader(payload.id) : null;
  let body = '';
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read().catch(()=>{signal.throwIfAborted(); throw transport();});
      signal.throwIfAborted();
      bytes += value?.byteLength ?? 0;
      if (bytes > 1024 * 1024) throw new Error('MCP response exceeds 1 MiB');
      const chunk=decoder.decode(value, { stream: !done });
      if (!stream) body+=chunk;
      if (stream || done) {
        const json: any = stream ? stream(chunk) : JSON.parse(body);
        if (json?.id===payload.id && json.jsonrpc==='2.0' && !Object.hasOwn(json,'method') &&
            !Object.hasOwn(json,'result') && Number.isSafeInteger(json.error?.code) && typeof json.error.message==='string')
          throw new McpFailure('mcp_protocol','MCP server rejected the request.',502,json.error.code);
        if (json && json.id === payload.id && json.jsonrpc === '2.0' && !Object.hasOwn(json,'method') && !Object.hasOwn(json,'error') && json.result && typeof json.result==='object' && !Array.isArray(json.result)) {
          const encoded = JSON.stringify(json);
          if (Object.entries(headers).some(([k, v]) => k !== 'mcp-protocol-version' && v &&
              encoded.includes(v.replace(/^Bearer /i, '')))) throw new Error('MCP echoed credentials');
          return { json, sessionId: returnedSession };
        }
        if (json || done) throw new Error('MCP request failed or returned an invalid response');
      }
    }
  } finally {
    await reader.cancel();
  }
}

async function openSession(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  resources=false,
) {
  const init = await rpc(
    url,
    headers,
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO } },
    null,
    signal,
  );


  headers = { ...headers, 'mcp-protocol-version': init.json.result.protocolVersion };
  const close = async () => {
    if (!init.sessionId) return;
    try {
      const response = await postMcp(url,{...headers,'mcp-session-id':init.sessionId},'',AbortSignal.timeout(1500),'DELETE');
      await response.body?.cancel();
    } catch { /* Optional session termination. Never retry the tool. */ }
  };
  try {
    if (!['2024-11-05', '2025-03-26', PROTOCOL_VERSION, '2025-11-25'].includes(init.json?.result?.protocolVersion)) throw new Error('Unsupported MCP protocol version');
    await rpc(url, headers, { jsonrpc: '2.0', method: 'notifications/initialized' }, init.sessionId, signal);
    let id=2;
    async function request(method:string,params:object) {
      signal.throwIfAborted();
      const requestId=id++;
      try {
        const response=await rpc(url,headers,{jsonrpc:'2.0',id:requestId,method,params},init.sessionId,signal);
        return response.json.result;
      } catch(error) {
        if (signal.aborted && init.sessionId) {
          try {
            await rpc(url,headers,{jsonrpc:'2.0',method:'notifications/cancelled',params:{requestId}},
              init.sessionId,AbortSignal.timeout(1000));
          } catch { /* Cancellation is best effort. Do not replay. */ }
        }
        throw error;
      }
    }
    const pageMetadata:(Record<string,unknown>|null)[]=[];
    async function list(method:string,field:string,key:string) {
      const all:any[]=[];
      const seen=new Set<string>();
      const identities=new Set<string>();
      let cursor:string|undefined;
      let bytes=0;
      do {
        const result=await request(method,cursor ? {cursor} : {});
        bytes+=Buffer.byteLength(JSON.stringify(result));
        const meta=metadata.optional().parse(result._meta);
        inspectResult(meta,[...Object.values(headers).filter(v=>v!==init.json.result.protocolVersion),init.sessionId??'']);
        pageMetadata.push(meta??null);
        const rows=result[field];
        if (!Array.isArray(rows) || bytes>1024*1024 || all.length+rows.length>1024)
          throw new Error('Invalid or oversized MCP list');
        for (const row of rows) {
          const identity=row?.[key];
          if (typeof identity!=='string'||!identity.trim()||identities.has(identity))
            throw new Error('Ambiguous MCP catalogue');
          identities.add(identity);
          all.push(row);
        }
        cursor=result.nextCursor;
        if (cursor == null) return all;
        if (typeof cursor!=='string' || !cursor.trim() || cursor.length>4096 || seen.has(cursor) || seen.size>=31)
          throw new Error('Invalid MCP pagination');
        seen.add(cursor);
      } while (true);
    }
    const caps=init.json.result.capabilities;
    if (resources && (!caps?.resources || typeof caps.resources!=='object' || Array.isArray(caps.resources)))
      throw new McpFailure('mcp_unsupported','Server did not advertise resources.',422);
    const all=resources || (caps && !caps.tools) ? [] : await list('tools/list','tools','name');
    const tools: McpTool[] = all.map((tool: any) => ({
        name: String(tool?.name ?? ''),
        description: String(tool?.description ?? ''),
        inputSchema: tool?.inputSchema ?? null,
        outputSchema: tool?.outputSchema,
        executable: supported(tool),
        // Include annotations and extensions in the reviewed definition without
        // forwarding arbitrary icons or vendor metadata to the dashboard.
        definitionHash: createHash('sha256').update(JSON.stringify(tool)).digest('hex'),
    }));
    return {close, list, request, pageMetadata, sessionId:init.sessionId,serverInfo:init.json.result.serverInfo ?? null,
      protocolVersion:init.json.result.protocolVersion,tools};
  } catch (error) {
    await close();
    throw error;
  }
}

export async function discoverMcpServer(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<McpDiscoveryResult> {
  const { serverInfo, protocolVersion, tools, close, pageMetadata } = await openSession(url, headers, signal);
  await close();
  return { serverInfo, protocolVersion, tools, pageMetadata };
}

// Compile a bounded subset without executing code, fetching references or interpreting server regexes.
export function validator(schema:unknown):z.ZodTypeAny {
  return compileSchema(schema,0,{root:schema,nodes:0});
}

interface SchemaBudget { root:any; nodes:number }
function compileSchema(schema:any,depth:number,budget:SchemaBudget):z.ZodTypeAny {
  if (!schema || typeof schema!=='object' || Array.isArray(schema) || depth>10 || ++budget.nodes>512)
    throw new Error('Invalid or oversized schema');
  const allowed = ['description','title','default','$schema'];
  if (!depth) {
    for (const key of ['$defs','definitions']) {
      if (key in schema && (!schema[key] || typeof schema[key]!=='object' || Array.isArray(schema[key])))
        throw new Error('Invalid definitions');
      allowed.push(key);
    }
  }
  const only=(key:string)=>{
    if (Object.keys(schema).some(k=>k!==key && !allowed.includes(k))) throw new Error('Unsupported constraint');
  };
  const child=(entry:any)=>compileSchema(entry,depth+1,budget);
  if ('$ref' in schema) {
    only('$ref');
    const ref=typeof schema.$ref==='string' && /^#\/(\$defs|definitions)\/([a-zA-Z0-9_.-]+)$/.exec(schema.$ref);
    if (!ref || !Object.hasOwn(budget.root[ref[1]] ?? {},ref[2])) throw new Error('Unsupported schema reference');
    return child(budget.root[ref[1]][ref[2]]);
  }
  for (const key of ['anyOf','oneOf','allOf']) {
    if (!(key in schema)) continue;
    only(key);
    const branches=schema[key];
    if (!Array.isArray(branches) || !branches.length || branches.length>16) throw new Error('Invalid alternatives');
    const validators=branches.map(child);
    return z.unknown().refine(value=>{
      const matches=(v:z.ZodTypeAny)=>v.safeParse(value).success;
      if (key==='anyOf') return validators.some(matches);
      if (key==='allOf') return validators.every(matches);
      return validators.filter(matches).length===1;
    });
  }
  if (Array.isArray(schema.type)) {
    const types=schema.type;
    if (types.length!==2 || !types.includes('null') || new Set(types).size!==2 ||
        !types.every((t:unknown)=>typeof t==='string') || 'enum' in schema || 'const' in schema)
      throw new Error('Unsupported union');
    const { $defs, definitions, ...base }=schema;
    return child({...base,type:types.find((t:string)=>t!=='null')}).nullable();
  }
  allowed.push('type');
  let result: z.ZodTypeAny;
  switch (schema.type) {
    case 'string': result = z.string(); break;
    case 'integer': result = z.number().finite().int(); break;
    case 'number': result = z.number().finite(); break;
    case 'null': result = z.null(); break;
    case 'boolean': result = z.boolean(); break;
    case 'array':
      allowed.push('items');
      result = z.array(child(schema.items));
      break;
    case 'object': {
      allowed.push('properties', 'required', 'additionalProperties');
      const required = schema.required ?? [];
      const properties = schema.properties ?? {};
      if (typeof properties !== 'object' || Array.isArray(properties) ||
          !Array.isArray(required) || required.some(k => typeof k !== 'string' || !Object.hasOwn(properties, k)) ||
          (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean')) throw new Error('Invalid object schema');
      const shape: Record<string, z.ZodTypeAny> = Object.create(null);
      for (const [key, entry] of Object.entries(properties)) {
        if (key in Object.prototype || key === 'prototype') throw new Error('Invalid field');
        const item = child(entry);
        shape[key] = required.includes(key) ? item : item.optional();
      }
      result = z.object(shape).strict();
      break;
    }
    default: throw new Error('Unsupported schema');
  }
  const numeric = ['number','integer'].includes(schema.type);
  if (numeric) {
    allowed.push('exclusiveMinimum','exclusiveMaximum','multipleOf');
    if ('multipleOf' in schema) {
      if (!Number.isFinite(schema.multipleOf) || schema.multipleOf<=0) throw new Error('Invalid multipleOf');
      // Scale the decimal representations to integers so 0.3 is a multiple of 0.1.
      function decimal(n:number) {
        const [digits,exponent]=n.toExponential().split('e');
        const fraction=digits.split('.')[1]?.length ?? 0;
        return {coefficient:BigInt(digits.replace('.','')),power:Number(exponent)-fraction};
      }
      const step=decimal(schema.multipleOf);
      result=result.refine(value=>{
        if (!Number.isFinite(value)) return false;
        const x=decimal(value);
        const delta=x.power-step.power;
        return (x.coefficient*10n**BigInt(Math.max(delta,0))) %
          (step.coefficient*10n**BigInt(Math.max(-delta,0)))===0n;
      });
    }
    for (const key of ['exclusiveMinimum','exclusiveMaximum'])
      if (key in schema && !Number.isFinite(schema[key])) throw new Error('Invalid exclusive bound');
    const min=schema.exclusiveMinimum ?? -Infinity, max=schema.exclusiveMaximum ?? Infinity;
    if (min>=max) throw new Error('Invalid exclusive bounds');
    result=result.refine(value=>value>min && value<max);
  }
  if (schema.type==='array' && 'uniqueItems' in schema) {
    allowed.push('uniqueItems');
    if (typeof schema.uniqueItems!=='boolean') throw new Error('Invalid uniqueItems');
    if (schema.uniqueItems) result=result.refine((items:unknown[])=>{
      // Object member order has no significance in JSON Schema. Array order does.
      const seen=new Set<string>();
      for (const item of items) {
        const key=JSON.stringify(item,(_,value)=>value && typeof value==='object' && !Array.isArray(value)
          ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])) : value);
        if (seen.has(key)) return false;
        seen.add(key);
      }
      return true;
    });
  }
  if (schema.type==='array' || schema.type==='object') {
    const [low,high]=schema.type==='array'?['minItems','maxItems']:['minProperties','maxProperties'];
    allowed.push(low,high);
    for (const key of [low,high])
      if (key in schema && (!Number.isSafeInteger(schema[key]) || schema[key]<0)) throw new Error('Invalid size');
    const min=schema[low] ?? 0, max=schema[high] ?? Infinity;
    if (min>max) throw new Error('Invalid size range');
    result=result.refine(value=>{
      const count=Array.isArray(value)?value.length:Object.keys(value).length;
      return count>=min && count<=max;
    });
  }
  if (numeric || schema.type === 'string') {
    const [low,high] = numeric ? ['minimum','maximum'] : ['minLength','maxLength'];
    allowed.push(low,high);
    for (const k of [low,high]) if (k in schema && (!Number.isFinite(schema[k]) ||
      (!numeric && (!Number.isSafeInteger(schema[k]) || schema[k] < 0)))) throw new Error('Invalid bounds');
    const min = schema[low] ?? -Infinity, max = schema[high] ?? Infinity;
    if (min > max) throw new Error('Invalid bounds');
    result = result.refine(value => {
      const n = numeric ? value : Array.from(value).length;
      return n >= min && n <= max;
    });
  }
  if ('const' in schema) {
    allowed.push('const');
    if (['object','array'].includes(schema.type) || !result.safeParse(schema.const).success)
      throw new Error('Invalid constant');
    result=result.refine(value=>value===schema.const);
  }
  if ('enum' in schema) {
    allowed.push('enum');
    if (!Array.isArray(schema.enum) || !schema.enum.length || schema.enum.some((v: unknown) => !result.safeParse(v).success))
      throw new Error('Unsupported enum');
    if (['object','array'].includes(schema.type)) throw new Error('Unsupported enum');
    result = result.refine(value => schema.enum.includes(value));
  }
  if (Object.keys(schema).some(key => !allowed.includes(key))) throw new Error('Unsupported constraint');
  return result;
}

function supported(tool: any): boolean {
  try {
    if (tool?.inputSchema?.type !== 'object' || !tool.name) return false;
    validator(tool.inputSchema);
    if (tool.outputSchema !== undefined) validator(tool.outputSchema);
    return true;
  } catch { return false; }
}

export async function invokeTool(url: string, headers: Record<string, string>, tool: McpTool, args: unknown, signal: AbortSignal, stillApproved:()=>boolean = ()=>true) {
  const parsed=validator(tool.inputSchema).safeParse(args);
  if (!parsed.success) throw new McpFailure('mcp_invalid_arguments','Invalid tool arguments.',400);
  const input=parsed.data;
  const session = await openSession(url, headers, signal);
  try {
    const matches = session.tools.filter(item => item.name === tool.name);
    if (matches.length !== 1 || !matches[0].executable || JSON.stringify(matches[0]) !== JSON.stringify(tool))
      throw new McpFailure('mcp_changed','Tool changed. Refresh discovery.',409);
    if (signal.aborted || !stillApproved()) throw new McpFailure('mcp_confirmation','Confirmation expired.',409);
    const result=await session.request('tools/call',{name:tool.name,arguments:input});
    signal.throwIfAborted();
    if (!stillApproved()) throw new McpFailure('mcp_confirmation','Confirmation expired.',409);
    return toolResult(result, tool.outputSchema, [...Object.values(headers),session.sessionId ?? '']);
  } finally { await session.close(); }
}

const metadata = z.record(z.string(),z.unknown());
const mime = z.string().regex(/^[\w.+-]+\/[\w.+-]+$/);
const uri = z.string().max(4096).refine(value => {
  if (!URL.canParse(value)) return false;
  const u = new URL(value);
  return ['https:','http:','urn:','resource:','mcp:'].includes(u.protocol) && !u.username && !u.password && !u.search;
});
const common = { annotations:metadata.optional(), _meta:metadata.optional() };
const binary = z.string().min(4).max(1024*1024).refine(data=>Buffer.from(data,'base64').toString('base64')===data);
const resource = z.object({annotations:metadata.optional(),uri,mimeType:mime.optional(),_meta:metadata.optional(),
  text:z.string().optional(),blob:binary.optional()}).strict().refine(r=>(r.text===undefined)!==(r.blob===undefined));
const resultShape = z.object({
  content:z.array(z.discriminatedUnion('type',[
    z.object({...common,type:z.literal('text'),text:z.string()}).strict(),
    z.object({...common,type:z.literal('image'),mimeType:z.enum(['image/png','image/jpeg','image/webp','image/gif']),data:binary}).strict(),
    z.object({...common,type:z.literal('audio'),mimeType:z.enum(['audio/wav','audio/mpeg','audio/ogg','audio/flac']),data:binary}).strict(),
    z.object({...common,type:z.literal('resource'),resource}).strict(),
    z.object({...common,type:z.literal('resource_link'),uri,name:z.string().min(1),title:z.string().optional(),
      description:z.string().optional(),mimeType:mime.optional(),size:z.number().int().nonnegative().optional()}).strict(),
  ])).max(256),
  isError:z.boolean().default(false), structuredContent:metadata.optional(), _meta:metadata.optional(),
}).strict();

function checkMedia(data:string,type:string) {
  const b=Buffer.from(data,'base64');
  const start=b.subarray(0,12).toString('latin1');
  const matches:Record<string,boolean>={
    'image/png':start.startsWith('\x89PNG\r\n\x1a\n') && b.length>=45 && b.subarray(-8,-4).toString()==='IEND',
    'image/jpeg':start.startsWith('\xff\xd8\xff') && b.length>12 && b.readUInt16BE(b.length-2)===0xffd9,
    'image/gif':/^GIF8[79]a/.test(start) && b.length>13 && b.at(-1)===59,
    'image/webp':start.startsWith('RIFF') && start.endsWith('WEBP') && b.length>20,
    'audio/wav':start.startsWith('RIFF') && start.endsWith('WAVE') && b.length>44,
    'audio/mpeg':b.length>12 && (start.startsWith('ID3') || b[0]===255 && (b[1]&224)===224),
    'audio/ogg':start.startsWith('OggS') && b.length>27,
    'audio/flac':start.startsWith('fLaC') && b.length>42,
  };
  if (!matches[type]) throw new Error('Unsupported or mismatched media');
}

// Preserve ordered blocks as data only. Never dereference links or render active markup.
export function toolResult(raw: unknown, outputSchema?: unknown, secrets:string[] = []) {
  if (Buffer.byteLength(JSON.stringify(raw))>1024*1024) throw new Error('Oversized result');
  const result=resultShape.parse(raw);
  const inspect=(value:unknown)=>inspectResult(value,secrets);
  inspect(raw);
  for (const block of result.content) {
    if (block.type==='image'||block.type==='audio') {
      checkMedia(block.data,block.mimeType);
      inspect(Buffer.from(block.data,'base64').toString('utf8'));
    }
    if (block.type==='resource') {
      const {blob,mimeType=''}=block.resource;
      const textual=mimeType.startsWith('text/') || mimeType==='application/json' || mimeType.endsWith('+json');
      if (!blob) {
        if (/^(image|audio)\//.test(mimeType)) throw new Error('Expected binary media');
        if (mimeType==='application/json' || mimeType.endsWith('+json')) inspect(JSON.parse(block.resource.text!));
        continue;
      }
      const bytes=Buffer.from(blob,'base64');
      if (!textual && mimeType!=='application/octet-stream') checkMedia(blob,mimeType);
      // Only inspect decoded data. Preserve the original wire representation.
      const decoded=new TextDecoder('utf-8',{fatal:textual}).decode(bytes);
      inspect(decoded);
      if (mimeType==='application/json' || mimeType.endsWith('+json')) inspect(JSON.parse(decoded));
    }
  }
  if (outputSchema && !result.isError) validator(outputSchema).parse(result.structuredContent);
  return {...result, structured:result.structuredContent,
    resources:result.content.filter(part=>part.type==='resource'||part.type==='resource_link'),
    text:result.content.filter(part=>part.type==='text').map(part=>part.text).join('\n')};
}

function inspectResult(raw:unknown,secrets:string[]) {
  const sensitive=secrets.map(v=>v.replace(/^Bearer\s+/i,'')).filter(Boolean);
  function inspect(value:unknown,depth=0) {
    if (depth>32) throw new Error('Deep result');
    if (typeof value==='string' && (sensitive.some(secret=>value.includes(secret)) ||
        /file:\/|[a-z]:\\|\\\\[^\\]+\\|\/(?:home|root|users|etc|var|tmp|proc)\/|(?:Bearer\s+|sk-|ndg_)[\w.-]{8,}|-----BEGIN .*PRIVATE KEY/i.test(value)))
      throw new Error('Sensitive result');
    if (value && typeof value==='object') for (const [k,v] of Object.entries(value)) {
      if (/^(authorization|password|api[_-]?key|access_token|cookie|__proto__|constructor|prototype)$/i.test(k))
        throw new Error('Sensitive field');
      inspect(k,depth+1);
      inspect(v,depth+1);
    }
  }
  inspect(raw);
}

const descriptionFields={name:z.string().min(1),title:z.string().optional(),description:z.string().optional(),
  mimeType:mime.optional(),...common};
const listing=z.object({...descriptionFields,uri,size:z.number().int().nonnegative().optional()}).strict();
const template=z.object({...descriptionFields,uriTemplate:z.string().min(1).max(4096)}).strict();

export async function resourceOperation(url:string,headers:Record<string,string>,signal:AbortSignal,
    operation:'list'|'templates'|'read',target:string|undefined,approved:()=>boolean,expansion?:{uriTemplate:string;variables:Record<string,string>}) {
  const session=await openSession(url,headers,signal,true);
  try {
    const secrets=[...Object.values(headers),session.sessionId ?? ''];
    const listingTemplates=operation==='templates' || !!expansion;
    const entries=listingTemplates ?
      await session.list('resources/templates/list','resourceTemplates','uriTemplate') :
      await session.list('resources/list','resources','uri');
    inspectResult(entries,secrets);
    signal.throwIfAborted();
    if (!approved()) throw new McpFailure('mcp_confirmation','Confirmation expired.',409);
    if (listingTemplates) {
      const templates=template.array().parse(entries);
      if (!expansion) return {resourceTemplates:templates,pageMetadata:session.pageMetadata};
      const {uriTemplate,variables}=expansion;
      const used=new Set<string>();
      const expanded=uriTemplate.replace(/\{([A-Za-z0-9_]+)\}/g,(_,name)=>{
        const value=variables[name];
        if (!Object.hasOwn(variables,name) || typeof value!=='string' || !value ||
            value==='.' || value==='..' || /[\\/%?#]/.test(value))
          throw new McpFailure('mcp_template','Invalid template variable.',400);
        used.add(name);
        return encodeURIComponent(value);
      });
      if (!templates.some(t=>t.uriTemplate===uriTemplate) || !used.size || /[{}]/.test(expanded) ||
          used.size!==Object.keys(variables).length || expanded!==target || !uri.safeParse(expanded).success)
        throw new McpFailure('mcp_template','Confirm an advertised simple URI template and its exact expansion.',400);
    } else {
      const resources=listing.array().parse(entries);
      if (operation==='list') return {resources,pageMetadata:session.pageMetadata};
      if (!target || !resources.some(item=>item.uri===target))
        throw new McpFailure('mcp_unlisted','Confirm a listed resource URI.',400);
    }
    const result=await session.request('resources/read',{uri:target});
    signal.throwIfAborted();
    if (!approved()) throw new McpFailure('mcp_confirmation','Confirmation expired.',409);
    const read=z.object({contents:resource.array().max(256),_meta:metadata.optional()}).strict().parse(result);
    toolResult({content:read.contents.map(resource=>({type:'resource',resource})),_meta:read._meta},undefined,secrets);
    return read;
  } finally { await session.close(); }
}
