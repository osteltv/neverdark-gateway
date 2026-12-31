import { decryptSecret } from '../crypto.ts';
import type { Adapter, ChatMessage, ChatRequest, ChatResult, FinishReason, ProviderRow, StreamEvent, ToolCall, ToolDef } from '../types.ts';
import { describeUpstreamError, isRetryableStatus, joinUrl, readErrorBody, sseData, textOf, UpstreamError } from './http.ts';

const API_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 4096;

function headers(provider: ProviderRow): Record<string, string> {
  const result: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json',
    'anthropic-version': API_VERSION,
  };
  const key = decryptSecret(provider.api_key_enc);
  if (key) result['x-api-key'] = key;
  if (provider.headers_enc) {
    try {
      Object.assign(result, JSON.parse(decryptSecret(provider.headers_enc)) as Record<string, string>);
    } catch {
      /* ignore malformed extra headers */
    }
  }
  return result;
}

type AnthropicBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: Record<string, unknown> }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string };

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: AnthropicBlock[];
}

function safeParse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

export function toAnthropicMessages(messages: ChatMessage[]): { system?: string; messages: AnthropicMessage[] } {
  const systemParts: string[] = [];
  const converted: AnthropicMessage[] = [];

  const push = (role: 'user' | 'assistant', blocks: AnthropicBlock[]) => {
    if (blocks.length === 0) return;
    const last = converted[converted.length - 1];
    if (last && last.role === role) {
      last.content.push(...blocks);
      return;
    }
    converted.push({ role, content: blocks });
  };

  for (const message of messages) {
    if (message.role === 'system') {
      const text = textOf(message.content);
      if (text) systemParts.push(text);
      continue;
    }
    if (message.role === 'tool') {
      push('user', [
        { type: 'tool_result', tool_use_id: message.tool_call_id ?? '', content: textOf(message.content) },
      ]);
      continue;
    }
    if (message.role === 'assistant') {
      const blocks: AnthropicBlock[] = [];
      const text = textOf(message.content);
      if (text) blocks.push({ type: 'text', text });
      for (const call of message.tool_calls ?? []) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.function.name, input: safeParse(call.function.arguments) });
      }
      push('assistant', blocks);
      continue;
    }
    const blocks: AnthropicBlock[] = [];
    if (typeof message.content === 'string') {
      if (message.content) blocks.push({ type: 'text', text: message.content });
    } else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part.type === 'text') {
          if (part.text) blocks.push({ type: 'text', text: part.text });
        } else if (part.type === 'image_url') {
          const url = part.image_url.url;
          const dataMatch = /^data:([^;]+);base64,(.*)$/.exec(url);
          blocks.push({
            type: 'image',
            source: dataMatch
              ? { type: 'base64', media_type: dataMatch[1], data: dataMatch[2] }
              : { type: 'url', url },
          });
        }
      }
    }
    push('user', blocks);
  }

  return { system: systemParts.length ? systemParts.join('\n\n') : undefined, messages: converted };
}

function toAnthropicTools(tools: ToolDef[] | undefined) {
  if (!tools?.length) return undefined;
  return tools.map((tool) => ({
    name: tool.function.name,
    description: tool.function.description ?? '',
    input_schema: tool.function.parameters ?? { type: 'object', properties: {} },
  }));
}

function toAnthropicToolChoice(choice: unknown) {
  if (!choice) return undefined;
  if (choice === 'auto') return { type: 'auto' };
  if (choice === 'required') return { type: 'any' };
  if (typeof choice === 'object' && choice !== null && (choice as any).type === 'function') {
    const name = (choice as any).function?.name;
    if (name) return { type: 'tool', name };
  }
  return undefined;
}

function requestBody(req: ChatRequest, stream: boolean): string {
  const { system, messages } = toAnthropicMessages(req.messages);
  const payload: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.max_tokens ?? DEFAULT_MAX_TOKENS,
    messages,
    stream,
  };
  if (system) payload.system = system;
  if (req.temperature !== undefined) payload.temperature = req.temperature;
  if (req.top_p !== undefined) payload.top_p = req.top_p;
  if (req.stop !== undefined) payload.stop_sequences = Array.isArray(req.stop) ? req.stop : [req.stop];
  const tools = toAnthropicTools(req.tools);
  if (tools) {
    payload.tools = tools;
    const choice = toAnthropicToolChoice(req.tool_choice);
    if (choice) payload.tool_choice = choice;
  }
  return JSON.stringify(payload);
}

