// OpenAI Responses codec (client side). Providers that speak Responses natively get
// the request forwarded unchanged; this is used to serve Responses clients from other providers.
import {
  type Event, type FinishReason, type IRRequest, type IRResponse, type Message, type Part, type Tool, type Usage,
  UnsupportedFeature, imageFromUrl, parseJsonArgs, reportUnknown, textOf,
} from './ir.ts';

const KNOWN = [
  'model', 'instructions', 'input', 'tools', 'tool_choice', 'parallel_tool_calls', 'max_output_tokens', 'temperature',
  'top_p', 'stream', 'text', 'reasoning', 'previous_response_id', 'background', 'conversation',
];

const joinName = (name: string, namespace?: string) => (namespace ? `${namespace}__${name}` : name);

function contentParts(content: any): Part[] {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return (content ?? []).map((c: any): Part => {
    if (c.type === 'input_text' || c.type === 'output_text' || c.type === 'text') return { type: 'text', text: c.text };
    if (c.type === 'refusal') return { type: 'text', text: c.refusal };
    if (c.type === 'input_image' && c.image_url) return imageFromUrl(c.image_url, c.detail);
    throw new UnsupportedFeature(`content "${c.type}" needs a provider with native Responses support`);
  });
}

export function parseRequest(body: any, adaptations: string[]): IRRequest {
  for (const k of ['previous_response_id', 'background', 'conversation']) {
    if (body[k]) throw new UnsupportedFeature(`"${k}" needs a provider with native Responses support (send the full input instead)`);
  }
  reportUnknown(body, KNOWN, adaptations);
  const system: string[] = body.instructions ? [body.instructions] : [];
  const messages: Message[] = [];
  const push = (role: 'user' | 'assistant', parts: Part[]) => {
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else messages.push({ role, parts });
  };
  const input = typeof body.input === 'string' ? [{ role: 'user', content: body.input }] : (body.input ?? []);
  for (const item of input) {
    switch (item.type ?? 'message') {
      case 'message':
        if (item.role === 'system' || item.role === 'developer') system.push(textOf(contentParts(item.content)));
        else push(item.role, contentParts(item.content));
        break;
      case 'function_call':
        push('assistant', [{ type: 'tool_call', id: item.call_id, name: joinName(item.name, item.namespace), args: item.arguments }]);
        break;
      case 'custom_tool_call':
        push('assistant', [{ type: 'tool_call', id: item.call_id, name: joinName(item.name, item.namespace), args: JSON.stringify({ input: item.input }) }]);
        break;
      case 'function_call_output':
      case 'custom_tool_call_output':
        push('user', [{ type: 'tool_result', id: item.call_id, content: contentParts(item.output) }]);
        break;
      case 'reasoning':
        if (!adaptations.includes('earlier reasoning items not forwarded')) adaptations.push('earlier reasoning items not forwarded');
        break;
      default:
        throw new UnsupportedFeature(`input item "${item.type}" needs a provider with native Responses support`);
    }
  }
  const tools: Tool[] = [];
  const addTool = (t: any, namespace?: string) => {
    if (t.type === 'function') {
      tools.push({
        name: joinName(t.name, namespace), namespace, description: t.description,
        schema: t.parameters ?? { type: 'object', properties: {} }, strict: t.strict,
      });
    } else if (t.type === 'custom') {
      tools.push({
        name: joinName(t.name, namespace), namespace, custom: true,
        description: [t.description, t.format?.definition && `Input format (${t.format.syntax}):\n${t.format.definition}`].filter(Boolean).join('\n\n'),
        schema: { type: 'object', properties: { input: { type: 'string', description: 'Raw tool input' } }, required: ['input'] },
      });
    } else if (t.type === 'namespace') {
      for (const inner of t.tools ?? []) addTool(inner, t.name);
    } else {
      // Hosted tools (web search, image generation, ...) run inside OpenAI only.
      adaptations.push(`hosted tool "${t.type}" unavailable on this provider`);
    }
  };
  for (const t of body.tools ?? []) addTool(t);
  const tc = body.tool_choice;
  if (tc && typeof tc === 'object' && !['function', 'custom'].includes(tc.type)) {
    throw new UnsupportedFeature(`tool_choice "${tc.type}" needs a provider with native Responses support`);
  }
  const format = body.text?.format;
  return {
    model: body.model,
    system,
    messages,
    tools,
    toolChoice: typeof tc === 'string' ? (tc as any) : tc ? { name: joinName(tc.name, tc.namespace) } : undefined,
    parallelToolCalls: body.parallel_tool_calls,
    maxTokens: body.max_output_tokens ?? undefined,
    temperature: body.temperature ?? undefined,
    topP: body.top_p ?? undefined,
    stream: !!body.stream,
    responseFormat:
      format?.type === 'json_schema' ? { type: 'json_schema', name: format.name, schema: format.schema, strict: format.strict }
      : format?.type === 'json_object' ? { type: 'json_object' }
      : undefined,
    reasoningEffort: body.reasoning?.effort ?? undefined,
  };
}

