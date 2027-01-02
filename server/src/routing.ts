import { autoTargets, eligible, localProvider, scopeFor, verified } from './autoRouting.ts';
import { db } from './db.ts';
import { ADAPTERS, findModel, getProvider, getProviderByName, listModels, listProviders } from './providers/index.ts';
import type { AttemptRecord, ChatRequest, ChatResult, ModelRow, ProviderRow, RouteRow, RouteTarget, StreamEvent } from './types.ts';
import { UpstreamError, withTimeout } from './providers/http.ts';

export type Strategy = 'priority' | 'cheapest' | 'fastest' | 'balanced' | 'auto';

export interface Resolution {
  requestedModel: string;
  alias: string | null;
  strategy: Strategy;
  targets: RouteTarget[];
}

interface CircuitEntry {
  failures: number;
  openUntil: number;
  lastError?: string;
}

const FAILURE_THRESHOLD = 3;
const COOLDOWN_MS = 30_000;
const circuits = new Map<string, CircuitEntry>();

export function circuitKey(target: RouteTarget): string {
  return `${target.providerId}:${target.model}`;
}

export function circuitStatus(target: RouteTarget): { state: 'closed' | 'open' | 'half-open'; failures: number; openUntil: number; lastError?: string } {
  const entry = circuits.get(circuitKey(target));
  if (!entry) return { state: 'closed', failures: 0, openUntil: 0 };
  if (entry.openUntil && entry.openUntil > Date.now()) {
    return { state: 'open', failures: entry.failures, openUntil: entry.openUntil, lastError: entry.lastError };
  }
  if (entry.openUntil && entry.openUntil <= Date.now()) {
    return { state: 'half-open', failures: entry.failures, openUntil: entry.openUntil, lastError: entry.lastError };
  }
  return { state: 'closed', failures: entry.failures, openUntil: entry.openUntil, lastError: entry.lastError };
}

export function recordSuccess(target: RouteTarget): void {
  circuits.delete(circuitKey(target));
}

export function recordFailure(target: RouteTarget, error: string): void {
  const key = circuitKey(target);
  const entry = circuits.get(key) ?? { failures: 0, openUntil: 0 };
  entry.failures += 1;
  entry.lastError = error.slice(0, 200);
  if (entry.failures >= FAILURE_THRESHOLD) entry.openUntil = Date.now() + COOLDOWN_MS;
  circuits.set(key, entry);
}

export function resetCircuits(): void {
  circuits.clear();
}

export function listCircuits(): { target: string; state: string; failures: number; openUntil: number; lastError?: string }[] {
  return [...circuits.entries()].map(([key]) => {
    const [providerId, ...rest] = key.split(':');
    const status = circuitStatus({ providerId, model: rest.join(':') });
    return { target: key, ...status };
  });
}

interface ObservedMetric {
  avgLatency: number;
  samples: number;
  successRate: number;
}

function observedMetrics(): Map<string, ObservedMetric> {
  const rows = db
    .prepare(
      `SELECT provider_id || ':' || model AS key,
              AVG(latency_ms) AS avg_latency,
              COUNT(*) AS samples,
              SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS successes
       FROM requests
       WHERE ts > ? AND provider_id IS NOT NULL AND model IS NOT NULL
       GROUP BY provider_id, model`,
    )
    .all(Date.now() - 7 * 24 * 60 * 60 * 1000) as { key: string; avg_latency: number; samples: number; successes: number }[];
  const metrics = new Map<string, ObservedMetric>();
  for (const row of rows) {
    metrics.set(row.key, {
      avgLatency: row.avg_latency ?? 0,
      samples: row.samples ?? 0,
      successRate: row.samples ? (row.successes ?? 0) / row.samples : 1,
    });
  }
  return metrics;
}

function blendedPrice(model: ModelRow | undefined): number {
  if (!model) return Number.POSITIVE_INFINITY;
  return model.input_price * 0.3 + model.output_price * 0.7;
}

function targetModel(target: RouteTarget): ModelRow | undefined {
  return findModel(target.providerId, target.model);
}

