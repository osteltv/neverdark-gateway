import { ApiError } from '../errors.ts';

const fields = new Set(('model input instructions tools tool_choice parallel_tool_calls max_output_tokens temperature top_p '+
  'client_metadata metadata text reasoning truncation stream store background previous_response_id include stream_options prompt_cache_key safety_identifier').split(' '));
const terminal = new Set(['completed','incomplete','failed','cancelled']);
const history = new Map<string,{expires:number,items:any[]}>();
setInterval(() => {
  for (const [id, entry] of history) if (entry.expires <= Date.now()) history.delete(id);
}, 30000).unref();

function invalid(message:string):never { throw new ApiError(400,'invalid_request_error',message); }
function content(parts:any,assistant=false) {
  if (typeof parts === 'string') return;
  if (!Array.isArray(parts) || !parts.length) invalid('Expected a nonempty content list.');
  for (const part of parts) {
    if ((part?.type === 'input_text' || assistant && part?.type === 'output_text') && typeof part.text === 'string') continue;
    if (part?.type === 'input_image' && typeof part.image_url === 'string' &&
        /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+=*$/i.test(part.image_url)) continue;
    if (part?.type === 'input_file' && typeof part.file_data === 'string' && /^data:application\/pdf;base64,[a-z0-9+/]+=*$/i.test(part.file_data)) continue;
    invalid('Use inline text, an inline image or an inline PDF. Remote files are not supported.');
  }
}

export function prepareResponse(body:Record<string,any>,scope:string,remember:boolean) {
  if (Object.keys(body).some(k=>!fields.has(k))) invalid('Unsupported Responses parameter.');
  if (body.instructions != null && typeof body.instructions !== 'string') invalid('Expected instructions as text.');
  if (body.include != null && (!Array.isArray(body.include) || body.include.some((k:unknown)=>k!=='reasoning.encrypted_content' && k!=='message.output_text.logprobs')))
    invalid('Unsupported include field.');
  if (body.stream_options && !body.stream) invalid('Stream options require streaming.');
  const tools = body.tools ?? [];
  if (!Array.isArray(tools)) invalid('Expected tools array.');
  const functions = tools.flatMap(tool=>{
    if (tool?.type !== 'namespace') return [tool];
    if (typeof tool.name!=='string' || !tool.name || !Array.isArray(tool.tools) || !tool.tools.length)
      invalid('Invalid tool namespace.');
    return tool.tools;
  });
  if (functions.some(t=>t?.type !== 'function' || typeof t.name !== 'string' ||
      !/^[a-z0-9_-]{1,64}$/i.test(t.name) || (t.parameters != null && (typeof t.parameters !== 'object' || Array.isArray(t.parameters)))))
    invalid('Only named function tools are supported.');
  const names = new Set(tools.map(t=>t.name));
  if (names.size !== tools.length) invalid('Duplicate function name.');
  const choice = body.tool_choice ?? 'auto';
  if (!['auto','none'].includes(choice) && !(choice==='required' && tools.length) &&
      !(choice.type==='function' && names.has(choice.name))) invalid('Choose a declared function or auto, required or none.');
  const previous = body.previous_response_id;
  let prior:any[] = [];
  const cacheKey = (id:string)=>JSON.stringify([scope,id]);
  if (previous != null) {
    const saved = typeof previous==='string' && history.get(cacheKey(previous));
    if (!saved || saved.expires<=Date.now()) throw new ApiError(404,'response_not_found','No local continuation for this key and target.');
    prior = saved.items;
  }
  const input = typeof body.input==='string' ? [{role:'user',content:body.input}] : body.input;
  if (!Array.isArray(input) || !input.length) invalid('Supply text or input items.');
  const items = [...prior,...input];
  const calls = new Set<string>();
  for (const item of items) {
    if (item?.type==='function_call') {
      if (!item.call_id || typeof item.call_id!=='string' || typeof item.arguments!=='string' || !item.name || calls.has(item.call_id))
        invalid('Invalid function call.');
      calls.add(item.call_id);
    } else if (item?.type==='function_call_output') {
      if (!calls.delete(item.call_id)) invalid('Function output must match a preceding call.');
      content(item.output);
    } else if (item?.type==='reasoning' && typeof item.encrypted_content==='string') continue;
    else if (item && (!item.type || item.type==='message') && ['user','developer','system','assistant'].includes(item.role))
      content(item.content,item.role==='assistant');
    else invalid('Unsupported Responses input item.');
  }
  if (calls.size) invalid('A function call is missing its output.');
  const payload = {...body, input:previous ? items : body.input, store:false};
  delete (payload as Record<string,unknown>).previous_response_id;
  function finish(result:any) {
    if (result?.object!=='response' || typeof result.id!=='string' || !result.id || !terminal.has(result.status) ||
        !Array.isArray(result.output)) throw new Error('Malformed terminal response');
    if (previous) result.previous_response_id=previous;
    if (remember && result.status==='completed') {
      const next = [...items,...result.output];
      if (Buffer.byteLength(JSON.stringify(next))>1024*1024) throw new Error('Continuation too large');
      const key=cacheKey(result.id);
      const entry={expires:Date.now()+900000,items:next};
      if (history.size>=32) history.delete(history.keys().next().value!);
      history.set(key,entry);

    }
    return result.status==='failed' || result.status==='cancelled' ? 502 : 200;
  }
  return {payload,finish};
}
