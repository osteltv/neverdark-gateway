export interface Provider {
  id: string;
  name: string;
  kind: 'openai' | 'anthropic' | 'google';
  baseUrl: string;
  enabled: boolean;
  apiKeyHint: string | null;
  hasApiKey: boolean;
  notes: string | null;
  createdAt: number;
  modelCount: number;
  enabledModelCount: number;
}

export interface Model {
  id: string;
  providerId: string;
  modelId: string;
  displayName: string;
  contextWindow: number | null;
  inputPrice: number;
  outputPrice: number;
  /** False when no price is configured, so the figures above are unknown, not zero. */
  priced: boolean;
  enabled: boolean;
}

export interface Circuit {
  target: string;
  state: 'closed' | 'open' | 'half-open';
  failures: number;
  openUntil: number;
  lastError?: string;
}

export interface RouteTargetView {
  providerId: string;
  model: string;
  providerName: string;
  circuit?: Circuit;
}

export interface GatewayRoute {
  id: string;
  alias: string;
  strategy: 'priority' | 'cheapest' | 'fastest' | 'balanced';
  enabled: boolean;
  description: string | null;
  targets: RouteTargetView[];
}

export interface Attempt {
  provider: string;
  model: string;
  ok: boolean;
  status?: number;
  latencyMs: number;
  error?: string;
  skipped?: string;
}

export interface GatewayRequest {
  id: string;
  ts: number;
  keyName: string | null;
  alias: string | null;
  strategy: string | null;
  providerName: string | null;
  model: string | null;
  endpoint: string;
  status: 'success' | 'error';
  httpStatus: number | null;
  error: string | null;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  /** True when the model had no configured price, so costUsd is unknown, not zero. */
  unpriced: boolean;
  latencyMs: number;
  ttftMs: number | null;
  stream: boolean;
  /** A name guessed from the request's user agent. Not the client a key is bound to. */
  clientLabel: string | null;
  attempts: Attempt[];
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  budgetUsd: number;
  spendUsd: number;
  enabled: boolean;
  client: string | null;
  createdAt: number;
  lastUsedAt: number | null;
  requestCount: number;
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: unknown;
}

export interface McpServer {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  status: 'unchecked' | 'connected' | 'error';
  lastError: string | null;
  tools: McpTool[];
  toolCount: number;
  checkedAt: number | null;
  createdAt: number;
}

export interface SeriesPoint {
  t: number;
  requests: number;
  errors: number;
  cost: number;
  latency: number;
  latencySamples: number;
}

export interface Overview {
  range: string;
  totals: {
    requests: number;
    errors: number;
    successRate: number;
    costUsd: number;
    promptTokens: number;
    completionTokens: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    avgTtftMs: number;
  };
  today: { costUsd: number; requests: number };
  series: SeriesPoint[];
  providers: { providerName: string; requests: number; successRate: number; costUsd: number; avgLatencyMs: number }[];
  models: { model: string; providerName: string; requests: number; costUsd: number }[];
  recent: GatewayRequest[];
}

export type ClientStatus = 'tested' | 'documented' | 'unverified';

export interface ClientKey {
  id: string;
  name: string;
  prefix: string;
  budgetUsd: number;
  spendUsd: number;
  enabled: boolean;
  createdAt: number;
  lastUsedAt: number | null;
  requestCount: number;
}

export interface ClientUsage {
  requests: number;
  errors: number;
  costUsd: number;
  promptTokens: number;
  completionTokens: number;
  lastRequestAt: number | null;
}

export interface GatewayClient {
  id: string;
  name: string;
  category: 'coding-agent' | 'sdk' | 'editor';
  flagship: boolean;
  status: ClientStatus;
  summary: string;
  connect: string | null;
  filename: string;
  language: string;
  body: string | null;
  notes: string | null;
  key: ClientKey | null;
  usage: ClientUsage | null;
}

export interface SystemInfo {
  version: string;
  uptimeMs: number;
  baseUrl: string;
  counts: { providers: number; models: number; routes: number; keys: number; requests: number };
  endpoints: { openai: string; models: string; anthropic: string };
  circuits: Circuit[];
}

export interface Preset {
  kind: 'openai' | 'anthropic' | 'google';
  name: string;
  baseUrl: string;
  label: string;
}

export interface PlaygroundReply {
  text: string;
  providerName: string | null;
  model: string | null;
  alias: string | null;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  attempts: Attempt[];
  finishReason: string;
}
