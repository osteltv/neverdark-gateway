import { decryptSecret } from '../crypto.ts';
import type { Adapter, ChatRequest, ChatResult, FinishReason, ProviderRow, StreamEvent, ToolCall } from '../types.ts';
import { describeUpstreamError, isRetryableStatus, joinUrl, readErrorBody, sseData, UpstreamError } from './http.ts';

function headers(provider: ProviderRow): Record<string, string> {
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
  if (req.tool_choice !== undefined) payload.tool_choice = req.tool_choice;
  if (req.user) payload.user = req.user;
  void provider;
  return JSON.stringify(payload);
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
      method: 'POST',
      headers: headers(provider),
      body: body(provider, req, false),
      signal,
    });
    if (!res.ok) {
      const text = await readErrorBody(res);
      throw new UpstreamError(describeUpstreamError(res.status, text), res.status, isRetryableStatus(res.status));
    }
    const json = (await res.json()) as any;
    const choice = json?.choices?.[0];
    const toolCalls = parseToolCalls(choice?.message?.tool_calls);
    const text = typeof choice?.message?.content === 'string'
      ? choice.message.content
      : Array.isArray(choice?.message?.content)
        ? choice.message.content.map((p: any) => p?.text ?? '').join('')
        : '';
    const prompt = json?.usage?.prompt_tokens ?? 0;
    const completion = json?.usage?.completion_tokens ?? 0;
    return {
      text,
      toolCalls,
      finishReason: mapFinish(choice?.finish_reason, toolCalls.length > 0),
      usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: json?.usage?.total_tokens ?? prompt + completion },
    };
  },

  async *stream(provider, req, signal): AsyncGenerator<StreamEvent> {
    const res = await fetch(joinUrl(provider.base_url, 'chat/completions'), {
      method: 'POST',
      headers: { ...headers(provider), accept: 'text/event-stream' },
      body: body(provider, req, true),
      signal,
    });
    if (!res.ok || !res.body) {
      const text = await readErrorBody(res);
      throw new UpstreamError(describeUpstreamError(res.status, text), res.status, isRetryableStatus(res.status));
    }
    let finish: string | null = null;
    let sawTool = false;
    let usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null = null;
    for await (const data of sseData(res.body)) {
      if (!data || data === '[DONE]') continue;
      let chunk: any;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (chunk?.usage) {
        usage = {
          prompt_tokens: chunk.usage.prompt_tokens ?? 0,
          completion_tokens: chunk.usage.completion_tokens ?? 0,
          total_tokens: chunk.usage.total_tokens ?? 0,
        };
      }
      const choice = chunk?.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta ?? {};
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        yield { type: 'text', text: delta.content };
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const call of delta.tool_calls) {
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
    if (usage) yield { type: 'usage', usage };
    yield { type: 'finish', reason: mapFinish(finish, sawTool) };
  },

  async listModels(provider, signal) {
    const res = await fetch(joinUrl(provider.base_url, 'models'), { headers: headers(provider), signal });
    if (!res.ok) {
      const text = await readErrorBody(res);
      throw new UpstreamError(describeUpstreamError(res.status, text), res.status, isRetryableStatus(res.status));
    }
    const json = (await res.json()) as any;
    const items = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
    return items
      .map((item: any) => ({
        id: String(item?.id ?? item?.name ?? '').replace(/^models\//, ''),
        displayName: item?.display_name ?? item?.name,
        contextWindow: item?.context_window ?? item?.context_length ?? undefined,
      }))
      .filter((item: { id: string }) => item.id.length > 0);
  },

  async probe(provider, signal) {
    await this.listModels(provider, signal);
  },
};
