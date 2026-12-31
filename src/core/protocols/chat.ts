// OpenAI Chat Completions codec.
import {
  type Event, type FinishReason, type IRRequest, type IRResponse, type Message, type Part, type Tool, type Usage,
  UnsupportedFeature, dataUrl, imageFromUrl, reportUnknown, textOf,
} from './ir.ts';

export type Quirks = {
  /** Send `max_completion_tokens` instead of `max_tokens` (OpenAI). */
  maxCompletionTokens?: boolean;
  /** Provider rejects `stream_options`. */
  noStreamUsage?: boolean;
  /** Provider round-trips `reasoning_content` on assistant messages (DeepSeek). */
  reasoningContent?: boolean;
};

const KNOWN = [
  'model', 'messages', 'tools', 'tool_choice', 'parallel_tool_calls', 'max_tokens', 'max_completion_tokens',
  'temperature', 'top_p', 'stop', 'stream', 'stream_options', 'response_format', 'reasoning_effort', 'n',
];

function userParts(content: any): Part[] {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return (content ?? []).map((c: any): Part => {
    if (c.type === 'text') return { type: 'text', text: c.text };
    if (c.type === 'image_url') return imageFromUrl(c.image_url.url, c.image_url.detail);
    throw new UnsupportedFeature(`content part "${c.type}" cannot be translated for this provider`);
  });
}

export function parseRequest(body: any, adaptations: string[]): IRRequest {
  if ((body.n ?? 1) !== 1) throw new UnsupportedFeature('n > 1 cannot be translated for this provider');
  for (const k of ['logprobs', 'audio', 'modalities', 'prediction', 'functions', 'logit_bias']) {
    if (body[k]) throw new UnsupportedFeature(`"${k}" cannot be translated for this provider`);
  }
  reportUnknown(body, [...KNOWN, 'logprobs'], adaptations);
  const system: string[] = [];
  const messages: Message[] = [];
  const push = (role: 'user' | 'assistant', parts: Part[]) => {
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else messages.push({ role, parts });
  };
  for (const m of body.messages ?? []) {
    if (m.role === 'system' || m.role === 'developer') {
      system.push(typeof m.content === 'string' ? m.content : textOf(userParts(m.content)));
    } else if (m.role === 'user') {
      push('user', userParts(m.content));
    } else if (m.role === 'assistant') {
      const parts: Part[] = [];
      if (m.reasoning_content) parts.push({ type: 'thinking', text: m.reasoning_content });
      if (m.content) parts.push(...userParts(m.content));
      for (const c of m.tool_calls ?? []) {
        parts.push({ type: 'tool_call', id: c.id, name: c.function.name, args: c.function.arguments ?? '', extra: c.extra_content });
      }
      push('assistant', parts);
    } else if (m.role === 'tool') {
      push('user', [{ type: 'tool_result', id: m.tool_call_id, content: userParts(m.content) }]);
    } else {
      throw new UnsupportedFeature(`message role "${m.role}" cannot be translated`);
    }
  }
  const tools: Tool[] = (body.tools ?? []).map((t: any) => {
    if (t.type !== 'function') throw new UnsupportedFeature(`tool type "${t.type}" cannot be translated`);
    return {
      name: t.function.name,
      description: t.function.description,
      schema: t.function.parameters ?? { type: 'object', properties: {} },
      strict: t.function.strict,
    };
  });
  const tc = body.tool_choice;
  const rf = body.response_format;
  return {
    model: body.model,
    system,
    messages,
    tools,
    toolChoice: typeof tc === 'string' ? (tc as any) : tc?.function ? { name: tc.function.name } : undefined,
    parallelToolCalls: body.parallel_tool_calls,
    maxTokens: body.max_completion_tokens ?? body.max_tokens ?? undefined,
    temperature: body.temperature ?? undefined,
    topP: body.top_p ?? undefined,
    stop: body.stop ? [body.stop].flat() : undefined,
    stream: !!body.stream,
    includeUsage: !!body.stream_options?.include_usage,
    responseFormat:
      rf?.type === 'json_schema' ? { type: 'json_schema', ...rf.json_schema }
      : rf?.type === 'json_object' ? { type: 'json_object' }
      : undefined,
    reasoningEffort: body.reasoning_effort ?? undefined,
  };
}

function toolCall(p: Extract<Part, { type: 'tool_call' }>) {
  return {
    id: p.id,
    type: 'function',
    function: { name: p.name, arguments: p.args || '{}' },
    ...(p.extra ? { extra_content: p.extra } : {}),
  };
}