export function orderTargets(targets: RouteTarget[], strategy: Strategy): RouteTarget[] {
  if (strategy === 'priority' || targets.length < 2) return targets;
  const metrics = observedMetrics();

  if (strategy === 'auto') {
    const rank = (a:RouteTarget,b:RouteTarget) => {
      const x=metrics.get(circuitKey(a)), y=metrics.get(circuitKey(b));
      const health = circuitStatus(a).failures - circuitStatus(b).failures;
      if (health) return health;
      if (!x || !y || x.samples < 3 || y.samples < 3) return Number(!!y && y.samples>=3)-Number(!!x && x.samples>=3);
      return y.successRate-x.successRate || x.avgLatency-y.avgLatency;
    };
    // Prefer local destinations. Try a different provider after a provider outage.
    const ordered: RouteTarget[]=[];
    const locals = new Set(listProviders().filter(localProvider).map(p=>p.id));
    for (const local of [true,false]) {
      const group=targets.filter(t=>locals.has(t.providerId)===local).sort(rank);
      const used=new Set<string>();
      const rest:RouteTarget[]=[];
      for (const t of group) {
        (used.has(t.providerId) ? rest : ordered).push(t);
        used.add(t.providerId);
      }
      ordered.push(...rest);
    }
    // A large catalog must not multiply one request into an unbounded retry chain.
    return ordered.slice(0, 4);
  }
  const scored = targets.map((target) => {
    const metric = metrics.get(circuitKey(target));
    return {
      target,
      price: blendedPrice(targetModel(target)),
      latency: metric?.avgLatency ?? Number.POSITIVE_INFINITY,
      successRate: metric?.successRate ?? 1,
      samples: metric?.samples ?? 0,
    };
  });

  if (strategy === 'cheapest') {
    return scored.sort((a, b) => a.price - b.price).map((item) => item.target);
  }
  if (strategy === 'fastest') {
    return scored
      .sort((a, b) => {
        const latencyA = a.latency === Number.POSITIVE_INFINITY ? Number.MAX_SAFE_INTEGER : a.latency;
        const latencyB = b.latency === Number.POSITIVE_INFINITY ? Number.MAX_SAFE_INTEGER : b.latency;
        if (latencyA !== latencyB) return latencyA - latencyB;
        return b.successRate - a.successRate;
      })
      .map((item) => item.target);
  }

  // balanced: cost and latency ranks, penalised by observed failures
  const costRank = new Map<RouteTarget, number>();
  [...scored].sort((a, b) => a.price - b.price).forEach((item, index) => costRank.set(item.target, index));
  const latencyRank = new Map<RouteTarget, number>();
  [...scored]
    .sort((a, b) => {
      const latencyA = a.latency === Number.POSITIVE_INFINITY ? Number.MAX_SAFE_INTEGER : a.latency;
      const latencyB = b.latency === Number.POSITIVE_INFINITY ? Number.MAX_SAFE_INTEGER : b.latency;
      return latencyA - latencyB;
    })
    .forEach((item, index) => latencyRank.set(item.target, index));

  return scored
    .map((item) => {
      const cost = costRank.get(item.target) ?? 0;
      const latency = latencyRank.get(item.target) ?? 0;
      const reliabilityPenalty = item.samples > 0 ? (1 - item.successRate) * 6 : 0;
      return { target: item.target, score: cost * 0.45 + latency * 0.45 + reliabilityPenalty };
    })
    .sort((a, b) => a.score - b.score)
    .map((item) => item.target);
}

/** Resolve a requested model name to an ordered list of concrete provider targets. */
export function resolveRoute(requestedModel: string, request?: ChatRequest, accepts?: (target:RouteTarget)=>boolean): Resolution {
  const route = db.prepare('SELECT * FROM routes WHERE alias = ?').get(requestedModel) as RouteRow | undefined;
  // A disabled alias still reserves its name. Never fall through to a paid model.
  if (route && !route.enabled) return { requestedModel, alias: route.alias, strategy: 'priority', targets: [] };
  if (route) {
    let targets: RouteTarget[] = [];
    try {
      targets = JSON.parse(route.targets) as RouteTarget[];
    } catch {
      targets = [];
    }
    if (route.strategy === 'auto') {
      const matching = autoTargets(targets,request).filter(t=>!shouldSkip(t) && (!accepts || accepts(t)));
      return {requestedModel,alias:route.alias,strategy:'auto',targets:orderTargets(matching,'auto')};
    }
    const usable = targets.filter((target) => {
      const provider = getProvider(target.providerId);
      return Boolean(provider?.enabled && findModel(target.providerId, target.model)?.enabled !== 0);
    });
    return {
      requestedModel,
      alias: route.alias,
      strategy: route.strategy as Strategy,
      targets: orderTargets(usable, route.strategy as Strategy),
    };
  }

  if (requestedModel.includes('/')) {
    const [prefix, ...rest] = requestedModel.split('/');
    const model = rest.join('/');
    const provider = getProviderByName(prefix);
    if (provider && (!provider.enabled || !model || findModel(provider.id, model)?.enabled === 0)) {
      return { requestedModel, alias: null, strategy: 'priority', targets: [] };
    }
    if (provider && provider.enabled && model) {
      return { requestedModel, alias: null, strategy: 'priority', targets: [{ providerId: provider.id, model }] };
    }
  }

  const providers = listProviders().filter((provider) => provider.enabled);
  const targets: RouteTarget[] = [];
  for (const provider of providers) {
    for (const model of listModels(provider.id)) {
      if (model.enabled && model.model_id === requestedModel) {
        targets.push({ providerId: provider.id, model: model.model_id });
      }
    }
  }
  return { requestedModel, alias: null, strategy: 'priority', targets };
}

