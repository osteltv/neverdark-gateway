import type { Protocol } from '../protocols/ir.ts';
import type { Quirks } from '../protocols/chat.ts';

export const CONFIG_VERSION = 1;

export type ProviderConfig = {
  type: 'openai' | 'anthropic';
  preset?: string;
  baseUrl: string;
  /** Name of a secret in the vault, or `env:VARIABLE`. */
  keyRef?: string;
  /** Runs on this machine or network you control: allowed under local-only privacy. */
  local?: boolean;
  protocols?: Protocol[];
  quirks?: Quirks;
  headers?: Record<string, string>;
  enabled?: boolean;
};

export type Capabilities = { tools?: boolean; vision?: boolean; json?: boolean; reasoning?: boolean };
export type Pricing = { inputPerMTok: number; outputPerMTok: number; cacheReadPerMTok?: number; cacheWritePerMTok?: number };
export type ModelConfig = { contextWindow?: number; maxOutput?: number; capabilities?: Capabilities; pricing?: Pricing };

export type Strategy = 'priority' | 'cheapest' | 'fastest' | 'round-robin';
export type RouteConfig = {
  /** `provider/model` references, in preference order. */
  targets: string[];
  strategy?: Strategy;
  privacy?: 'any' | 'local-only';
  maxInputPerMTok?: number;
  maxOutputPerMTok?: number;
};

export type Budget = {
  /** `global`, `token:<name>` or `provider:<id>` */
  scope: string;
  period: 'day' | 'month';
  usd?: number;
  tokens?: number;
  /** Let models with unknown price run although their cost cannot be counted. */
  allowUnknownPrice?: boolean;
};

export type McpServerConfig = {
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  cwd?: string;
  /** Values may be `secret:NAME` to read from the vault. */
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
  allow?: string[];
  deny?: string[];
  /** `true` or a list of tool names that need approval in the app before running. */
  requireApproval?: boolean | string[];
};

export type Config = {
  version: number;
  server: { host: string; port: number; allowedHosts: string[]; tls?: { cert: string; key: string; clientCa?: string } };
  providers: Record<string, ProviderConfig>;
  models: Record<string, ModelConfig>;
  routes: Record<string, RouteConfig>;
  /** Explicit name mapping, e.g. `claude-*` to a route. A trailing `*` matches any suffix. */
  aliases: Record<string, string>;
  retry: { maxRetries: number; baseDelayMs: number };
  breaker: { failures: number; cooldownMs: number };
  timeouts: { firstByteMs: number; idleMs: number };
  privacy: { mode: 'any' | 'local-only'; redactPii: boolean };
  logging: { content: boolean; retentionDays: number };
  tools: { allow: string[]; deny: string[] };
  budgets: Budget[];
  mcp: { servers: Record<string, McpServerConfig> };
};

export function defaultConfig(): Config {
  return {
    version: CONFIG_VERSION,
    server: { host: '127.0.0.1', port: 8787, allowedHosts: [] },
    providers: {},
    models: {},
    routes: {},
    aliases: {},
    retry: { maxRetries: 2, baseDelayMs: 500 },
    breaker: { failures: 5, cooldownMs: 30_000 },
    timeouts: { firstByteMs: 120_000, idleMs: 300_000 },
    privacy: { mode: 'any', redactPii: false },
    logging: { content: false, retentionDays: 90 },
    tools: { allow: [], deny: [] },
    budgets: [],
    mcp: { servers: {} },
  };
}

const ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Returns human readable problems; an empty list means the config is valid. */
export function validateConfig(c: any): string[] {
  const errors: string[] = [];
  const err = (path: string, message: string) => errors.push(`${path}: ${message}`);
  if (!isObj(c)) return ['config: must be a JSON object'];
  if (c.version !== CONFIG_VERSION) err('version', `expected ${CONFIG_VERSION}, got ${c.version}`);
  const defaults = defaultConfig() as unknown as Record<string, unknown>;
  for (const key of Object.keys(c)) if (!(key in defaults)) err(key, 'unknown setting');
  for (const [key, def] of Object.entries(defaults)) {
    if (key === 'version') continue;
    if (Array.isArray(def) ? !Array.isArray(c[key]) : !isObj(c[key])) err(key, `must be ${Array.isArray(def) ? 'an array' : 'an object'}`);
  }
  if (errors.length) return errors;

  if (!Number.isInteger(c.server.port) || c.server.port < 0 || c.server.port > 65535) err('server.port', 'must be 0-65535');
  if (typeof c.server.host !== 'string') err('server.host', 'must be a string');
  if (!Array.isArray(c.server.allowedHosts)) err('server.allowedHosts', 'must be an array');

  for (const [id, p] of Object.entries<any>(c.providers)) {
    const at = `providers.${id}`;
    if (!ID.test(id)) err(at, 'id may contain letters, digits, ".", "_" and "-"');
    if (!['openai', 'anthropic'].includes(p.type)) err(`${at}.type`, 'must be "openai" or "anthropic"');
    if (!/^https?:\/\/.+/.test(p.baseUrl ?? '')) err(`${at}.baseUrl`, 'must be an http(s) URL');
    if (String(p.baseUrl).includes('{')) err(`${at}.baseUrl`, 'replace the {placeholder} with your value');
    if ('apiKey' in p || 'key' in p) err(at, 'keys do not belong in the config; use `gateway provider set-key`');
  }
  const checkTarget = (at: string, ref: unknown) => {
    const provider = typeof ref === 'string' ? ref.slice(0, ref.indexOf('/')) : '';
    if (!provider || !c.providers[provider]) err(at, `"${ref}" must be provider/model with a configured provider`);
  };
  for (const [name, r] of Object.entries<any>(c.routes)) {
    const at = `routes.${name}`;
    if (name.includes('/')) err(at, 'route names cannot contain "/"');
    if (!Array.isArray(r.targets) || !r.targets.length) err(`${at}.targets`, 'needs at least one target');
    else r.targets.forEach((t: unknown, i: number) => checkTarget(`${at}.targets[${i}]`, t));
    if (r.strategy && !['priority', 'cheapest', 'fastest', 'round-robin'].includes(r.strategy)) err(`${at}.strategy`, 'unknown strategy');
    if (r.privacy && !['any', 'local-only'].includes(r.privacy)) err(`${at}.privacy`, 'must be "any" or "local-only"');
  }
  for (const [pattern, target] of Object.entries(c.aliases)) {
    if (!c.routes[target as string]) checkTarget(`aliases.${pattern}`, target);
  }
  for (const [ref, m] of Object.entries<any>(c.models)) {
    const p = m.pricing;
    if (p && !(p.inputPerMTok >= 0 && p.outputPerMTok >= 0)) err(`models.${ref}.pricing`, 'needs inputPerMTok and outputPerMTok >= 0');
  }
  if (!['any', 'local-only'].includes(c.privacy.mode)) err('privacy.mode', 'must be "any" or "local-only"');
  c.budgets.forEach((b: any, i: number) => {
    if (!/^(global|token:.+|provider:.+)$/.test(b.scope ?? '')) err(`budgets[${i}].scope`, 'must be global, token:<name> or provider:<id>');
    if (!['day', 'month'].includes(b.period)) err(`budgets[${i}].period`, 'must be "day" or "month"');
    if (!(b.usd > 0) && !(b.tokens > 0)) err(`budgets[${i}]`, 'needs a positive usd or tokens limit');
  });
  for (const [name, s] of Object.entries<any>(c.mcp.servers ?? {})) {
    const at = `mcp.servers.${name}`;
    if (!/^[a-zA-Z0-9-]+$/.test(name)) err(at, 'name may contain letters, digits and "-"');
    if (!['stdio', 'http', 'sse'].includes(s.transport)) err(`${at}.transport`, 'must be stdio, http or sse');
    else if (s.transport === 'stdio' ? !s.command : !s.url) err(at, s.transport === 'stdio' ? 'needs "command"' : 'needs "url"');
  }
  return errors;
}