export function buildRequest(ir: IRRequest, quirks: Quirks, adaptations: string[]): any {
  const messages: any[] = [];
  if (ir.system.length) messages.push({ role: 'system', content: ir.system.join('\n\n') });
  for (const m of ir.messages) {
    if (m.role === 'assistant') {
      const text = textOf(m.parts);
      const calls = m.parts.filter((p) => p.type === 'tool_call');
      const thinking = m.parts.map((p) => (p.type === 'thinking' ? p.text : '')).join('');
      if (thinking && !quirks.reasoningContent) adaptations.push('earlier reasoning text not sent to this provider');
      if (!text && !calls.length && !thinking) continue;
      messages.push({
        role: 'assistant',
        content: text || null,
        ...(thinking && quirks.reasoningContent ? { reasoning_content: thinking } : {}),
        ...(calls.length ? { tool_calls: calls.map(toolCall) } : {}),
      });
      continue;
    }
    const rest: Part[] = [];
    const movedImages: Part[] = [];
    for (const p of m.parts) {
      if (p.type !== 'tool_result') {
        rest.push(p);
        continue;
      }
      movedImages.push(...p.content.filter((c) => c.type === 'image'));
      const text = textOf(p.content);
      messages.push({ role: 'tool', tool_call_id: p.id, content: p.isError ? `Error: ${text}` : text });
    }
    if (movedImages.length) adaptations.push('tool result images moved to a user message');
    const content = [...movedImages, ...rest].map((p) => {
      if (p.type === 'text') return { type: 'text', text: p.text };
      if (p.type === 'image') return { type: 'image_url', image_url: { url: dataUrl(p), ...(p.detail ? { detail: p.detail } : {}) } };
      throw new UnsupportedFeature(`cannot send ${p.type} in a user message`);
    });
    if (content.length) {
      const only = content.length === 1 && content[0].type === 'text';
      messages.push({ role: 'user', content: only ? (content[0] as any).text : content });
    }
  }
  const tc = ir.toolChoice;
  const rf = ir.responseFormat;
  if (ir.thinkingBudget && !ir.reasoningEffort) adaptations.push('thinking budget not supported by this provider');
  return {
    model: ir.model,
    messages,
    stream: ir.stream,
    ...(ir.stream && !quirks.noStreamUsage ? { stream_options: { include_usage: true } } : {}),
    ...(ir.tools.length
      ? {
          tools: ir.tools.map((t) => ({
            type: 'function',
            function: {
              name: t.name,
              ...(t.description ? { description: t.description } : {}),
              parameters: t.schema,
              ...(t.strict ? { strict: true } : {}),
            },
          })),
          ...(tc ? { tool_choice: typeof tc === 'string' ? tc : { type: 'function', function: { name: tc.name } } } : {}),
          ...(ir.parallelToolCalls === false ? { parallel_tool_calls: false } : {}),
        }
      : {}),
    ...(ir.maxTokens ? { [quirks.maxCompletionTokens ? 'max_completion_tokens' : 'max_tokens']: ir.maxTokens } : {}),
    ...(ir.temperature !== undefined ? { temperature: ir.temperature } : {}),
    ...(ir.topP !== undefined ? { top_p: ir.topP } : {}),
    ...(ir.stop ? { stop: ir.stop } : {}),
    ...(rf
      ? {
          response_format:
            rf.type === 'json_object' ? rf : { type: 'json_schema', json_schema: { name: rf.name, schema: rf.schema, strict: rf.strict } },
        }
      : {}),
    ...(ir.reasoningEffort ? { reasoning_effort: ir.reasoningEffort } : {}),
  };
}

export function parseUsage(u: any): Usage {
  return {
    input: u.prompt_tokens,
    output: u.completion_tokens,
    cacheRead: u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens,
    reasoning: u.completion_tokens_details?.reasoning_tokens,
    costUsd: typeof u.cost === 'number' ? u.cost : undefined, // reported by OpenRouter
  };
}

const FINISH: Record<string, FinishReason> = {
  stop: 'stop', length: 'length', tool_calls: 'tool_calls', function_call: 'tool_calls', content_filter: 'content_filter',
};

