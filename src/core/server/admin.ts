// Local management API used by the desktop UI and the CLI. Requires an admin token.
import { PROFILES } from '../agents/profiles.ts';
import { type Runtime, gatewayUrl, unwire, wire, wiringState } from '../agents/wire.ts';
import { diagnose } from '../doctor.ts';
import type { Gateway } from '../gateway.ts';
import { PRESETS, providerFromPreset } from '../providers/presets.ts';
import { discoverModels } from '../providers/upstream.ts';
import { RouteError, plan } from '../routing/router.ts';
import { redactSecrets } from '../security/redact.ts';
import type { Scope, Token } from '../storage/db.ts';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type Ctx = { gw: Gateway; runtime: Runtime; body: any; query: URLSearchParams; params: string[]; token: Token };
type Handler = (c: Ctx) => unknown;

export function addProvider(gw: Gateway, input: { id?: string; preset: string; baseUrl?: string; apiKey?: string; local?: boolean }) {
  const id = input.id || input.preset;
  if (gw.config.get().providers[id]) throw new HttpError(409, `provider "${id}" already exists`);
  const provider = providerFromPreset(input.preset, {
    ...(input.baseUrl ? { baseUrl: input.baseUrl.replace(/\/+$/, '') } : {}),
    ...(input.local !== undefined ? { local: input.local } : {}),
    ...(input.apiKey ? { keyRef: `provider/${id}` } : {}),
  });
  if (PRESETS[input.preset].needsKey && !input.apiKey) provider.keyRef = `provider/${id}`;
  gw.config.update((c) => void (c.providers[id] = provider));
  if (input.apiKey) gw.vault.set(`provider/${id}`, input.apiKey);
  gw.db.audit('local', 'provider.added', id);
  return id;
}

export function setProviderKey(gw: Gateway, id: string, apiKey: string) {
  if (!gw.config.get().providers[id]) throw new HttpError(404, `no provider "${id}"`);
  if (!apiKey) throw new HttpError(400, 'apiKey is required');
  gw.vault.set(`provider/${id}`, apiKey);
  gw.config.update((c) => void (c.providers[id].keyRef = `provider/${id}`));
  gw.db.audit('local', 'provider.key_set', id);
}

export function removeProvider(gw: Gateway, id: string) {
  if (!gw.config.get().providers[id]) throw new HttpError(404, `no provider "${id}"`);
  gw.config.update((c) => {
    const owned = (ref: string) => ref.startsWith(`${id}/`);
    delete c.providers[id];
    for (const [name, r] of Object.entries(c.routes)) {
      r.targets = r.targets.filter((t) => !owned(t));
      if (!r.targets.length) delete c.routes[name];
    }
    for (const [pattern, target] of Object.entries(c.aliases)) if (owned(target) || (!target.includes('/') && !c.routes[target])) delete c.aliases[pattern];
    for (const ref of Object.keys(c.models)) if (owned(ref)) delete c.models[ref];
  });
  gw.vault.delete(`provider/${id}`);
  gw.db.setDiscovered(id, []);
  gw.db.audit('local', 'provider.removed', id);
}

/** A real call to the provider's model listing; success means it answered with this credential. */
export async function discover(gw: Gateway, id: string) {
  const provider = gw.config.get().providers[id];
  if (!provider) throw new HttpError(404, `no provider "${id}"`);
  const started = Date.now();
  try {
    const models = await discoverModels(provider, gw.vault);
    gw.db.setDiscovered(id, models);
    return { ok: true, models: models.length, latencyMs: Date.now() - started };
  } catch (e: any) {
    throw new HttpError(e.status ?? 502, redactSecrets(e.cause?.message ? `${e.message}: ${e.cause.message}` : e.message));
  }
}

