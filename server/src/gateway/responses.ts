import { randomUUID } from 'node:crypto';
import { ApiError } from '../errors.ts';

const fields = new Set(('model input instructions tools tool_choice parallel_tool_calls max_output_tokens temperature top_p top_logprobs '+
  'client_metadata metadata text reasoning truncation stream store background previous_response_id include stream_options prompt_cache_key safety_identifier').split(' '));
const terminal = new Set(['completed','incomplete','failed','cancelled']);
const history = new Map<string,{expires:number,owner:string,items:any[],inputIds:string[],scope:string,result:any,controller?:AbortController}>();
setInterval(() => {
  for (const [id, entry] of history) if (entry.expires <= Date.now()) {
    entry.controller?.abort();
    history.delete(id);
  }
}, 30000).unref();

// Drop retained turns and abort local background fetches on credential withdrawal.
export function revokeLocalResponses(keyId:string) {
  for (const [key,entry] of history) {
    if (!entry.owner.startsWith(keyId+':')) continue;
    history.delete(key);
    entry.controller?.abort();
  }
}

export function localResponse(owner:string,id:string,remove:boolean) {
  const key=JSON.stringify([owner,id]);
  const entry=history.get(key);
  if (!entry || entry.expires<=Date.now()) throw new ApiError(404,'response_not_found','Local response missing or expired.');
  if (!remove) return entry.result;
  if (entry.controller) throw new ApiError(409,'response_in_progress','Cancel the active response before deleting it.');
  history.delete(key);
  return {object:'response.deleted',id,deleted:true};
}

export function cancelLocal(owner:string,id:string) {
  const result=localResponse(owner,id,false);
  const entry=history.get(JSON.stringify([owner,id]))!;
  if (!entry.controller) {
    if (result.background === true) return result;
    invalid('Only local background responses can be cancelled.');
  }
  // Publish cancellation before aborting fetch. A late provider reply must never replace it.
  entry.result={...result,status:'cancelled'};
  entry.controller.abort();
  return entry.result;
}

function reserveSlot() {
  if (history.size < 32) return;
  for (const [key,entry] of history) {
    if (!entry.controller) { history.delete(key); return; }
  }
  throw new ApiError(429,'rate_limit_exceeded','Response storage busy.');
}

// Local item IDs are pagination cursors only. Never send them to a provider.
export function localInputs(owner:string, id:string, query:Record<string,unknown>) {
  const entry=history.get(JSON.stringify([owner,id]));
  if (!entry || entry.expires<=Date.now()) throw new ApiError(404,'response_not_found','Local response missing or expired.');
  const { after, order='desc', limit='20' } = query;
  if (Object.keys(query).some(k=>!['order','limit','after'].includes(k)) ||
      (order!=='asc' && order!=='desc') || typeof limit!=='string' || !/^(?:[1-9][0-9]?|100)$/.test(limit))
    invalid('Use order asc or desc, limit 1–100 and an optional after cursor.');
  const ids=entry.inputIds;
  const step=order==='asc'?1:-1;
  let pos=step===1?0:ids.length-1;
  if (after!==undefined) {
    if (typeof after!=='string' || !ids.includes(after)) invalid('Invalid input item cursor.');
    pos=ids.indexOf(after)+step;
  }
  const data=[];
  while (pos>=0 && pos<ids.length && data.length<Number(limit)) {
    const item=entry.items[pos];
    const view={...item, id:ids[pos], type:item.type ?? 'message'};
    if (view.type==='message' && typeof view.content==='string')
      view.content=[{type:'input_text',text:view.content}];
    data.push(view);
    pos+=step;
  }
  return {object:'list',data,first_id:data[0]?.id ?? null,last_id:data.at(-1)?.id ?? null,
    has_more:pos>=0 && pos<ids.length};
}