export function streamParser() {
  let tools = 0;
  const open = new Map<number, { index: number; id: string }>();
  return (data: any): Event[] => {
    const out: Event[] = [];
    if (data.error) return [{ type: 'error', message: data.error.message ?? String(data.error), status: data.error.code }];
    if (data.id) out.push({ type: 'meta', id: data.id, model: data.model });
    const choice = data.choices?.[0];
    const d = choice?.delta ?? choice?.message;
    if (d) {
      const reasoning = d.reasoning_content ?? d.reasoning;
      if (reasoning) out.push({ type: 'thinking', text: reasoning });
      if (d.content) out.push({ type: 'text', text: d.content });
      if (d.refusal) out.push({ type: 'text', text: d.refusal });
      for (const [i, c] of (d.tool_calls ?? []).entries()) {
        const key = c.index ?? i;
        let t = open.get(key);
        if (!t || (c.id && c.id !== t.id)) {
          t = { index: tools++, id: c.id || `call_${crypto.randomUUID().replaceAll('-', '')}` };
          open.set(key, t);
          out.push({ type: 'tool_start', index: t.index, id: t.id, name: c.function?.name ?? '', extra: c.extra_content });
        }
        const args = c.function?.arguments;
        if (args) out.push({ type: 'tool_args', index: t.index, delta: typeof args === 'string' ? args : JSON.stringify(args) });
      }
    }
    if (choice?.finish_reason) {
      const reason = FINISH[choice.finish_reason] ?? 'stop';
      // Some providers report "stop" for tool calls.
      out.push({ type: 'finish', reason: reason === 'stop' && tools ? 'tool_calls' : reason });
    }
    if (data.usage) out.push({ type: 'usage', usage: parseUsage(data.usage) });
    return out;
  };
}

/** A non-streaming completion has the same shape as one large delta. */
export function parseResponse(json: any): Event[] {
  return streamParser()(json);
}

function usageOut(u: Usage) {
  const prompt = u.input ?? 0;
  const completion = u.output ?? 0;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: prompt + completion,
    ...(u.cacheRead !== undefined ? { prompt_tokens_details: { cached_tokens: u.cacheRead } } : {}),
    ...(u.reasoning !== undefined ? { completion_tokens_details: { reasoning_tokens: u.reasoning } } : {}),
  };
}

export function formatResponse(r: IRResponse) {
  const calls = r.parts.filter((p) => p.type === 'tool_call');
  const thinking = r.parts.map((p) => (p.type === 'thinking' ? p.text : '')).join('');
  return {
    id: r.id || `chatcmpl-${crypto.randomUUID()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: r.model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: textOf(r.parts) || null,
          ...(thinking ? { reasoning_content: thinking } : {}),
          ...(calls.length ? { tool_calls: calls.map(toolCall) } : {}),
        },
        finish_reason: r.finish,
      },
    ],
    // Omitted rather than reported as zero when the provider sent no counts.
    ...(hasUsage(r.usage) ? { usage: usageOut(r.usage) } : {}),
  };
}

const hasUsage = (u: Usage) => u.input !== undefined || u.output !== undefined;

export function streamFormatter(model: string, ir: IRRequest) {
  const id = `chatcmpl-${crypto.randomUUID()}`;
  const created = Math.floor(Date.now() / 1000);
  let finish: FinishReason = 'stop';
  let usage: Usage = {};
  const chunk = (delta: any, finish_reason: string | null = null) =>
    `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  return {
    start: () => chunk({ role: 'assistant', content: '' }),
    event(e: Event): string {
      switch (e.type) {
        case 'text':
          return chunk({ content: e.text });
        case 'thinking':
          return chunk({ reasoning_content: e.text });
        case 'tool_start':
          return chunk({
            tool_calls: [{ index: e.index, id: e.id, type: 'function', function: { name: e.name, arguments: '' }, ...(e.extra ? { extra_content: e.extra } : {}) }],
          });
        case 'tool_args':
          return chunk({ tool_calls: [{ index: e.index, function: { arguments: e.delta } }] });
        case 'finish':
          finish = e.reason;
          return '';
        case 'usage':
          usage = { ...usage, ...e.usage };
          return '';
        case 'error':
          return `data: ${JSON.stringify({ error: { message: e.message, type: 'upstream_error' } })}\n\n`;
        default:
          return '';
      }
    },
    end(failed: boolean) {
      if (failed) return '';
      let out = chunk({}, finish);
      if (ir.includeUsage && hasUsage(usage)) {
        out += `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [], usage: usageOut(usage) })}\n\n`;
      }
      return out + 'data: [DONE]\n\n';
    },
  };
}
