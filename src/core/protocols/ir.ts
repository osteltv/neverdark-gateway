// Canonical representation used only when the client protocol and the provider
// protocol differ. Same-protocol traffic is forwarded as-is (see server/inference.ts).

export type Protocol = 'chat' | 'responses' | 'anthropic';

export type Part =
  | { type: 'text'; text: string }
  | { type: 'image'; mediaType?: string; data?: string; url?: string; detail?: string }
  | { type: 'tool_call'; id: string; name: string; args: string; custom?: boolean; extra?: unknown }
  | { type: 'tool_result'; id: string; content: Part[]; isError?: boolean; custom?: boolean }
  | { type: 'thinking'; text: string; signature?: string; redacted?: string };

export type Message = { role: 'user' | 'assistant'; parts: Part[] };

export type Tool = {
  name: string;
  description?: string;
  schema: Record<string, unknown>;
  strict?: boolean;
  /** Free-form (non-JSON) input tool, as used by Codex `apply_patch`. */
  custom?: boolean;
  namespace?: string;
};

export type ToolChoice = 'auto' | 'none' | 'required' | { name: string };

export type IRRequest = {
  model: string;
  system: string[];
  messages: Message[];
  tools: Tool[];
  toolChoice?: ToolChoice;
  parallelToolCalls?: boolean;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  stop?: string[];
  stream: boolean;
  includeUsage?: boolean;
  responseFormat?: { type: 'json_object' } | { type: 'json_schema'; name: string; schema: unknown; strict?: boolean };
  reasoningEffort?: string;
  thinkingBudget?: number;
};

export type Usage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; reasoning?: number; costUsd?: number };

export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'content_filter';

export type Event =
  | { type: 'meta'; id?: string; model?: string }
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'signature'; signature: string }
  | { type: 'redacted_thinking'; data: string }
  | { type: 'tool_start'; index: number; id: string; name: string; extra?: unknown }
  | { type: 'tool_args'; index: number; delta: string }
  | { type: 'finish'; reason: FinishReason }
  | { type: 'usage'; usage: Usage }
  | { type: 'error'; message: string; status?: number };

export type IRResponse = {
  id: string;
  model: string;
  parts: Part[];
  finish: FinishReason;
  usage: Usage;
  error?: string;
};

/** A request feature that cannot be carried to the target protocol without changing its meaning. */
export class UnsupportedFeature extends Error {
  status = 400;
}

export function newCollector(model: string) {
  const res: IRResponse = { id: '', model, parts: [], finish: 'stop', usage: {} };
  const tools = new Map<number, Extract<Part, { type: 'tool_call' }>>();
  return {
    res,
    push(e: Event) {
      const last = res.parts[res.parts.length - 1];
      switch (e.type) {
        case 'meta':
          if (e.id) res.id = e.id;
          break;
        case 'text':
          if (last?.type === 'text') last.text += e.text;
          else res.parts.push({ type: 'text', text: e.text });
          break;
        case 'thinking':
          if (last?.type === 'thinking' && !last.signature) last.text += e.text;
          else res.parts.push({ type: 'thinking', text: e.text });
          break;
        case 'signature':
          if (last?.type === 'thinking') last.signature = (last.signature ?? '') + e.signature;
          break;
        case 'redacted_thinking':
          res.parts.push({ type: 'thinking', text: '', redacted: e.data });
          break;
        case 'tool_start': {
          const part = { type: 'tool_call' as const, id: e.id, name: e.name, args: '', extra: e.extra };
          tools.set(e.index, part);
          res.parts.push(part);
          break;
        }
        case 'tool_args': {
          const t = tools.get(e.index);
          if (t) t.args += e.delta;
          break;
        }
        case 'finish':
          res.finish = e.reason;
          break;
        case 'usage':
          for (const [k, v] of Object.entries(e.usage)) if (v !== undefined) (res.usage as any)[k] = v;
          break;
        case 'error':
          res.error = e.message;
          break;
      }
    },
  };
}

export function parseJsonArgs(args: string): unknown {
  if (!args.trim()) return {};
  try {
    return JSON.parse(args);
  } catch {
    return { __unparsed_arguments: args };
  }
}

export function textOf(parts: Part[]): string {
  return parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
}

export function dataUrl(p: Extract<Part, { type: 'image' }>): string {
  return p.url ?? `data:${p.mediaType ?? 'image/png'};base64,${p.data}`;
}

export function imageFromUrl(url: string, detail?: string): Part {
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  return m ? { type: 'image', mediaType: m[1], data: m[2], detail } : { type: 'image', url, detail };
}

/** Reports request fields that the translation does not carry, so nothing is dropped silently. */
export function reportUnknown(body: Record<string, unknown>, known: string[], adaptations: string[]) {
  for (const key of Object.keys(body)) {
    if (!known.includes(key) && body[key] !== null && body[key] !== undefined) adaptations.push(`not forwarded: ${key}`);
  }
}
