// Anthropic Messages codec.
import {
  type Event, type FinishReason, type IRRequest, type IRResponse, type Message, type Part, type Tool, type Usage,
  UnsupportedFeature, dataUrl, imageFromUrl, parseJsonArgs, reportUnknown, textOf,
} from './ir.ts';

const KNOWN = [
  'model', 'messages', 'system', 'tools', 'tool_choice', 'max_tokens', 'temperature', 'top_p', 'stop_sequences',
  'stream', 'thinking', 'output_config',
];

function parts(content: any, adaptations: string[]): Part[] {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return (content ?? []).map((b: any): Part => {
    if (b.cache_control && !adaptations.includes('prompt cache hints not forwarded')) adaptations.push('prompt cache hints not forwarded');
    switch (b.type) {
      case 'text':
        return { type: 'text', text: b.text };
      case 'image':
        return b.source.type === 'base64'
          ? { type: 'image', mediaType: b.source.media_type, data: b.source.data }
          : imageFromUrl(b.source.url);
      case 'tool_use':
        return { type: 'tool_call', id: b.id, name: b.name, args: JSON.stringify(b.input ?? {}) };
      case 'tool_result':
        return { type: 'tool_result', id: b.tool_use_id, content: parts(b.content ?? '', adaptations), isError: !!b.is_error };
      case 'thinking':
        return { type: 'thinking', text: b.thinking, signature: b.signature || undefined };
      case 'redacted_thinking':
        return { type: 'thinking', text: '', redacted: b.data };
      default:
        throw new UnsupportedFeature(`content block "${b.type}" needs an Anthropic provider`);
    }
  });
}

export function parseRequest(body: any, adaptations: string[]): IRRequest {
  reportUnknown(body, KNOWN, adaptations);
  const system = body.system ? [textOf(parts(body.system, adaptations))] : [];
  const messages: Message[] = [];
  for (const m of body.messages ?? []) {
    if (m.role === 'system') system.push(textOf(parts(m.content, adaptations)));
    else messages.push({ role: m.role, parts: parts(m.content, adaptations) });
  }
  const tools: Tool[] = (body.tools ?? []).map((t: any) => {
    if (t.type && t.type !== 'custom') throw new UnsupportedFeature(`server tool "${t.type}" needs an Anthropic provider`);
    return { name: t.name, description: t.description, schema: t.input_schema, strict: t.strict };
  });
  const tc = body.tool_choice;
  const format = body.output_config?.format;
  return {
    model: body.model,
    system,
    messages,
    tools,
    toolChoice: !tc ? undefined : tc.type === 'any' ? 'required' : tc.type === 'tool' ? { name: tc.name } : tc.type,
    parallelToolCalls: tc?.disable_parallel_tool_use ? false : undefined,
    maxTokens: body.max_tokens,
    temperature: body.temperature,
    topP: body.top_p,
    stop: body.stop_sequences,
    stream: !!body.stream,
    responseFormat: format?.type === 'json_schema' ? { type: 'json_schema', name: 'response', schema: format.schema } : undefined,
    reasoningEffort: undefined,
    thinkingBudget: body.thinking?.type === 'enabled' ? body.thinking.budget_tokens : undefined,
  };
}

const EFFORT_BUDGET: Record<string, number> = { minimal: 1024, low: 2048, medium: 8192, high: 16384, xhigh: 32768 };

function block(p: Part): any {
  switch (p.type) {
    case 'text':
      return { type: 'text', text: p.text };
    case 'image':
      return {
        type: 'image',
        source: p.data ? { type: 'base64', media_type: p.mediaType, data: p.data } : { type: 'url', url: dataUrl(p) },
      };
    case 'tool_call':
      return { type: 'tool_use', id: p.id, name: p.name, input: parseJsonArgs(p.args) };
    case 'tool_result':
      return { type: 'tool_result', tool_use_id: p.id, content: p.content.map(block), ...(p.isError ? { is_error: true } : {}) };
    case 'thinking':
      return p.redacted ? { type: 'redacted_thinking', data: p.redacted } : { type: 'thinking', thinking: p.text, signature: p.signature };
  }
}

