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
  latencyMs: number;
  ttftMs: number | null;
  stream: boolean;
  client: string | null;
  attempts: Attempt[];
}

export interface ApiKey {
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

export interface AgentManifestModel {
  id: string;
  source: 'route' | 'provider';
  ownedBy: string;
  contextWindow: number | null;
  inputPrice: number;
  outputPrice: number;
}

export interface AgentManifest {
  object: 'agent.manifest';
  schemaVersion: number;
  gateway: { name: string; version: string; baseUrl: string };
  identity: {
    keyName: string;
    agent: string | null;
    budgetUsd: number;
    spendUsd: number;
    remainingUsd: number | null;
    requestCount: number;
  };
  dialects: {
    openai: { baseUrl: string; chatCompletions: string; models: string; auth: string; streaming: boolean; toolCalls: boolean };
    anthropic: { baseUrl: string; messages: string; auth: string; streaming: boolean; toolCalls: boolean };
  };
  routes: { alias: string; strategy: string; description: string | null }[];
  models: AgentManifestModel[];
  tools: { functionCalling: boolean; mcpServers: { name: string; status: string; toolCount: number }[]; mcpToolInvocation: boolean };
  limits: string[];
}

export interface AgentIntegration {
  id: string;
  name: string;
  summary: string;
  provides: string[];
  key: ApiKey | null;
  usage: {
    requests: number;
    errors: number;
    costUsd: number;
    promptTokens: number;
    completionTokens: number;
    lastRequestAt: number | null;
  } | null;
  manifest: AgentManifest;
}

export interface AgentTemplate {
  id: string;
  name: string;
  category: 'coding-agent' | 'sdk' | 'editor';
  verified: boolean;
  summary: string;
  language: string;
  filename: string;
  body: string;
  notes?: string;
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