function usageOut(u: Usage) {
  return {
    input_tokens: u.input ?? 0,
    input_tokens_details: { cached_tokens: u.cacheRead ?? 0 },
    output_tokens: u.output ?? 0,
    output_tokens_details: { reasoning_tokens: u.reasoning ?? 0 },
    total_tokens: (u.input ?? 0) + (u.output ?? 0),
  };
}

const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;

function customInput(args: string): string {
  const parsed = parseJsonArgs(args) as any;
  return typeof parsed?.input === 'string' ? parsed.input : args;
}

function toolItem(id: string, callId: string, name: string, args: string, tools: Tool[], status: string) {
  const tool = tools.find((t) => t.name === name);
  const bare = tool?.namespace ? name.slice(tool.namespace.length + 2) : name;
  const ns = tool?.namespace ? { namespace: tool.namespace } : {};
  return tool?.custom
    ? { id, type: 'custom_tool_call', status, call_id: callId, name: bare, input: status === 'completed' ? customInput(args) : '', ...ns }
    : { id, type: 'function_call', status, call_id: callId, name: bare, arguments: args, ...ns };
}

function envelope(id: string, model: string, status: string, output: any[], usage?: Usage) {
  return {
    id, object: 'response', created_at: Math.floor(Date.now() / 1000), model, status, output,
    ...(status === 'incomplete' ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
    ...(usage && (usage.input !== undefined || usage.output !== undefined) ? { usage: usageOut(usage) } : {}),
  };
}

export function formatResponse(r: IRResponse, ir: IRRequest) {
  const output = r.parts.map((p) => {
    if (p.type === 'text') {
      return { id: newId('msg'), type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: p.text, annotations: [] }] };
    }
    if (p.type === 'thinking') return { id: newId('rs'), type: 'reasoning', summary: [{ type: 'summary_text', text: p.text }] };
    const c = p as Extract<Part, { type: 'tool_call' }>;
    return toolItem(newId('fc'), c.id, c.name, c.args, ir.tools, 'completed');
  });
  return envelope(newId('resp'), r.model, r.finish === 'length' ? 'incomplete' : 'completed', output, r.usage);
}

type Open =
  | { kind: 'text' | 'reasoning'; id: string; text: string }
  | { kind: 'tool'; id: string; tool: number; callId: string; name: string; args: string };