function mapFinish(reason: string | null | undefined): FinishReason {
  switch (reason) {
    case 'max_tokens':
      return 'length';
    case 'tool_use':
      return 'tool_calls';
    case 'refusal':
      return 'content_filter';
    default:
      return 'stop';
  }
}

export const anthropicAdapter: Adapter = {
  async chat(provider, req, signal): Promise<ChatResult> {
    const res = await fetch(joinUrl(provider.base_url, 'v1/messages'), {
      method: 'POST',
      headers: headers(provider),
      body: requestBody(req, false),
      signal,
    });
    if (!res.ok) {
      const text = await readErrorBody(res);
      throw new UpstreamError(describeUpstreamError(res.status, text), res.status, isRetryableStatus(res.status));
    }
    const json = (await res.json()) as any;
    let text = '';
    const toolCalls: ToolCall[] = [];
    for (const block of json?.content ?? []) {
      if (block?.type === 'text') text += block.text ?? '';
      if (block?.type === 'tool_use') {
        toolCalls.push({
          id: block.id ?? `call_${toolCalls.length}`,
          type: 'function',
          function: { name: block.name ?? '', arguments: JSON.stringify(block.input ?? {}) },
        });
      }
    }
    const prompt = json?.usage?.input_tokens ?? 0;
    const completion = json?.usage?.output_tokens ?? 0;
    return {
      text,
      toolCalls,
      finishReason: mapFinish(json?.stop_reason),
      usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
    };
  },

  async *stream(provider, req, signal): AsyncGenerator<StreamEvent> {
    const res = await fetch(joinUrl(provider.base_url, 'v1/messages'), {
      method: 'POST',
      headers: { ...headers(provider), accept: 'text/event-stream' },
      body: requestBody(req, true),
      signal,
    });
    if (!res.ok || !res.body) {
      const text = await readErrorBody(res);
      throw new UpstreamError(describeUpstreamError(res.status, text), res.status, isRetryableStatus(res.status));
    }
    let finishReason: string | null = null;
    let promptTokens = 0;
    let completionTokens = 0;
    const blockIndexToTool = new Map<number, number>();

    for await (const data of sseData(res.body)) {
      if (!data) continue;
      let event: any;
      try {
        event = JSON.parse(data);
      } catch {
        continue;
      }
      switch (event?.type) {
        case 'message_start':
          promptTokens = event.message?.usage?.input_tokens ?? 0;
          break;
        case 'content_block_start': {
          const block = event.content_block;
          if (block?.type === 'tool_use') {
            const index = blockIndexToTool.size;
            blockIndexToTool.set(event.index, index);
            yield { type: 'tool_start', index, id: block.id ?? `call_${index}`, name: block.name ?? '' };
          }
          break;
        }
        case 'content_block_delta': {
          const delta = event.delta;
          if (delta?.type === 'text_delta' && delta.text) {
            yield { type: 'text', text: delta.text };
          } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            const index = blockIndexToTool.get(event.index) ?? 0;
            if (delta.partial_json) yield { type: 'tool_args', index, args: delta.partial_json };
          }
          break;
        }
        case 'message_delta':
          if (event.delta?.stop_reason) finishReason = event.delta.stop_reason;
          if (event.usage?.output_tokens) completionTokens = event.usage.output_tokens;
          break;
        default:
          break;
      }
    }
    if (promptTokens || completionTokens) {
      yield { type: 'usage', usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens } };
    }
    yield { type: 'finish', reason: mapFinish(finishReason) };
  },

  async listModels(provider, signal) {
    const res = await fetch(joinUrl(provider.base_url, 'v1/models?limit=100'), { headers: headers(provider), signal });
    if (!res.ok) {
      const text = await readErrorBody(res);
      throw new UpstreamError(describeUpstreamError(res.status, text), res.status, isRetryableStatus(res.status));
    }
    const json = (await res.json()) as any;
    return (json?.data ?? []).map((item: any) => ({
      id: String(item?.id ?? ''),
      displayName: item?.display_name ?? item?.id,
    })).filter((item: { id: string }) => item.id.length > 0);
  },

  async probe(provider, signal) {
    await this.listModels(provider, signal);
  },
};
