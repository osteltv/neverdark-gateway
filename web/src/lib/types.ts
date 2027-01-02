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
  /** Result of the last explicit connection test; null when never tested. */
  workersAI?: boolean;
  testModels?: string[];
  lastTestOk: boolean | null;
  lastTestAt: number | null;
  lastTestError: string | null;
}

export interface Model {
  chatFeatures?: string[];
  endpoints?: string[];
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

export interface AutoScope { providerId:string; destination:string; model:string }
export interface GatewayRoute {
  scopes?: AutoScope[];
  id: string;
  alias: string;
  strategy: 'priority' | 'cheapest' | 'fastest' | 'balanced' | 'auto';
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
  usageReported: boolean;
  unpriced: boolean;
  latencyMs: number;
  ttftMs: number | null;
  stream: boolean;
  /** A name guessed from the request's user agent. Not the client a key is bound to. */
  clientLabel: string | null;
  /** The client the authenticated key is bound to; null for an unattached key. */
  clientId: string | null;
  /** That client's registered name, when it still has a registration. */
  clientName: string | null;
  attempts: Attempt[];
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  unsettled?: boolean;
  budgetUsd: number | 'unlimited';
  spendUsd: number;
  enabled: boolean;
  client: string | null;
  createdAt: number;
  lastUsedAt: number | null;
  requestCount: number;
}

export interface McpTool {
  executable?: boolean;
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
    missingUsage: number;
    unpriced: number;
    requests: number;
    errors: number;
    /** `null` when there is no request to measure: unknown, not 100%. */
    successRate: number | null;
    costUsd: number;
    promptTokens: number;
    completionTokens: number;
    /** `null` when no sample exists: unknown, not 0 ms. */
    avgLatencyMs: number | null;
    p95LatencyMs: number | null;
    avgTtftMs: number | null;
  };
  today: { costUsd: number; requests: number };
  series: SeriesPoint[];
  providers: {
    providerName: string;
    requests: number;
    successRate: number | null;
    costUsd: number;
    avgLatencyMs: number | null;
  }[];
  models: { model: string; providerName: string; requests: number; costUsd: number }[];
  recent: GatewayRequest[];
}

/**
 * `contract` is a client the operator registered themselves: the gateway's own
 * endpoints are documented and tested, but nothing is claimed about that
 * particular application.
 */
export type ClientStatus = 'tested' | 'documented' | 'unverified' | 'contract';

export interface ClientKey {
  id: string;
  name: string;
  prefix: string;
  budgetUsd: number | 'unlimited';
  spendUsd: number;
  enabled: boolean;
  createdAt: number;
  lastUsedAt: number | null;
  requestCount: number;
}

export interface ClientUsage {
  missingUsage: number;
  missingPrice: number;
  lastSuccessAt: number | null;
  requests: number;
  errors: number;
  costUsd: number;
  promptTokens: number;
  completionTokens: number;
  lastRequestAt: number | null;
}

export interface GatewayClient {
  agentTarget?: string|null;
  detected?: boolean | null;
  responseModels?: string[];
  id: string;
  name: string;
  category: 'coding-agent' | 'sdk' | 'editor' | 'custom';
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

export interface SettingsValues {
  baseUrl: string;
  /** When false, request metadata is not stored; key spend is still accounted. */
  requestLogging: boolean;
  /** Days of request history kept; 0 keeps everything. */
  retentionDays: number;
  sessionTtlHours: number;
  defaultKeyBudgetUsd: number | 'unlimited';
  requestsPerMinute: number;
  backupIntervalHours: number;
  pendingRestore: string | null;
  restoreStatus: string | null;
  lastScheduledBackup: number | null;
  scheduledBackupError: string | null;
  onboardingDismissed: boolean;
  /** Whether the gateway checks the release feed for a newer version by itself. */
  updateAutoCheck: boolean;
  onboardingWizard: {
    step: WizardStepId;
    skipped: WizardStepId[];
    completedAt: number | null;
    dismissedAt: number | null;
  };
}

export interface SettingsLimits {
  retentionMaxDays: number;
  sessionTtlMinHours: number;
  sessionTtlMaxHours: number;
  defaultKeyBudgetMaxUsd: number;
}

export interface RuntimeInfo {
  node: string;
  platform: string;
  arch: string;
  host: string;
  port: number;
  dataDir: string;
  dbPath: string;
  dbBytes: number;
  walBytes: number;
  startedAt: number;
}

export interface BackupEntry {
  name: string;
  bytes: number;
  createdAt: number;
}

export interface Diagnostics {
  version: string;
  node: string;
  platform: string;
  uptimeMs: number;
  startedAt: number;
  database: { path: string; bytes: number; walBytes: number };
  dataDir: string;
  backups: { count: number; bytes: number };
  counts: { providers: number; models: number; routes: number; keys: number; requests: number; sessions: number };
  circuits: Circuit[];
  recentErrors: {
    ts: number;
    endpoint: string;
    providerName: string | null;
    model: string | null;
    httpStatus: number | null;
    error: string | null;
  }[];
  settings: SettingsValues;
}

export type OnboardingStepId = 'administrator' | 'provider' | 'models' | 'route' | 'client' | 'request';

export interface OnboardingStep {
  id: OnboardingStepId;
  done: boolean;
  count: number;
  /** When the evidence behind a completed step happened, if it has a time. */
  at: number | null;
  /** What is still missing, in the operator's words. Null when nothing is. */
  note: string | null;
}

export type WizardStepId =
  | 'welcome'
  | 'administrator'
  | 'provider'
  | 'models'
  | 'route'
  | 'client'
  | 'request'
  | 'complete';

/**
 * The operator's own progress through the guided setup. Completion is never
 * stored here — it is derived from the configuration the gateway holds.
 */
export interface OnboardingWizard {
  step: WizardStepId;
  skipped: WizardStepId[];
  completedAt: number | null;
  dismissedAt: number | null;
  /** The installation already serves traffic or is fully wired. */
  configured: boolean;
  /** Open the wizard by itself on the next dashboard load. */
  autoLaunch: boolean;
  /** Unfinished setup the operator can go back to. */
  resumable: boolean;
}

export interface OnboardingState {
  steps: OnboardingStep[];
  completed: number;
  total: number;
  dismissed: boolean;
  username: string | null;
  wizard: OnboardingWizard;
}

export interface SystemInfo {
  version: string;
  uptimeMs: number;
  baseUrl: string;
  counts: { providers: number; models: number; routes: number; keys: number; requests: number; sessions: number };
  endpoints: { openai: string; models: string; anthropic: string };
  circuits: Circuit[];
  runtime: RuntimeInfo;
  settings: SettingsValues;
  backups: { count: number; bytes: number };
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