function invalid(message:string):never { throw new ApiError(400,'invalid_request_error',message); }
function content(parts:any,assistant=false) {
  if (typeof parts === 'string') return;
  if (!Array.isArray(parts) || !parts.length) invalid('Expected a nonempty content list.');
  for (const part of parts) {
    if (assistant && part?.type==='refusal' && typeof part.refusal==='string' &&
        Object.keys(part).every(key=>key==='type' || key==='refusal')) continue;
    if ((part?.type === 'input_text' || assistant && part?.type === 'output_text') && typeof part.text === 'string') continue;
    if (part?.file_id != null || part?.file_url != null) invalid('Remote file references are not supported.');
    if (part?.type==='input_image' && part.detail!=null && !['low','high','auto','original'].includes(part.detail))
      invalid('Invalid input image detail.');
    if (part?.type === 'input_image' && typeof part.image_url === 'string' &&
        /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+=*$/i.test(part.image_url)) continue;
    if (part?.type === 'input_file' && typeof part.file_data === 'string' && /^data:application\/pdf;base64,[a-z0-9+/]+=*$/i.test(part.file_data)) continue;
    invalid('Use inline text, an inline image or an inline PDF. Remote files are not supported.');
  }
}

function validateText(text:any) {
  if (text==null) return;
  if (typeof text!=='object' || Array.isArray(text) ||
      Object.keys(text).some(k=>!['format','verbosity'].includes(k)) ||
      (text.verbosity!=null && !['low','medium','high'].includes(text.verbosity)))
    invalid('Invalid text options.');
  const format=text.format;
  if (format==null) return;
  if (format.type==='text' || format.type==='json_object') {
    if (Object.keys(format).length!==1) invalid('Unexpected format options.');
    return;
  }
  if (format.type!=='json_schema' || typeof format.name!=='string' || !/^[a-z0-9_-]{1,64}$/i.test(format.name) ||
      !format.schema || typeof format.schema!=='object' || Array.isArray(format.schema) ||
      (format.strict!=null && typeof format.strict!=='boolean') ||
      (format.description!=null && typeof format.description!=='string') ||
      Object.keys(format).some(k=>!['type','name','schema','description','strict'].includes(k)))
    invalid('Expected text, json_object or a named json_schema format.');
}

export function matchesHistory(owner:string,scope:string,body:Record<string,unknown>) {
  if (body.previous_response_id!=null)
    return history.get(JSON.stringify([owner,body.previous_response_id]))?.scope===scope;
  return !Array.isArray(body.input) || body.input.every(i=>i?.type!=='item_reference' ||
    [...history.values()].some(e=>e.owner===owner && e.scope===scope && e.result.output?.some((o:any)=>o.id===i.id)));
}

function retainedOutput(owner:string,scope:string,id:unknown) {
  if (typeof id!=='string' || !id) invalid('An item reference requires an ID.');
  let found;
  for (const entry of history.values()) {
    if (entry.owner!==owner || entry.scope!==scope || entry.expires<=Date.now() ||
        !['completed','incomplete'].includes(entry.result.status)) continue;
    for (const item of entry.result.output) {
      if (item?.id!==id) continue;
      if (found) invalid('Ambiguous local output item.');
      found=item;
    }
  }
  if (!found) throw new ApiError(404,'item_not_found','Local output item missing or expired.');
  return found;
}