export function buildRequest(ir: IRRequest, defaults: { maxOutput?: number }, adaptations: string[]): any {
  if (ir.responseFormat?.type === 'json_object') {
    throw new UnsupportedFeature('response_format json_object has no Anthropic equivalent; use json_schema');
  }
  const messages: any[] = [];
  let unsigned = false;
  let toolHistoryWithoutThinking = false;
  for (const m of ir.messages) {
    const usable = m.parts.filter((p) => {
      if (p.type === 'thinking' && !p.signature && !p.redacted) return (unsigned = true), false;
      return !(p.type === 'text' && !p.text);
    });
    if (m.role === 'assistant' && usable.some((p) => p.type === 'tool_call') && !usable.some((p) => p.type === 'thinking')) {
      toolHistoryWithoutThinking = true;
    }
    if (!usable.length) continue;
    const content = usable.map(block);
    const last = messages[messages.length - 1];
    if (last?.role === m.role) last.content.push(...content);
    else messages.push({ role: m.role, content });
  }
  if (unsigned) adaptations.push('unsigned reasoning text not sent to Anthropic');
  let maxTokens = ir.maxTokens ?? defaults.maxOutput ?? 8192;
  if (!ir.maxTokens) adaptations.push(`max_tokens set to ${maxTokens} (required by Anthropic)`);
  let budget = ir.thinkingBudget ?? (ir.reasoningEffort && ir.reasoningEffort !== 'none' ? EFFORT_BUDGET[ir.reasoningEffort] : undefined);
  if (budget && toolHistoryWithoutThinking) {
    adaptations.push('reasoning disabled: earlier tool calls have no signed thinking');
    budget = undefined;
  }
  if (budget && maxTokens <= budget) maxTokens = budget + 4096;
  const tc = ir.toolChoice;
  const choice = !tc || tc === 'auto' ? { type: 'auto' }
    : tc === 'none' ? { type: 'none' }
    : tc === 'required' ? { type: 'any' }
    : { type: 'tool', name: tc.name };
  return {
    model: ir.model,
    max_tokens: maxTokens,
    messages,
    stream: ir.stream,
    ...(ir.system.length ? { system: ir.system.join('\n\n') } : {}),
    ...(ir.tools.length
      ? {
          tools: ir.tools.map((t) => ({ name: t.name, ...(t.description ? { description: t.description } : {}), input_schema: t.schema })),
          tool_choice: { ...choice, ...(ir.parallelToolCalls === false && choice.type !== 'none' ? { disable_parallel_tool_use: true } : {}) },
        }
      : {}),
    ...(budget ? { thinking: { type: 'enabled', budget_tokens: budget } } : {}),
    ...(!budget && ir.temperature !== undefined ? { temperature: Math.min(ir.temperature, 1) } : {}),
    ...(!budget && ir.topP !== undefined ? { top_p: ir.topP } : {}),
    ...(ir.stop ? { stop_sequences: ir.stop } : {}),
    ...(ir.responseFormat?.type === 'json_schema'
      ? { output_config: { format: { type: 'json_schema', schema: ir.responseFormat.schema } } }
      : {}),
  };
}

const FINISH: Record<string, FinishReason> = {
  end_turn: 'stop', stop_sequence: 'stop', max_tokens: 'length', tool_use: 'tool_calls', refusal: 'content_filter',
  model_context_window_exceeded: 'length',
};

/** Anthropic reports uncached input separately; the canonical `input` is the total prompt. */
export function parseUsage(u: any): Usage {
  const read = u.cache_read_input_tokens ?? undefined;
  const write = u.cache_creation_input_tokens ?? undefined;
  return {
    input: u.input_tokens === undefined ? undefined : u.input_tokens + (read ?? 0) + (write ?? 0),
    output: u.output_tokens,
    cacheRead: read,
    cacheWrite: write,
  };
}

export function streamParser() {
  const tools = new Map<number, number>();
  return (d: any): Event[] => {
    switch (d.type) {
      case 'message_start':
        return [{ type: 'meta', id: d.message.id, model: d.message.model }, { type: 'usage', usage: parseUsage(d.message.usage ?? {}) }];
      case 'content_block_start': {
        const b = d.content_block;
        if (b.type === 'tool_use') {
          const index = tools.size;
          tools.set(d.index, index);
          return [{ type: 'tool_start', index, id: b.id, name: b.name }];
        }
        if (b.type === 'redacted_thinking') return [{ type: 'redacted_thinking', data: b.data }];
        if (b.type === 'text' && b.text) return [{ type: 'text', text: b.text }];
        return [];
      }
      case 'content_block_delta':
        if (d.delta.type === 'text_delta') return [{ type: 'text', text: d.delta.text }];
        if (d.delta.type === 'thinking_delta') return [{ type: 'thinking', text: d.delta.thinking }];
        if (d.delta.type === 'signature_delta') return [{ type: 'signature', signature: d.delta.signature }];
        if (d.delta.type === 'input_json_delta' && d.delta.partial_json) {
          return [{ type: 'tool_args', index: tools.get(d.index)!, delta: d.delta.partial_json }];
        }
        return [];
      case 'message_delta': {
        const out: Event[] = [];
        if (d.delta?.stop_reason) out.push({ type: 'finish', reason: FINISH[d.delta.stop_reason] ?? 'stop' });
        if (d.usage) {
          const u = parseUsage(d.usage);
          // Later deltas repeat only output tokens unless input is included.
          out.push({ type: 'usage', usage: d.usage.input_tokens === undefined ? { output: u.output } : u });
        }
        return out;
      }
      case 'error':
        return [{ type: 'error', message: d.error?.message ?? 'upstream error', status: d.error?.type === 'overloaded_error' ? 529 : undefined }];
      default:
        return [];
    }
  };
}

