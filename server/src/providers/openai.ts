import { workersAI, workersModelId, workersModels } from './cloudflare.ts';
import { agentEvents } from './eventStream.ts';
import { decryptSecret } from '../crypto.ts';
import type { Adapter, ChatRequest, ChatResult, FinishReason, ProviderRow, StreamEvent, ToolCall } from '../types.ts';
import { reportedUsage, upstreamFailure, joinUrl, sseData, UpstreamError } from './http.ts';

export function headers(provider: ProviderRow): Record<string, string> {
  const result: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
  const key = decryptSecret(provider.api_key_enc);
  if (key) result.authorization = `Bearer ${key}`;
  if (provider.headers_enc) {
    try {
      Object.assign(result, JSON.parse(decryptSecret(provider.headers_enc)) as Record<string, string>);
    } catch {
      /* ignore malformed extra headers */
    }
  }
  return result;
}

/**
 * True when the base URL points at OpenRouter, whose `/models` catalogue is
 * public: listing models there proves the endpoint answers, not that the key is
 * valid, so it cannot be used as a connection test.
 */
function isOpenRouter(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === 'openrouter.ai' || host.endsWith('.openrouter.ai');
  } catch {
    return false;
  }
}

/**
 * Verify an OpenRouter credential against the authenticated key endpoint.
 *
 * `GET {baseUrl}/key` answers 401 for a rejected key and 200 with the key's
 * own metadata for an accepted one. The response body is never echoed into the
 * error message, and only the presence of `data` is checked, so nothing the key
 * carries can reach a log, a response or the diagnostics report.
 */
async function verifyOpenRouterKey(provider: ProviderRow, signal?: AbortSignal): Promise<void> {
  const res = await fetch(joinUrl(provider.base_url, 'key'), { method: 'GET', redirect: 'error', headers: headers(provider), signal });
  if (!res.ok) throw await upstreamFailure(res);
  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    throw new UpstreamError('The key endpoint answered with a body that is not JSON.', 502, false);
  }
  const data = (parsed as { data?: unknown } | null)?.data;
  if (!data || typeof data !== 'object') {
    throw new UpstreamError('The key endpoint answered without the key metadata it documents.', 502, false);
  }
}

/**
 * Convert a per-token price from a catalogue into USD per 1M tokens, the unit
 * the gateway stores. Anything that is not a finite, non-negative number stays
 * unknown rather than becoming a price of zero.
 */
function perMillion(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return parsed * 1_000_000;
}

function mapFinish(reason: string | null | undefined, hasTools: boolean): FinishReason {
  if (hasTools) return 'tool_calls';
  switch (reason) {
    case 'length':
      return 'length';
    case 'content_filter':
      return 'content_filter';
    default:
      return 'stop';
  }
}

function body(provider: ProviderRow, req: ChatRequest, stream: boolean): string {
  const payload: Record<string, unknown> = {
    model: req.model,
    messages: req.messages,
    stream,
  };
  if (stream) payload.stream_options = { include_usage: true };
  if (req.temperature !== undefined) payload.temperature = req.temperature;
  if (req.top_p !== undefined) payload.top_p = req.top_p;
  if (req.max_tokens !== undefined) payload.max_tokens = req.max_tokens;
  if (req.stop !== undefined) payload.stop = req.stop;
  if (req.tools?.length) payload.tools = req.tools;
  if (req.parallel_tool_calls!==undefined) payload.parallel_tool_calls=req.parallel_tool_calls;
  if (req.tool_choice !== undefined) payload.tool_choice = req.tool_choice;
  if (req.response_format) payload.response_format = req.response_format;
  if (req.user) payload.user = req.user;
  void provider;
  return JSON.stringify(payload);
}