export function prepareResponse(body:Record<string,any>,owner:string,scope:string,remember:boolean) {
  if (Object.keys(body).some(k=>!fields.has(k))) invalid('Unsupported Responses parameter.');
  validateText(body.text);
  if (body.metadata!=null) {
    const metadata=body.metadata;
    if (typeof metadata!=='object' || Array.isArray(metadata) || Object.keys(metadata).length>16 ||
        Object.entries(metadata).some(([key,value])=>Array.from(key).length>64 ||
          typeof value!=='string' || Array.from(value).length>512))
      invalid('Metadata accepts up to 16 string pairs with 64-character keys and 512-character values.');
  }
  if (body.top_logprobs!=null && (!Number.isInteger(body.top_logprobs) || body.top_logprobs<0 || body.top_logprobs>20))
    invalid('top_logprobs must be an integer from 0 to 20.');
  if (body.instructions != null && typeof body.instructions !== 'string') invalid('Expected instructions as text.');
  if (body.include != null && (!Array.isArray(body.include) || body.include.some((k:unknown)=>k!=='reasoning.encrypted_content' && k!=='message.output_text.logprobs')))
    invalid('Unsupported include field.');
  if (body.stream_options != null) {
    const options=body.stream_options;
    if (!body.stream || typeof options!=='object' || Array.isArray(options) ||
        Object.keys(options).some(key=>key!=='include_obfuscation') ||
        (options.include_obfuscation!=null && typeof options.include_obfuscation!=='boolean'))
      invalid('Only include_obfuscation is supported for streaming.');
  }
  for (const [name,max] of [['temperature',2],['top_p',1]] as const) {
    const value=body[name];
    if (value!=null && (!Number.isFinite(value) || value<0 || value>max)) invalid('Invalid '+name+'.');
  }
  if (body.parallel_tool_calls != null && typeof body.parallel_tool_calls !== 'boolean') invalid('Invalid parallel_tool_calls.');
  if (body.max_output_tokens != null && (!Number.isSafeInteger(body.max_output_tokens) || body.max_output_tokens < 1)) invalid('Invalid output token limit.');
  if (body.truncation != null && !['auto','disabled'].includes(body.truncation)) invalid('Unknown truncation mode.');
  const tools = body.tools ?? [];
  if (!Array.isArray(tools)) invalid('Expected tools array.');
  const unsupportedTool = ():never => {
    throw new ApiError(400,'unsupported_capability',
      'Hosted and custom tools are unavailable. Use client-executed function tools only.');
  };
  const functions = tools.flatMap(tool=>{
    if (tool?.type !== 'namespace') return [tool];
    if (typeof tool.name!=='string' || !/^[a-z0-9_-]{1,64}$/i.test(tool.name) ||
        (tool.description != null && typeof tool.description !== 'string') || !Array.isArray(tool.tools) || !tool.tools.length)
      invalid('Invalid tool namespace.');
    return tool.tools;
  });
  if (functions.some(t=>typeof t?.type==='string' && t.type!=='function')) unsupportedTool();
  if (functions.some(t=>t?.type !== 'function' || typeof t.name !== 'string' ||
      !/^[a-z0-9_-]{1,64}$/i.test(t.name) || (t.parameters != null && (typeof t.parameters !== 'object' || Array.isArray(t.parameters)))))
    invalid('Only named function tools are supported.');
  if (functions.some(t=>(t.strict!=null && typeof t.strict!=='boolean') ||
      (t.description!=null && typeof t.description!=='string'))) invalid('Invalid function definition.');
  const names = new Set(tools.map(t=>t.name));
  if (names.size !== tools.length) invalid('Duplicate function name.');
  const standalone = new Set(tools.filter(t=>t.type==='function').map(t=>t.name));
  for (const group of tools.filter(t=>t.type==='namespace')) {
    if (new Set(group.tools.map((t:any)=>t.name)).size!==group.tools.length) invalid('Duplicate namespaced function.');
  }
  const choice = body.tool_choice ?? 'auto';
  if (typeof choice.type==='string' && !['allowed_tools','function'].includes(choice.type)) unsupportedTool();
  if (choice.type==='allowed_tools') {
    if (Array.isArray(choice.tools) && choice.tools.some((t:any)=>typeof t?.type==='string' && t.type!=='function'))
      unsupportedTool();
    if (!['auto','required'].includes(choice.mode) || !Array.isArray(choice.tools) || !choice.tools.length ||
        new Set(choice.tools.map((tool:any)=>tool?.name)).size!==choice.tools.length ||
        choice.tools.some((tool:any)=>tool?.type!=='function' || !standalone.has(tool.name))) invalid('Choose only declared functions.');
  } else if (!['auto','none'].includes(choice) && !(choice==='required' && tools.length) &&
      !(choice.type==='function' && standalone.has(choice.name))) invalid('Choose a declared function or auto, required or none.');
  const previous = body.previous_response_id;
  let prior:any[] = [];
  let priorIds:string[] = [];
  const cacheKey = (id:string)=>JSON.stringify([owner,id]);
  if (previous != null) {
    if (typeof previous!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(previous))
      invalid('Invalid previous_response_id.');
    const saved = typeof previous==='string' && history.get(cacheKey(previous));
    if (!saved || saved.scope!==scope || !['completed','incomplete'].includes(saved.result.status) || saved.expires<=Date.now()) throw new ApiError(404,'response_not_found','No local continuation for this key and target.');
    prior = saved.items;
    priorIds = saved.inputIds;
  }
  const input = typeof body.input==='string' ? [{role:'user',content:body.input}] : body.input;
  if (!Array.isArray(input) || !input.length) invalid('Supply text or input items.');
  const references=new Set<string>();
  let referenceBytes=0;
  const items = [...prior,...input.map(item=>{
    if (item?.type!=='item_reference') return item;
    if (previous || references.has(item.id) || references.size>=32 || Object.keys(item).some(k=>k!=='id' && k!=='type'))
      invalid('Use up to 32 distinct local output references without previous_response_id.');
    references.add(item.id);
    const output=retainedOutput(owner,scope,item.id);
    referenceBytes+=Buffer.byteLength(JSON.stringify(output));
    if (referenceBytes>1024*1024) invalid('Referenced items exceed 1 MiB.');
    return output;
  })];
  const seen = new Set<string>();
  const calls = new Set<string>();
  for (const item of items) {
    if (item?.type==='function_call') {
      if (!item.call_id || typeof item.call_id!=='string' || typeof item.arguments!=='string' || typeof item.name!=='string' || !/^[a-z0-9_-]{1,64}$/i.test(item.name) || seen.has(item.call_id))
        invalid('Invalid function call.');
      seen.add(item.call_id);
      calls.add(item.call_id);
    } else if (item?.type==='function_call_output') {
      if (!calls.delete(item.call_id)) invalid('Function output must match a preceding call.');
      content(item.output);
    } else if (item?.type==='reasoning' && typeof item.encrypted_content==='string') continue;
    else if (calls.size) invalid('Return every pending function result before continuing the conversation.');
    else if (item && (!item.type || item.type==='message') && ['user','developer','system','assistant'].includes(item.role))
      content(item.content,item.role==='assistant');
    else invalid('Unsupported Responses input item.');
  }
  if (calls.size) invalid('A function call is missing its output.');
  if (remember && Buffer.byteLength(JSON.stringify(items))>=1024*1024)
    invalid('Local continuation exceeds 1 MiB. Shorten the input before sending.');
  const payload = {...body, input:previous || references.size ? items : body.input, store:false};
  delete (payload as Record<string,unknown>).previous_response_id;
  const makeInputIds = () => {
    const used=new Set<string>();
    const inputIds=items.map((item,index)=>{
      let id=priorIds[index] ?? item.id;
      if (typeof id!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id) || used.has(id))
        id='item_'+randomUUID();
      used.add(id);
      return id;
    });
    return inputIds;
  };
  let job: {key:string; controller:AbortController; initial:any} | undefined;
  function start() {
    const running=[...history.values()].filter(entry=>entry.controller);
    if (running.length>=4 || running.filter(entry=>entry.owner===owner).length>=2)
      throw new ApiError(429,'rate_limit_exceeded','Too many active background responses.');
    const id='resp_'+randomUUID().replaceAll('-','');
    const initial={id,object:'response',status:'in_progress',model:body.model,created_at:Math.floor(Date.now()/1000),
      background:true,store:true,previous_response_id:previous ?? null,output:[],usage:null,error:null,incomplete_details:null};
    job={key:cacheKey(id),controller:new AbortController(),initial};
    reserveSlot();
    history.set(job.key,{expires:Date.now()+900000,owner,scope,items,inputIds:makeInputIds(),result:initial,controller:job.controller});
    return job;
  }
  function fail(timeout:boolean) {
    if (!job) return;
    const entry=history.get(job.key);
    if (!entry || entry.controller!==job.controller) return;
    if (!job.controller.signal.aborted) entry.result={...job.initial,status:'failed',
      error:{code:timeout?'upstream_timeout':'upstream_error',message:'Provider did not complete the response. Check charges before retrying.'}};
    delete entry.controller;
  }
  function finish(result:any) {
    if (result?.object!=='response' || typeof result.id!=='string' || !result.id || !terminal.has(result.status) ||
        !Array.isArray(result.output)) throw new Error('Malformed terminal response');
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(result.id)) throw new Error('Invalid response id');
    const outputIds=new Set(items.map(item=>item.id).filter(Boolean));
    for (const item of result.output) {
      if (!item || !['function_call','message','reasoning'].includes(item.type) ||
          typeof item.id!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(item.id) || outputIds.has(item.id))
        throw new Error('Invalid output item');
      outputIds.add(item.id);
      if (item.type==='function_call') {
        if (typeof item.name!=='string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.name) ||
            typeof item.arguments!=='string' || typeof item.call_id!=='string' || !item.call_id.trim() ||
            seen.has(item.call_id)) throw new Error('Invalid output call');
        seen.add(item.call_id);
      } else if (item.type==='message' && (item.role!=='assistant' || !Array.isArray(item.content) ||
          item.content.some((part:any)=>!(part?.type==='output_text' && typeof part.text==='string') &&
            !(part?.type==='refusal' && typeof part.refusal==='string')))) throw new Error('Invalid message');
    }
    if (result.usage!=null) {
      const {input_tokens:a,output_tokens:b,total_tokens:total}=result.usage;
      if (![a,b,a+b].every(n=>Number.isSafeInteger(n) && n>=0) || (total!=null && total!==a+b))
        throw new Error('Invalid usage');
    }
    if (result.status==='failed') {
      result.error={code:'upstream_error',message:'Provider failed. Check charges before retrying.'};
    } else if (result.status==='cancelled') result.error=null;
    else if (result.error!=null) throw new Error('Unexpected terminal error');
    if (result.background===true || result.store===true) throw new Error('Unexpected upstream persistence');
    if (job) {
      if (job.controller.signal.aborted || history.get(job.key)?.controller!==job.controller ||
          history.get(job.key)!.expires<=Date.now())
        throw new Error('Inactive response');
      result={...job.initial,...result,id:job.initial.id,background:true,store:true,
        created_at:job.initial.created_at,previous_response_id:previous ?? null};
    }
    if (previous) result.previous_response_id=previous;
    else if (result.previous_response_id!=null) throw new Error('Unexpected upstream reference');
    if (remember) {
      // Plain reasoning summaries cannot be replayed as upstream reasoning state.
      const next = [...items,...result.output.filter((item:any)=>item.type!=='reasoning' || item.encrypted_content)];
      if (Buffer.byteLength(JSON.stringify([items,result]))>1024*1024) throw new Error('Continuation too large');
      const key=cacheKey(result.id);
      if (!job && history.has(key)) throw new Error('Provider reused response id');
      const entry={expires:Date.now()+900000,owner,items:next,inputIds:job ? history.get(key)!.inputIds : makeInputIds(),scope,result};
      if (!job) reserveSlot();
      history.set(key,entry);
    }
    return result.status==='failed' ? 502 : result.status==='cancelled' ? 499 : 200;
  }
  return {payload,finish,previous,start,fail};
}
