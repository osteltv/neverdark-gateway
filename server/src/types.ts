export type Role = 'system' | 'user' | 'assistant' | 'tool';

export interface TextPart {
  type: 'text';
  text: string;
}
export interface ImagePart {
  type: 'image_url';
  image_url: { url: string };
}
export type ContentPart = TextPart | ImagePart;

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: Role;
  content: string | ContentPart[] | null;
  name?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolDef {
  type: 'function';
  function: { name: string; description?: string; parameters?: Record<string, unknown> };
}

/** Canonical request shape used internally. Both public API dialects map onto this. */
export interface ChatRequest {
  /** Gateway-internal validation flag, never sent upstream. */
  strictAgent?: boolean;
  automatic?: boolean;
  response_format?: {type:string; [key:string]:unknown};
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  stop?: string | string[];
  stream?: boolean;
  tools?: ToolDef[];
  parallel_tool_calls?: boolean;
  tool_choice?: unknown;
  user?: string;
}

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'content_filter' | 'error';

export interface ChatResult {
  text: string;
  toolCalls: ToolCall[];
  finishReason: FinishReason;
  usage?: Usage;
}

export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_start'; index: number; id: string; name: string }
  | { type: 'tool_args'; index: number; args: string }
  | { type: 'usage'; usage: Usage }
  | { type: 'finish'; reason: FinishReason };

export type ProviderKind = 'openai' | 'anthropic' | 'google';

export interface ProviderRow {
  id: string;
  name: string;
  kind: ProviderKind;
  base_url: string;
  api_key_enc: string | null;
  api_key_hint: string | null;
  enabled: number;
  headers_enc: string | null;
  notes: string | null;
  created_at: number;
  updated_at: number;
  /** Result of the last explicit connection test; null when never tested. */
  last_test_at: number | null;
  last_test_ok: number | null;
  last_test_error: string | null;
}

export interface ModelRow {
  id: string;
  provider_id: string;
  model_id: string;
  display_name: string;
  context_window: number | null;
  input_price: number;
  output_price: number;
  /** 0 when no price is configured, so this model's usage cannot be costed. */
  endpoints?: string;
  chat_features?: string | null;
  discovered_features?: string;
  auto_blocked?: number;
  priced: number;
  enabled: number;
  created_at: number;
}

export interface RouteTarget {
  destination?: string;
  providerId: string;
  model: string;
}

export interface RouteRow {
  id: string;
  alias: string;
  strategy: 'priority' | 'cheapest' | 'fastest' | 'balanced' | 'auto';
  targets: string;
  enabled: number;
  description: string | null;
  created_at: number;
  updated_at: number;
}

export interface AttemptRecord {
  provider: string;
  model: string;
  ok: boolean;
  status?: number;
  latencyMs: number;
  error?: string;
  skipped?: string;
  /** The caller stopped the request; this is not a provider failure. */
  aborted?: boolean;
}

export interface Adapter {
  chat(provider: ProviderRow, req: ChatRequest, signal: AbortSignal): Promise<ChatResult>;
  stream(provider: ProviderRow, req: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent>;
  listModels(
    provider: ProviderRow,
    signal: AbortSignal,
    onSkipped?: () => void,
  ): Promise<{ id: string; chatFeatures?: string[]; autoBlocked?: boolean; displayName?: string; contextWindow?: number; inputPrice?: number; outputPrice?: number }[]>;
  probe(provider: ProviderRow, signal: AbortSignal, model?: string): Promise<void>;
}