// Keep only a possible credential prefix between deltas. Do not delay ordinary text.
function agentText(provider:ProviderRow) {
  const secrets=new Set([decryptSecret(provider.api_key_enc)]);
  for (const [key,value] of Object.entries(headers(provider))) {
    if (/authorization|api[-_]?key|token|secret|cookie/i.test(key)) secrets.add(value.replace(/^Bearer /i,''));
  }
  secrets.delete('');
  let pending='';
  return (chunk:string,final=false)=>{
    const text=pending+chunk;
    let keep=0;
    for (const secret of secrets) {
      if (text.includes(secret)) throw new UpstreamError('Invalid agent response',502,false);
      if (!final) for(let n=Math.min(text.length,secret.length-1);n>keep;n--) {
        if(text.endsWith(secret.slice(0,n))) {keep=n;break;}
      }
    }
    pending=text.slice(text.length-keep);
    return text.slice(0,text.length-keep);
  };
}

function checkedCalls(raw:any[],reason:unknown,req:ChatRequest,provider:ProviderRow):ToolCall[] {
  const ids=new Set(req.messages.flatMap(m=>m.tool_calls?.map(c=>c.id) ?? []));
  const bad=():never=>{throw new UpstreamError('Invalid or incomplete function calls',502,false);};
  if (!Array.isArray(raw) || (reason==='tool_calls')!==!!raw.length || raw.length>128 ||
      req.parallel_tool_calls===false && raw.length>1) bad();
  for(const call of raw) {
    const fn=call?.function;
    if (!call || typeof call.id!=='string' || !call.id || call.id.length>256 || ids.has(call.id) ||
        call.type!=='function' || typeof fn?.arguments!=='string' || req.tool_choice==='none' ||
        !req.tools?.some(t=>t.function.name===fn.name)) bad();
    ids.add(call.id);
    try {
      const data=JSON.parse(fn.arguments);
      if (!data || typeof data!=='object' || Array.isArray(data)) bad();
      agentText(provider)(JSON.stringify([call.id,fn.name,fn.arguments,data]),true);
    } catch { bad(); }
  }
  return parseToolCalls(raw);
}

function validAgentChoice(choice:any,stream:boolean) {
  const message=stream?choice?.delta:choice?.message;
  return message && typeof message==='object' && !Array.isArray(message) &&
    (choice.index==null || choice.index===0) && (message.role==null || message.role==='assistant') &&
    ((stream || message.tool_calls?.length) && message.content==null || typeof message.content==='string') &&
    (message.tool_calls==null || Array.isArray(message.tool_calls)) &&
    message.function_call==null && (stream && choice.finish_reason==null ||
      ['stop','length','content_filter','tool_calls'].includes(choice.finish_reason));
}

function parseToolCalls(raw: any[] | undefined): ToolCall[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((call, index) => ({
    id: call?.id ?? `call_${index}`,
    type: 'function' as const,
    function: {
      name: call?.function?.name ?? '',
      arguments: typeof call?.function?.arguments === 'string' ? call.function.arguments : JSON.stringify(call?.function?.arguments ?? {}),
    },
  }));
}