export function parseResponse(json: any): Event[] {
  const parse = streamParser();
  const out = parse({ type: 'message_start', message: json });
  for (const [index, b] of (json.content ?? []).entries()) {
    if (b.type === 'thinking') {
      out.push({ type: 'thinking', text: b.thinking });
      if (b.signature) out.push({ type: 'signature', signature: b.signature });
      continue;
    }
    out.push(...parse({ type: 'content_block_start', index, content_block: b }));
    if (b.type === 'tool_use') {
      out.push(...parse({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } }));
    }
  }
  out.push(...parse({ type: 'message_delta', delta: { stop_reason: json.stop_reason } }));
  return out;
}

const STOP: Record<FinishReason, string> = { stop: 'end_turn', length: 'max_tokens', tool_calls: 'tool_use', content_filter: 'refusal' };

function usageOut(u: Usage) {
  return {
    input_tokens: Math.max(0, (u.input ?? 0) - (u.cacheRead ?? 0) - (u.cacheWrite ?? 0)),
    output_tokens: u.output ?? 0,
    ...(u.cacheRead !== undefined ? { cache_read_input_tokens: u.cacheRead } : {}),
    ...(u.cacheWrite !== undefined ? { cache_creation_input_tokens: u.cacheWrite } : {}),
  };
}

export function formatResponse(r: IRResponse) {
  return {
    id: r.id?.startsWith('msg_') ? r.id : `msg_${crypto.randomUUID().replaceAll('-', '')}`,
    type: 'message',
    role: 'assistant',
    model: r.model,
    content: r.parts.map((p) => (p.type === 'thinking' && !p.redacted ? { type: 'thinking', thinking: p.text, signature: p.signature ?? '' } : block(p))),
    stop_reason: STOP[r.finish],
    stop_sequence: null,
    usage: usageOut(r.usage),
  };
}

const frame = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

export function streamFormatter(model: string) {
  let index = -1;
  let open: { kind: 'text' | 'thinking' | 'tool'; tool?: number } | undefined;
  let finish: FinishReason = 'stop';
  let usage: Usage = {};
  // Anthropic blocks are sequential; arguments for a tool whose block is closed are sent in a final block.
  const tools = new Map<number, { id: string; name: string; late: string }>();
  const close = () => {
    if (!open) return '';
    open = undefined;
    return frame('content_block_stop', { index });
  };
  const begin = (kind: 'text' | 'thinking' | 'tool', content_block: object, tool?: number) => {
    const out = close();
    open = { kind, tool };
    return out + frame('content_block_start', { index: ++index, content_block });
  };
  const delta = (d: object) => frame('content_block_delta', { index, delta: d });
  return {
    start: () =>
      frame('message_start', {
        message: {
          id: `msg_${crypto.randomUUID().replaceAll('-', '')}`, type: 'message', role: 'assistant', model, content: [],
          stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 },
        },
      }),
    event(e: Event): string {
      switch (e.type) {
        case 'text':
          return (open?.kind === 'text' ? '' : begin('text', { type: 'text', text: '' })) + delta({ type: 'text_delta', text: e.text });
        case 'thinking':
          return (
            (open?.kind === 'thinking' ? '' : begin('thinking', { type: 'thinking', thinking: '', signature: '' })) +
            delta({ type: 'thinking_delta', thinking: e.text })
          );
        case 'signature':
          return open?.kind === 'thinking' ? delta({ type: 'signature_delta', signature: e.signature }) : '';
        case 'redacted_thinking':
          return begin('thinking', { type: 'redacted_thinking', data: e.data }) + close();
        case 'tool_start':
          tools.set(e.index, { id: e.id, name: e.name, late: '' });
          return begin('tool', { type: 'tool_use', id: e.id, name: e.name, input: {} }, e.index);
        case 'tool_args':
          if (open?.kind === 'tool' && open.tool === e.index) return delta({ type: 'input_json_delta', partial_json: e.delta });
          if (tools.has(e.index)) tools.get(e.index)!.late += e.delta;
          return '';
        case 'finish':
          finish = e.reason;
          return '';
        case 'usage':
          usage = { ...usage, ...e.usage };
          return '';
        case 'error':
          return frame('error', { error: { type: 'api_error', message: e.message } });
        default:
          return '';
      }
    },
    end(failed: boolean) {
      if (failed) return '';
      let out = close();
      if ([...tools.values()].some((t) => t.late)) {
        // Interleaved parallel tool arguments cannot be represented as sequential blocks.
        return out + frame('error', { error: { type: 'api_error', message: 'provider interleaved tool call arguments' } });
      }
      out += frame('message_delta', { delta: { stop_reason: STOP[finish], stop_sequence: null }, usage: usageOut(usage) });
      return out + frame('message_stop', {});
    },
  };
}