export interface ExecutionTrace {
  alias: string | null;
  strategy: Strategy;
  attempts: AttemptRecord[];
  providerId?: string;
  providerName?: string;
  model?: string;
  httpStatus?: number;
  error?: string;
}

function attemptTargets(resolution: Resolution): { target: RouteTarget; provider: ProviderRow }[] {
  const usable: { target: RouteTarget; provider: ProviderRow }[] = [];
  for (const target of resolution.targets) {
    const provider = getProvider(target.providerId);
    if (!provider || !provider.enabled) continue;
    usable.push({ target, provider });
  }
  return usable;
}

function shouldSkip(target: RouteTarget): boolean {
  const status = circuitStatus(target);
  return status.state === 'open';
}

function stillEligible(resolution:Resolution,target:RouteTarget,request:ChatRequest,original:ProviderRow) {
  if (resolution.strategy !== 'auto') return true;
  const p=getProvider(target.providerId);
  const m=findModel(target.providerId,target.model);
  const route=db.prepare("SELECT targets FROM routes WHERE enabled=1 AND alias=? AND strategy='auto'").get(resolution.alias) as {targets:string}|undefined;
  return !!p && p.updated_at===original.updated_at && verified(p) && scopeFor(p).destination===target.destination && !!m && eligible(m,request)
    && !!route && JSON.parse(route.targets).some((s:RouteTarget)=>s.providerId===p.id && s.destination===target.destination);
}

function recoverable(error: unknown) {
  // Never replay ambiguous network errors, timeouts or a partially emitted stream.
  return error instanceof UpstreamError && error.retryable && [429,503].includes(error.status);
}

export async function executeChat(
  request: ChatRequest,
  resolution: Resolution,
  signal: AbortSignal,
  timeoutMs: number,
  attempts: AttemptRecord[] = [],
): Promise<{ result: ChatResult; trace: ExecutionTrace }> {
  const trace: ExecutionTrace = { alias: resolution.alias, strategy: resolution.strategy, attempts };
  const candidates = attemptTargets(resolution);
  if (candidates.length === 0) {
    trace.error = `No enabled provider serves model "${request.model}"`;
    throw new UpstreamError(trace.error, 404, false);
  }

  let lastError: unknown = null;
  for (const { target, provider } of candidates) {
    signal.throwIfAborted();
    if (!stillEligible(resolution,target,request,provider)) {
      trace.attempts.push({provider:provider.name,model:target.model,ok:false,latencyMs:0,skipped:'unavailable'});
      continue;
    }
    if (shouldSkip(target)) {
      trace.attempts.push({ provider: provider.name, model: target.model, ok: false, latencyMs: 0, skipped: 'circuit open' });
      continue;
    }
    const started = Date.now();
    const adapter = ADAPTERS[provider.kind];
    const guard = withTimeout(signal, timeoutMs);
    try {
      const result = await adapter.chat(provider, { ...request, automatic: resolution.strategy==='auto', model: target.model }, guard.signal);
      guard.cancel();
      const latencyMs = Date.now() - started;
      trace.attempts.push({ provider: provider.name, model: target.model, ok: true, latencyMs });
      trace.providerId = provider.id;
      trace.providerName = provider.name;
      trace.model = target.model;
      trace.httpStatus = 200;
      recordSuccess(target);
      return { result, trace };
    } catch (error) {
      guard.cancel();
      const latencyMs = Date.now() - started;
      // A request the caller stopped is not a provider failure: it must not count
      // against the provider's health (three Stops would otherwise open the
      // circuit for 30 s) and it must not fail over to a target nobody is waiting
      // for. The same guard's timeout abort is a real failure and still counts.
      if (signal.aborted) {
        trace.attempts.push({ provider: provider.name, model: target.model, ok: false, status: 499, latencyMs, aborted: true });
        trace.httpStatus = 499;
        trace.error = 'The client stopped the request.';
        throw error;
      }
      const status = guard.signal.aborted ? 504 : error instanceof UpstreamError ? error.status : 502;
      const message = resolution.strategy === 'auto' ? 'Upstream HTTP ' + status : error instanceof Error ? error.message : String(error);
      trace.attempts.push({ provider: provider.name, model: target.model, ok: false, status, latencyMs, error: message });
      if (status === 499) throw error;
      recordFailure(target, message);
      lastError = resolution.strategy === 'auto' ? new UpstreamError(message,status,false) : error;
      if (resolution.strategy === 'auto' ? guard.signal.aborted || !recoverable(error) : error instanceof UpstreamError && !error.retryable) break;
    }
  }

  const message = lastError instanceof Error ? lastError.message : 'All routing targets failed';
  trace.error = message;
  trace.httpStatus = lastError instanceof UpstreamError ? lastError.status : 502;
  throw lastError instanceof Error ? lastError : new UpstreamError(message, 502);
}

