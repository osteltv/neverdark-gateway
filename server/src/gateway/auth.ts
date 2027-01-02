import type { FastifyRequest } from 'fastify';
import { db, nowMs } from '../db.ts';
import { sha256 } from '../crypto.ts';
import { ApiError } from '../errors.ts';
import type { AttemptRecord, RouteTarget, Usage } from '../types.ts';
import { estimateCostUsd } from '../pricing.ts';
import { findModel } from '../providers/index.ts';
import { readRateLimit, readRequestLogging } from '../settings.ts';

export interface GatewayIdentity {
  id: string;
  name: string;
  /** Optional label naming the client this key was issued to. */
  client: string | null;
  budgetUsd: number;
  spendUsd: number;
  requestCount: number;
  hold?: string;
}

interface ApiKeyRow {
  id: string;
  name: string;
  key_hash: string;
  key_prefix: string;
  budget_usd: number;
  spend_usd: number;
  enabled: number;
  created_at: number;
  last_used_at: number | null;
  request_count: number;
  client: string | null;
}

function bearer(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  const xApiKey = request.headers['x-api-key'];
  if (typeof xApiKey === 'string' && xApiKey.trim()) return xApiKey.trim();
  return null;
}

export function authenticateGateway(request: FastifyRequest): GatewayIdentity {
  const token = bearer(request);
  if (!token) {
    throw new ApiError(401, 'invalid_api_key', 'Missing API key. Send it as `Authorization: Bearer <key>` or `x-api-key`.');
  }
  const row = db.prepare('SELECT * FROM api_keys WHERE key_hash = ?').get(sha256(token)) as ApiKeyRow | undefined;
  if (!row || !row.enabled) {
    throw new ApiError(401, 'invalid_api_key', 'Invalid or disabled API key.');
  }
  // Only this read-only credential check may inspect an exhausted client key.
  // Chat and discovery retain their normal spend gate and all paths count against RPM.
  const setupOnly=request.method==='POST' && request.routeOptions.url==='/v1/gateway/agent/verify';
  if (!setupOnly && row.budget_usd !== -1 && !(row.budget_usd > 0 && row.spend_usd >= 0 && row.spend_usd < row.budget_usd)) {
    const format = (value: number) => (value >= 0.01 ? `$${value.toFixed(2)}` : `$${value.toPrecision(2)}`);
    throw new ApiError(
      402,
      'budget_exceeded',
      `Budget of ${format(row.budget_usd)} reached for key "${row.name}". Raise the budget to continue.`,
    );
  }
  // One atomic counter per key, shared across dialects, processes and restarts.
  const limit = readRateLimit();
  const minute = Math.floor(nowMs() / 60000);
  const counted = db.prepare(
    'INSERT INTO key_rate_windows (key_id, minute, hits) VALUES (?, ?, 1) ' +
    'ON CONFLICT(key_id) DO UPDATE SET minute = excluded.minute, ' +
    'hits = CASE WHEN minute = excluded.minute THEN hits + 1 ELSE 1 END ' +
    'WHERE minute != excluded.minute OR hits < ?',
  ).run(row.id, minute, limit);
  if (!counted.changes) throw new ApiError(429, 'rate_limit_exceeded', 'Key request limit reached. Retry next minute.');
  return {
    id: row.id,
    name: row.name,
    client: row.client ?? null,
    budgetUsd: row.budget_usd,
    spendUsd: row.spend_usd,
    requestCount: row.request_count,
  };
}

/**
 * A key with a spend budget must be able to measure what it spends. Unpriced
 * models are dropped from the resolution and, when nothing priceable is left,
 * the request is refused rather than letting unbudgeted spend through uncounted.
 */
export function requirePriceableTargets(identity: GatewayIdentity, resolution: { targets: RouteTarget[] }): void {
  if (identity.budgetUsd === -1) return;
  const priced = resolution.targets.filter((target) => {
    const model = findModel(target.providerId, target.model);
    return Boolean(model && model.priced);
  });
  if (priced.length === 0) {
    const model = resolution.targets[0]?.model ?? 'this model';
    throw new ApiError(
      402,
      'unpriced_model',
      `Model "${model}" has no configured price, so spend on it cannot be measured against the budget on key "${identity.name}". Set its prices in Providers or remove the budget.`,
    );
  }
  // Bound one completion per target by its published combined context window.
  // Reserve all fallback attempts before sending anything. Missing usage never
  // frees credit automatically, including after process interruption.
  let ceiling = 0;
  for (const target of priced) {
    const model = findModel(target.providerId, target.model)!;
    const price = Math.max(model.input_price,model.output_price);
    const tokens = model.context_window;
    if (!Number.isFinite(price) || price < 0 || (price && (!tokens || !Number.isSafeInteger(tokens) || tokens < 1)))
      throw new ApiError(402,'unknown_cost_bound','A budgeted key requires a known model context window and prices.');
    if (price && tokens) ceiling += tokens / 1_000_000 * price;
  }
  const hold = crypto.randomUUID();
  const reserved = db.prepare(
    'INSERT OR IGNORE INTO budget_holds (key_id,request_id,amount) SELECT id,?,? FROM api_keys ' +
    'WHERE id=? AND enabled=1 AND budget_usd>spend_usd AND spend_usd+?<=budget_usd'
  ).run(hold,ceiling,identity.id,ceiling);
  if (!reserved.changes) throw new ApiError(402,'budget_exceeded',
    'Insufficient budget for the full context or a prior request is unsettled. Check provider usage before resetting spend.');
  identity.hold = hold;
  resolution.targets = priced;
}