export const openaiAdapter: Adapter = {
  async chat(provider, req, signal): Promise<ChatResult> {
    const res = await fetch(joinUrl(provider.base_url, 'chat/completions'), {
      method: 'POST', redirect: 'error',
      headers: headers(provider),
      body: body(provider, req, false),
      signal,
    });
    if (!res.ok) throw await upstreamFailure(res);
    const json = (await res.json().catch(error => {
      if (workersAI(provider.base_url)) throw new UpstreamError('Invalid Workers AI response.', 502, false);
      throw error;
    })) as any;
    const choice = json?.choices?.[0];
    if ((req.automatic || workersAI(provider.base_url)) && (json?.error || json?.success === false ||
        !Array.isArray(json?.choices) || !choice?.finish_reason || choice?.message?.role !== 'assistant' ||
        (typeof choice.message.content !== 'string' && !choice.message.tool_calls?.length && typeof choice.message.reasoning_content !== 'string')))
      throw new UpstreamError('Invalid provider completion.', 502, false);
    if (req.strictAgent && (json?.error || !Array.isArray(json?.choices) || json.choices.length!==1 || !validAgentChoice(choice,false)))
      throw new UpstreamError('Invalid agent completion',502,false);
    if (req.automatic || req.strictAgent) agentText(provider)(JSON.stringify(choice.message),true);
    const toolCalls = req.strictAgent || req.automatic
      ? checkedCalls(choice.message.tool_calls ?? [],choice.finish_reason,req,provider) : parseToolCalls(choice?.message?.tool_calls);
    const text = typeof choice?.message?.content === 'string'
      ? choice.message.content
      : Array.isArray(choice?.message?.content)
        ? choice.message.content.map((p: any) => p?.text ?? '').join('')
        : '';
    const prompt = json?.usage?.prompt_tokens;
    const completion = json?.usage?.completion_tokens;
    return {
      text,
      toolCalls,
      finishReason: mapFinish(choice?.finish_reason, toolCalls.length > 0),
      usage: reportedUsage(prompt, completion, json?.usage?.total_tokens),
    };
  },

  async *stream(provider, req, signal): AsyncGenerator<StreamEvent> {
    const res = await fetch(joinUrl(provider.base_url, 'chat/completions'), {
      method: 'POST', redirect: 'error',
      headers: { ...headers(provider), accept: 'text/event-stream' },
      body: body(provider, req, true),
      signal,
    });
    if (!res.ok || !res.body) {
      throw await upstreamFailure(res);
    }
    const pending = new Map<number,ToolCall>();
    let argSize=0;
    let finish: string | null = null;
    let sawTool = false;
    let usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null = null;
    const filter=req.strictAgent || req.automatic ? agentText(provider) : null;
    const events=req.strictAgent ? agentEvents(res.body) : sseData(res.body);
    for await (const data of events) {
      if (data==='[DONE]') { if (req.strictAgent) break; continue; }
      if (!data) continue;
      let chunk: any;
      try {
        chunk = JSON.parse(data);
      } catch {
        if (req.strictAgent || req.automatic || workersAI(provider.base_url)) throw new UpstreamError('Malformed provider stream',502,false);
        continue;
      }
      if ((req.automatic || workersAI(provider.base_url)) && (chunk?.error || chunk?.success === false)) throw new UpstreamError('Provider stream failed.', 502, false);
      if (filter && (chunk?.error || !Array.isArray(chunk?.choices) || chunk.choices.length>1 ||
          (chunk.choices.length && (!validAgentChoice(chunk.choices[0],true) || finish))))
        throw new UpstreamError('Agent stream failed',502,false);
      if (chunk?.usage) {
        usage = reportedUsage(chunk.usage.prompt_tokens, chunk.usage.completion_tokens, chunk.usage.total_tokens) ?? usage;
      }
      const choice = chunk?.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta ?? {};
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        const text=filter ? filter(delta.content) : delta.content;
        if (text) yield { type: 'text', text };
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const call of delta.tool_calls) {
          if (filter) {
            const i=call?.index;
            const fail=():never=>{throw new UpstreamError('Invalid streamed function',502,false);};
            if (!Number.isInteger(i) || i<0 || i>=128 || call.type!=null && call.type!=='function') fail();
            const item:ToolCall=pending.get(i) ?? {id:'',type:'function',function:{name:'',arguments:''}};
            const fn=call.function;
            if (call.id!=null) {
              if (item.id || typeof call.id!=='string') fail();
              item.id=call.id;
            }
            if (fn?.name!=null) {
              if (item.function.name || typeof fn.name!=='string') fail();
              item.function.name=fn.name;
            }
            if (fn?.arguments!=null) {
              if (typeof fn.arguments!=='string' || (argSize+=fn.arguments.length)>1048576) fail();
              item.function.arguments+=fn.arguments;
            }
            pending.set(i,item);
            continue;
          }
          const index = call?.index ?? 0;
          if (call?.id || call?.function?.name) {
            sawTool = true;
            yield { type: 'tool_start', index, id: call.id ?? `call_${index}`, name: call.function?.name ?? '' };
          }
          if (typeof call?.function?.arguments === 'string' && call.function.arguments.length > 0) {
            yield { type: 'tool_args', index, args: call.function.arguments };
          }
        }
      }
      if (choice.finish_reason) finish = choice.finish_reason;
    }
    if ((req.strictAgent || req.automatic) && !finish) throw new UpstreamError('Incomplete provider stream',502,false);
    if (filter) {
      const calls=checkedCalls(Array.from({length:pending.size},(_,i)=>pending.get(i)),finish,req,provider);
      for (const [index,c] of calls.entries()) {
        sawTool=true;
        yield {type:'tool_start',index,id:c.id,name:c.function.name};
        yield {type:'tool_args',index,args:c.function.arguments};
      }
    }
    const tail=filter?.('',true);
    if (tail) yield {type:'text',text:tail};
    if (usage) yield { type: 'usage', usage };
    yield { type: 'finish', reason: mapFinish(finish, sawTool) };
  },

  async listModels(provider, signal, onSkipped) {
    if (workersAI(provider.base_url)) return workersModels(provider.base_url, headers(provider), signal, onSkipped);
    const res = await fetch(joinUrl(provider.base_url, 'models'), { headers: headers(provider), redirect: 'error', signal });
    if (!res.ok) throw await upstreamFailure(res);
    const json = (await res.json()) as any;
    const items = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : null;
    if (!items) throw new UpstreamError('The provider did not return a model catalogue.', 502, false);
    // OpenRouter publishes per-token prices in its catalogue; they are the only
    // prices the gateway can take from a provider rather than from an operator.
    const withPrices = isOpenRouter(provider.base_url);
    return items
      .map((item: any) => {
        const inputPrice = withPrices ? perMillion(item?.pricing?.prompt) : undefined;
        const outputPrice = withPrices ? perMillion(item?.pricing?.completion) : undefined;
        return {
          id: String(item?.id ?? item?.name ?? '').replace(/^models\//, ''),
          displayName: item?.display_name ?? item?.name,
          contextWindow: item?.context_window ?? item?.context_length ?? undefined,
          // OpenRouter publishes parameter and modality metadata. Do not infer from model names.
          chatFeatures: withPrices && item.architecture?.output_modalities?.includes('text') &&
            item.architecture?.input_modalities?.includes('text') ? [
              'chat/completions',
              ...['tools','tool_choice'].filter(p => item.supported_parameters?.includes(p)),
              ...(item.architecture.input_modalities.includes('image') ? ['image_url'] : []),
              ...(item.supported_parameters?.includes('structured_outputs') ? ['json_schema'] : []),
            ] : undefined,
          autoBlocked: withPrices && (inputPrice !== 0 || outputPrice !== 0 ||
            Object.values(item.pricing ?? {}).some(v => !/^(0|0\.0+)$/.test(String(v)))),
          inputPrice,
          outputPrice,
        };
      })
      .filter((item: { id: string }) => item.id.length > 0);
  },

  async probe(provider, signal, model?: string) {
    if (workersAI(provider.base_url)) {
      if (!headers(provider).authorization) throw new UpstreamError('Workers AI credentials required.', 401, false);
      if (!model || !workersModelId(model)) throw new UpstreamError('Select a Workers AI model.', 400, false);
      await this.chat(provider, { model, messages: [{ role: 'user', content: 'Reply OK' }], max_tokens: 1 }, signal);
      return;
    }
    // OpenRouter serves its model catalogue publicly, so a successful list is
    // not evidence of a valid key.
    if (isOpenRouter(provider.base_url)) {
      await verifyOpenRouterKey(provider, signal);
      return;
    }
    // A compatible endpoint may list models publicly. Require evidence that
    // the same resource rejects unauthenticated access before verifying a key.
    if (provider.api_key_enc || provider.headers_enc) {
      const anonymous = await fetch(joinUrl(provider.base_url, 'models'), {
        headers: { accept: 'application/json' }, redirect: 'error', signal,
      });
      await anonymous.body?.cancel();
      if (![401, 403].includes(anonymous.status)) {
        throw new UpstreamError('The model catalogue does not establish credential validity. No paid test was sent.', 502, false);
      }
    }
    await this.listModels(provider, signal);
  },
};