export async function* executeStream(
  request: ChatRequest,
  resolution: Resolution,
  signal: AbortSignal,
  timeoutMs: number,
  trace: ExecutionTrace,
): AsyncGenerator<StreamEvent> {
  const candidates = attemptTargets(resolution);
  if (candidates.length === 0) {
    throw new UpstreamError(`No enabled provider serves model "${request.model}"`, 404, false);
  }

  let lastError: unknown = null;
  for (const { target, provider } of candidates) {
    signal.throwIfAborted();
    if (!stillEligible(resolution,target,request,provider)) {
      trace.attempts.push({provider:provider.name,model:target.model,ok:false,latencyMs:0,skipped:'unavailable'});
      continue;
    }
    if (shouldSkip(target)) {
      trace.attempts.push({ provider: provider.name, model: target.model, ok: false, latencyMs: 0, skipped: 'circuit open' });
      continue;
    }
    const started = Date.now();
    const adapter = ADAPTERS[provider.kind];
    const guard = withTimeout(signal, timeoutMs);
    let emitted = false;
    try {
      for await (const event of adapter.stream(provider, { ...request, automatic: resolution.strategy==='auto', model: target.model }, guard.signal)) {
        if (!emitted) {
          emitted = true;
          trace.providerId = provider.id;
          trace.providerName = provider.name;
          trace.model = target.model;
          trace.httpStatus = 200;
        }
        yield event;
      }
      guard.cancel();
      trace.attempts.push({ provider: provider.name, model: target.model, ok: true, latencyMs: Date.now() - started });
      recordSuccess(target);
      return;
    } catch (error) {
      guard.cancel();
      // Same rule as the non-streaming path: Stop is not a provider failure.
      if (signal.aborted) {
        trace.attempts.push({
          provider: provider.name,
          model: target.model,
          ok: false,
          status: 499,
          latencyMs: Date.now() - started,
          aborted: true,
        });
        trace.httpStatus = 499;
        trace.error = 'The client stopped the request.';
        throw error;
      }
      const status = guard.signal.aborted ? 504 : error instanceof UpstreamError ? error.status : 502;
      const message = resolution.strategy === 'auto' ? 'Upstream HTTP ' + status : error instanceof Error ? error.message : String(error);
      trace.attempts.push({ provider: provider.name, model: target.model, ok: false, status, latencyMs: Date.now() - started, error: message });
      recordFailure(target, message);
      lastError = resolution.strategy === 'auto' ? new UpstreamError(message,status,false) : error;
      if (emitted) {
        // Headers are already on the wire. Record the terminal failure in history.
        trace.httpStatus = status;
        throw lastError;
      }
      if (resolution.strategy === 'auto' ? guard.signal.aborted || !recoverable(error) : error instanceof UpstreamError && !error.retryable) throw lastError;
    }
  }

  const message = lastError instanceof Error ? lastError.message : 'All routing targets failed';
  trace.error = message;
  trace.httpStatus = lastError instanceof UpstreamError ? lastError.status : 502;
  throw lastError instanceof Error ? lastError : new UpstreamError(message, 502);
}

export function validateTargets(targets: RouteTarget[]): string | null {
  for (const target of targets) {
    if (!target || typeof target.providerId !== 'string' || typeof target.model !== 'string') {
      return 'Each target needs a providerId and a model';
    }
    if (!getProvider(target.providerId)) return `Unknown provider ${target.providerId}`;
    if (!target.model.trim()) return 'Each target needs a model id';
  }
  return null;
}