export interface RequestLog {
  key: GatewayIdentity | null;
  alias: string | null;
  strategy: string | null;
  providerId?: string;
  providerName?: string;
  model?: string;
  endpoint: string;
  status: 'success' | 'error';
  httpStatus: number;
  error?: string;
  usage?: Usage;
  latencyMs: number;
  ttftMs?: number | null;
  stream: boolean;
  attempts: AttemptRecord[];
  client?: string | null;
}

function clientLabel(request: FastifyRequest): string | null {
  const ua = request.headers['user-agent'];
  if (typeof ua !== 'string') return null;
  if (/claude/i.test(ua)) return 'Claude';
  if (/codex|openai/i.test(ua)) return 'Codex / OpenAI client';
  if (/python/i.test(ua)) return 'Python client';
  if (/node|axios|fetch/i.test(ua)) return 'Node client';
  return ua.slice(0, 60);
}

export function recordRequest(request: FastifyRequest, log: RequestLog): { costUsd: number; id: string } {
  return db.transaction(() => {
    const result = writeRequest(request,log);
    if (log.strategy === 'auto' && log.key?.hold)
      db.prepare('DELETE FROM budget_holds WHERE key_id=? AND request_id=? AND amount=0').run(log.key.id,log.key.hold);
    if (log.key?.hold && log.usage && log.attempts.length === 1 &&
        [log.usage.prompt_tokens,log.usage.completion_tokens].every(n => Number.isSafeInteger(n) && n >= 0) &&
        log.providerId && log.model && findModel(log.providerId,log.model)?.priced)
      db.prepare('DELETE FROM budget_holds WHERE key_id=? AND request_id=?').run(log.key.id,log.key.hold);
    return result;
  }).immediate();
}

function writeRequest(request: FastifyRequest, log: RequestLog) {
  const promptTokens = log.usage?.prompt_tokens ?? 0;
  const completionTokens = log.usage?.completion_tokens ?? 0;
  let costUsd = 0;
  let unpriced = 0;
  if (log.providerId && log.model) {
    const modelRow = findModel(log.providerId, log.model);
    if (modelRow && modelRow.priced) {
      costUsd = estimateCostUsd({ input: modelRow.input_price, output: modelRow.output_price }, promptTokens, completionTokens);
    } else {
      // An unknown price is not a zero price. Recording it as unpriced keeps the
      // request log from claiming spend that was never measured.
      unpriced = 1;
    }
  }

  const requestId = `req_${Math.random().toString(36).slice(2, 12)}`;

  // With request recording switched off, the metadata row is not written, but
  // spend, request count and last use are still accounted on the key: a privacy
  // choice must never turn into unbudgeted paid usage.
  if (!readRequestLogging()) {
    if (log.key) {
      db.prepare('UPDATE api_keys SET spend_usd = spend_usd + ?, request_count = request_count + 1, last_used_at = ? WHERE id = ?').run(
        costUsd,
        nowMs(),
        log.key.id,
      );
    }
    return { costUsd, id: requestId };
  }

  db.prepare(
    `INSERT INTO requests (id, ts, key_id, key_name, client_id, alias, strategy, provider_id, provider_name, model, endpoint, status, http_status,
      error, prompt_tokens, completion_tokens, cost_usd, unpriced, latency_ms, ttft_ms, stream, attempts, client, usage_reported)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    requestId,
    nowMs(),
    log.key?.id ?? null,
    log.key?.name ?? null,
    // Attribution comes from the authenticated key and nothing else. `client`
    // below stays the user-agent guess it always was.
    log.key?.client ?? null,
    log.alias,
    log.strategy,
    log.providerId ?? null,
    log.providerName ?? null,
    log.model ?? null,
    log.endpoint,
    log.status,
    log.httpStatus,
    log.error ?? null,
    promptTokens,
    completionTokens,
    costUsd,
    unpriced,
    log.latencyMs,
    log.ttftMs ?? null,
    log.stream ? 1 : 0,
    JSON.stringify(log.attempts),
    log.client ?? clientLabel(request),
    log.usage ? 1 : 0,
  );

  if (log.key) {
    db.prepare('UPDATE api_keys SET spend_usd = spend_usd + ?, request_count = request_count + 1, last_used_at = ? WHERE id = ?').run(
      costUsd,
      nowMs(),
      log.key.id,
    );
  }
  return { costUsd, id: requestId };
}
