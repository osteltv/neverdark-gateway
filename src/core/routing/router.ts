import type { Config, ModelConfig, ProviderConfig, RouteConfig } from '../config/schema.ts';
import type { Db, Token } from '../storage/db.ts';
import type { Health } from './health.ts';

export type Candidate = { providerId: string; provider: ProviderConfig; model: string; info: ModelConfig };
export type Needs = { tools: boolean; vision: boolean; estimatedTokens: number; localOnly: boolean };
export type Plan = { candidates: Candidate[]; virtual: boolean; rejected: string[] };

export class RouteError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Config overrides win over what discovery reported. */
export function modelInfo(config: Config, db: Db, ref: string): ModelConfig {
  const slash = ref.indexOf('/');
  const row = db.sql.prepare('SELECT meta FROM discovered WHERE provider=? AND model=?').get(ref.slice(0, slash), ref.slice(slash + 1)) as any;
  const found: ModelConfig = row ? JSON.parse(row.meta) : {};
  const set = config.models[ref] ?? {};
  return { ...found, ...set, capabilities: { ...found.capabilities, ...set.capabilities } };
}

export function matchAlias(aliases: Record<string, string>, name: string): string | undefined {
  if (aliases[name]) return aliases[name];
  return Object.entries(aliases)
    .filter(([p]) => p.endsWith('*') && name.startsWith(p.slice(0, -1)))
    .sort((a, b) => b[0].length - a[0].length)[0]?.[1];
}

export function budgetBlock(config: Config, db: Db, c: Candidate, token: Token | undefined, now = new Date()): string | undefined {
  for (const b of config.budgets) {
    if (b.scope.startsWith('token:') && b.scope !== `token:${token?.name}`) continue;
    if (b.scope.startsWith('provider:') && b.scope !== `provider:${c.providerId}`) continue;
    const since = new Date(now.getFullYear(), now.getMonth(), b.period === 'day' ? now.getDate() : 1).getTime();
    const spent = db.spend(since, b.scope);
    if (b.usd && spent.usd >= b.usd) return `${b.period} budget of $${b.usd} for ${b.scope} is used up`;
    if (b.tokens && spent.tokens >= b.tokens) return `${b.period} token limit for ${b.scope} is used up`;
    if (b.usd && !c.provider.local && !c.info.pricing && !b.allowUnknownPrice) {
      return `price of ${c.providerId}/${c.model} is unknown, so the ${b.scope} budget cannot be enforced (set a price or allowUnknownPrice)`;
    }
  }
}

const price = (c: Candidate) =>
  c.provider.local ? 0 : c.info.pricing ? c.info.pricing.inputPerMTok + c.info.pricing.outputPerMTok : Number.POSITIVE_INFINITY;

const rotation = new Map<string, number>();

function order(name: string, route: RouteConfig, list: Candidate[], health: Health): Candidate[] {
  if (route.strategy === 'cheapest') return [...list].sort((a, b) => price(a) - price(b));
  if (route.strategy === 'fastest') {
    return [...list].sort((a, b) => (health.latency(a) ?? Number.MAX_VALUE) - (health.latency(b) ?? Number.MAX_VALUE));
  }
  if (route.strategy === 'round-robin' && list.length > 1) {
    const n = (rotation.get(name) ?? 0) % list.length;
    rotation.set(name, n + 1);
    return [...list.slice(n), ...list.slice(0, n)];
  }
  return list;
}

/**
 * Turns the requested model name into an ordered list of targets.
 * `provider/model` is a manual selection: exactly that model, or an error. Never substituted.
 */
export function plan(config: Config, db: Db, health: Health, requested: string, needs: Needs, token?: Token): Plan {
  if (!requested) throw new RouteError('"model" is required', 400);
  if (token?.models && !token.models.some((m) => (m.endsWith('*') ? requested.startsWith(m.slice(0, -1)) : m === requested))) {
    throw new RouteError(`this gateway token may not use "${requested}"`, 403);
  }
  const name = config.routes[requested] || config.providers[requested.split('/')[0]] ? requested : (matchAlias(config.aliases, requested) ?? requested);
  const route = config.routes[name];
  let refs: string[];
  if (route) refs = route.targets;
  else if (config.providers[name.split('/')[0]] && name.includes('/')) refs = [name];
  else {
    // A bare model name resolves only if exactly one provider lists it.
    const owners = db.discovered().filter((d) => d.model === name && config.providers[d.provider]);
    if (owners.length !== 1) {
      throw new RouteError(
        owners.length
          ? `"${name}" is offered by several providers; use ${owners.map((o) => `${o.provider}/${name}`).join(' or ')}`
          : `unknown model "${requested}". Use provider/model, a route name, or add an alias`,
        404,
      );
    }
    refs = [`${owners[0].provider}/${name}`];
  }

  const rejected: string[] = [];
  const localOnly = needs.localOnly || config.privacy.mode === 'local-only' || route?.privacy === 'local-only' || token?.privacy === 'local-only';
  let blocked = 403;
  const candidates: Candidate[] = [];
  for (const ref of refs) {
    const slash = ref.indexOf('/');
    const providerId = ref.slice(0, slash);
    const provider = config.providers[providerId];
    const c: Candidate = { providerId, provider, model: ref.slice(slash + 1), info: modelInfo(config, db, ref) };
    const reject = (why: string, status = 403) => {
      rejected.push(`${ref}: ${why}`);
      blocked = status;
    };
    if (!provider || provider.enabled === false) reject('provider disabled', 503);
    else if (localOnly && !provider.local) reject('local-only privacy forbids cloud providers');
    else if (route && needs.tools && c.info.capabilities?.tools === false) reject('model has no tool support', 400);
    else if (route && needs.vision && c.info.capabilities?.vision === false) reject('model has no image input', 400);
    else if (route && c.info.contextWindow && needs.estimatedTokens > c.info.contextWindow) reject('request exceeds context window', 400);
    else if (route?.maxInputPerMTok !== undefined && !provider.local && !(c.info.pricing && c.info.pricing.inputPerMTok <= route.maxInputPerMTok)) reject('above the route price limit or price unknown');
    else if (route?.maxOutputPerMTok !== undefined && !provider.local && !(c.info.pricing && c.info.pricing.outputPerMTok <= route.maxOutputPerMTok)) reject('above the route price limit or price unknown');
    else {
      const over = budgetBlock(config, db, c, token);
      if (over) reject(over, 429);
      else candidates.push(c);
    }
  }
  if (!candidates.length) throw new RouteError(`no eligible target for "${requested}": ${rejected.join('; ')}`, blocked);
  if (!route) return { candidates, virtual: false, rejected };
  const healthy = candidates.filter((c) => health.available(c));
  // With every circuit open, still try in order rather than fail without contacting anyone.
  return { candidates: order(name, route, healthy.length ? healthy : candidates, health), virtual: true, rejected };
}