export function streamFormatter(model: string, ir: IRRequest) {
  const id = newId('resp');
  let seq = 0;
  let open: Open | undefined;
  let finish: FinishReason = 'stop';
  let usage: Usage = {};
  let lateArgs = false;
  const output: any[] = [];
  const frame = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`;

  const close = (): string => {
    if (!open) return '';
    const o = open;
    open = undefined;
    const output_index = output.length;
    let out = '';
    let item: any;
    if (o.kind === 'text') {
      const part = { type: 'output_text', text: o.text, annotations: [] };
      const at = { item_id: o.id, output_index, content_index: 0 };
      out += frame('response.output_text.done', { ...at, text: o.text }) + frame('response.content_part.done', { ...at, part });
      item = { id: o.id, type: 'message', role: 'assistant', status: 'completed', content: [part] };
    } else if (o.kind === 'reasoning') {
      const at = { item_id: o.id, output_index, summary_index: 0 };
      const part = { type: 'summary_text', text: o.text };
      out += frame('response.reasoning_summary_text.done', { ...at, text: o.text }) + frame('response.reasoning_summary_part.done', { ...at, part });
      item = { id: o.id, type: 'reasoning', summary: [part] };
    } else {
      const call = o as Extract<Open, { kind: 'tool' }>;
      item = toolItem(call.id, call.callId, call.name, call.args, ir.tools, 'completed');
      const at = { item_id: o.id, output_index };
      if (item.type === 'custom_tool_call') {
        out += frame('response.custom_tool_call_input.delta', { ...at, delta: item.input });
        out += frame('response.custom_tool_call_input.done', { ...at, input: item.input });
      } else {
        out += frame('response.function_call_arguments.done', { ...at, arguments: call.args });
      }
    }
    output.push(item);
    return out + frame('response.output_item.done', { output_index, item });
  };

  const beginText = (kind: 'text' | 'reasoning'): string => {
    let out = close();
    const itemId = newId(kind === 'text' ? 'msg' : 'rs');
    open = { kind, id: itemId, text: '' };
    const output_index = output.length;
    if (kind === 'text') {
      out += frame('response.output_item.added', { output_index, item: { id: itemId, type: 'message', role: 'assistant', status: 'in_progress', content: [] } });
      out += frame('response.content_part.added', { item_id: itemId, output_index, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
    } else {
      out += frame('response.output_item.added', { output_index, item: { id: itemId, type: 'reasoning', summary: [] } });
      out += frame('response.reasoning_summary_part.added', { item_id: itemId, output_index, summary_index: 0, part: { type: 'summary_text', text: '' } });
    }
    return out;
  };

  return {
    start: () =>
      frame('response.created', { response: envelope(id, model, 'in_progress', []) }) +
      frame('response.in_progress', { response: envelope(id, model, 'in_progress', []) }),
    event(e: Event): string {
      switch (e.type) {
        case 'text':
        case 'thinking': {
          const kind = e.type === 'text' ? 'text' : 'reasoning';
          let out = open?.kind === kind ? '' : beginText(kind);
          const o = open as Extract<Open, { text: string }>;
          o.text += e.text;
          const at = { item_id: o.id, output_index: output.length };
          out += kind === 'text'
            ? frame('response.output_text.delta', { ...at, content_index: 0, delta: e.text })
            : frame('response.reasoning_summary_text.delta', { ...at, summary_index: 0, delta: e.text });
          return out;
        }
        case 'tool_start': {
          const out = close();
          open = { kind: 'tool', id: newId('fc'), tool: e.index, callId: e.id, name: e.name, args: '' };
          return out + frame('response.output_item.added', { output_index: output.length, item: toolItem(open.id, e.id, e.name, '', ir.tools, 'in_progress') });
        }
        case 'tool_args': {
          if (open?.kind !== 'tool' || open.tool !== e.index) {
            lateArgs = true;
            return '';
          }
          open.args += e.delta;
          if (ir.tools.find((t) => t.name === (open as any).name)?.custom) return '';
          return frame('response.function_call_arguments.delta', { item_id: open.id, output_index: output.length, delta: e.delta });
        }
        case 'finish':
          finish = e.reason;
          return '';
        case 'usage':
          usage = { ...usage, ...e.usage };
          return '';
        case 'error':
          return frame('response.failed', { response: { ...envelope(id, model, 'failed', output), error: { code: 'server_error', message: e.message } } });
        default:
          return '';
      }
    },
    end(failed: boolean) {
      if (failed) return '';
      const out = close();
      if (lateArgs) {
        return out + frame('response.failed', { response: { ...envelope(id, model, 'failed', output), error: { code: 'server_error', message: 'provider interleaved tool call arguments' } } });
      }
      const status = finish === 'length' ? 'incomplete' : 'completed';
      return out + frame(`response.${status}`, { response: envelope(id, model, status, output, usage) });
    },
  };
}