function exportRequests(gw: Gateway, format: string) {
  const rows = gw.db.requests(100_000) as Record<string, any>[];
  if (format !== 'csv') return rows.map((r) => JSON.stringify(r)).join('\n');
  if (!rows.length) return '';
  const columns = Object.keys(rows[0]);
  // Leading =+-@ would be run as a formula by spreadsheet programs.
  const cell = (v: unknown) => (v === null ? '' : `"${String(v).replace(/^[=+\-@]/, "'$&").replaceAll('"', '""')}"`);
  return [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\n');
}

const routes: [string, RegExp, Handler][] = [
  ['GET', /^status$/, ({ gw }) => gw.status()],
  ['GET', /^config$/, ({ gw }) => gw.config.get()],
  ['PUT', /^config$/, ({ gw, body }) => {
    gw.config.save(body);
    gw.db.audit('local', 'config.updated');
    return gw.config.get();
  }],
  ['GET', /^presets$/, () => Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label, baseUrl: p.baseUrl, needsKey: p.needsKey, local: !!p.local, note: p.note }))],
  ['POST', /^providers$/, ({ gw, body }) => ({ id: addProvider(gw, body) })],
  ['DELETE', /^providers\/([^/]+)$/, ({ gw, params }) => removeProvider(gw, params[0])],
  ['POST', /^providers\/([^/]+)\/key$/, ({ gw, params, body }) => setProviderKey(gw, params[0], body.apiKey)],
  ['POST', /^providers\/([^/]+)\/discover$/, ({ gw, params }) => discover(gw, params[0])],
  ['GET', /^models$/, ({ gw }) => gw.modelList()],
  // Explains how a model name would be served right now, including why targets are skipped.
  ['GET', /^resolve$/, ({ gw, query }) => {
    const needs = {
      tools: query.get('tools') === '1',
      vision: query.get('vision') === '1',
      estimatedTokens: Math.max(0, Number(query.get('tokens')) || 0),
      localOnly: query.get('localOnly') === '1',
    };
    try {
      const result = plan(gw.config.get(), gw.db, gw.health, query.get('model') ?? '', needs);
      return {
        ok: true,
        route: result.virtual,
        rejected: result.rejected,
        candidates: result.candidates.map((c) => ({
          ref: `${c.providerId}/${c.model}`,
          providerId: c.providerId,
          model: c.model,
          local: !!c.provider.local,
          latencyMs: gw.health.latency(c),
          info: c.info,
        })),
      };
    } catch (e: any) {
      if (e instanceof RouteError) return { ok: false, status: e.status, error: e.message };
      throw e;
    }
  }],
  ['GET', /^requests$/, ({ gw, query }) =>
    gw.db.requests(Math.min(Number(query.get('limit')) || 100, 500), Number(query.get('before')) || undefined)],
  ['GET', /^requests\/([^/]+)\/content$/, ({ gw, params }) => gw.db.content(params[0]) ?? null],
  ['GET', /^usage$/, ({ gw, query }) => gw.db.usage(Math.min(Number(query.get('days')) || 7, 365))],
  ['GET', /^export$/, ({ gw, query }) => ({ format: query.get('format') ?? 'jsonl', data: exportRequests(gw, query.get('format') ?? 'jsonl') })],
  ['GET', /^tokens$/, ({ gw }) => gw.db.tokens()],
  ['POST', /^tokens$/, ({ gw, body }) => {
    const scopes: Scope[] = body.scopes?.length ? body.scopes : ['inference'];
    if (!body.name || scopes.some((s) => !['inference', 'mcp', 'admin'].includes(s))) throw new HttpError(400, 'name and valid scopes are required');
    if (gw.db.tokens().some((t) => t.name === body.name && !t.revoked)) throw new HttpError(409, 'a token with this name exists');
    const secret = gw.db.createToken(body.name, scopes, { rpm: body.rpm, models: body.models, privacy: body.privacy });
    gw.db.audit('local', 'token.created', `${body.name} [${scopes}]`);
    return { token: secret };
  }],
  ['DELETE', /^tokens\/(.+)$/, ({ gw, params, token }) => {
    if (params[0] === token.name) throw new HttpError(400, 'cannot revoke the token in use');
    if (!gw.db.revokeToken(params[0])) throw new HttpError(404, 'no such token');
    gw.db.audit('local', 'token.revoked', params[0]);
  }],
  ['GET', /^agents$/, ({ gw }) => {
    const state = wiringState(gw);
    const url = gatewayUrl(gw);
    const lastSeen = new Map((gw.db.sql.prepare('SELECT token, MAX(ts) ts FROM requests GROUP BY token').all() as any[]).map((r) => [r.token, r.ts]));
    const tokens = new Map(gw.db.tokens().filter((t) => !t.revoked).map((t) => [t.name, t]));
    return PROFILES.map((p) => ({
      id: p.id, name: p.name, priority: p.priority, protocol: p.protocol, evidence: p.evidence, notes: p.notes,
      manual: p.manual?.({ url }),
      connected: state[p.id] ? { model: state[p.id].model, files: state[p.id].files, wiredAt: state[p.id].wiredAt } : null,
      lastRequest: lastSeen.get(`agent:${p.id}`),
      lastAuthenticated: tokens.get(`agent:${p.id}`)?.lastUsed,
    }));
  }],
  ['POST', /^agents\/([^/]+)\/wire$/, ({ gw, params, body, runtime }) => wire(gw, params[0], runtime, body)],
  ['POST', /^agents\/([^/]+)\/unwire$/, ({ gw, params }) => ({ files: unwire(gw, params[0]) })],
  ['GET', /^approvals$/, ({ gw }) => gw.mcp.approvals()],
  ['POST', /^approvals\/([^/]+)$/, ({ gw, params, body }) => {
    if (!gw.mcp.decide(params[0], body.approve === true, 'local')) throw new HttpError(404, 'this approval is no longer pending');
  }],
  ['GET', /^mcp\/tools$/, async ({ gw }) => ({ tools: await gw.mcp.listTools(), servers: gw.mcp.status() })],
  ['GET', /^audit$/, ({ gw }) => gw.db.auditLog()],
  // Secrets are write-only: names can be listed, values never leave the vault.
  ['GET', /^secrets$/, ({ gw }) => gw.vault.names().filter((n) => !n.includes('/'))],
  ['PUT', /^secrets\/([A-Za-z0-9_.-]+)$/, ({ gw, params, body }) => {
    if (!body.value) throw new HttpError(400, 'value is required');
    gw.vault.set(params[0], body.value);
    gw.db.audit('local', 'secret.set', params[0]);
  }],
  ['GET', /^doctor$/, ({ gw, runtime }) => diagnose(gw, runtime)],
];

export async function handleAdmin(method: string, path: string, ctx: Omit<Ctx, 'params'>): Promise<unknown> {
  for (const [m, pattern, handler] of routes) {
    const match = m === method && pattern.exec(path);
    if (match) return (await handler({ ...ctx, params: match.slice(1).map(decodeURIComponent) })) ?? { ok: true };
  }
  throw new HttpError(404, 'unknown API route');
}
