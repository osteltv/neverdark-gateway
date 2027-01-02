import { autoTargets, chatFeatures, localProvider, scopeFor, verified } from '../autoRouting.ts';
import { EmptyWorkersCatalog, workersAI, workersModelId } from '../providers/cloudflare.ts';
import { UpstreamError } from '../providers/http.ts';
import type { FastifyInstance } from 'fastify';
import { db, id, nowMs } from '../db.ts';
import { requireAdmin } from './auth.ts';
import {
  ADAPTERS,
  PROVIDER_PRESETS,
  createProvider,
  deleteProvider,
  findModel,
  getProvider,
  listModels,
  listProviders,
  syncProviderModels,
  updateModelPricing,
  updateProvider,
  upsertModel,
} from '../providers/index.ts';
import type { ModelRow, ProviderKind, ProviderRow, RouteRow, RouteTarget } from '../types.ts';
import { circuitStatus, listCircuits, validateTargets } from '../routing.ts';

function providerOrigin(value:unknown):string | null {
  if (typeof value!=='string' || !/^https?:\/\//.test(value) || !URL.canParse(value)) return null;
  const url=new URL(value);
  if (url.username || url.password || url.search || url.hash || /[\r\n\\]/.test(value)) return null;
  return url.origin;
}

function publicProvider(provider: ProviderRow) {
  const models = listModels(provider.id);
  const cloud = provider.kind === 'openai' && workersAI(provider.base_url);
  return {
    id: provider.id,
    name: provider.name,
    kind: provider.kind,
    baseUrl: provider.base_url,
    enabled: Boolean(provider.enabled),
    apiKeyHint: provider.api_key_hint,
    hasApiKey: Boolean(provider.api_key_enc),
    notes: provider.notes,
    createdAt: provider.created_at,
    modelCount: models.length,
    enabledModelCount: models.filter((model) => model.enabled).length,
    // Evidence from the last explicit connection test, kept across restarts.
    workersAI: cloud,
    ...(cloud && { testModels: models.filter(m => m.enabled && workersModelId(m.model_id)).map(m => m.model_id) }),
    lastTestOk: provider.last_test_ok === null ? null : Boolean(provider.last_test_ok),
    lastTestAt: provider.last_test_at,
    lastTestError: provider.last_test_error,
  };
}

const ENDPOINTS = ['responses', 'embeddings', 'images/generations', 'audio/speech', 'audio/transcriptions', 'audio/translations', 'images/edits', 'images/variations'];

function publicModel(model: ModelRow) {
  return {
    id: model.id,
    providerId: model.provider_id,
    modelId: model.model_id,
    displayName: model.display_name,
    contextWindow: model.context_window,
    inputPrice: model.input_price,
    outputPrice: model.output_price,
    chatFeatures: JSON.parse(model.chat_features ?? model.discovered_features ?? "[]"),
    endpoints: JSON.parse(model.endpoints ?? '[]'),
    priced: Boolean(model.priced),
    enabled: Boolean(model.enabled),
  };
}

const VALID_KINDS: ProviderKind[] = ['openai', 'anthropic', 'google'];
const VALID_STRATEGIES = ['priority', 'cheapest', 'fastest', 'balanced', 'auto'];

function validateScopes(targets: RouteTarget[]) {
  for (const scope of targets) {
    const p=typeof scope?.providerId==='string' && getProvider(scope.providerId);
    if (!p || !verified(p) || scope.model!=='*' || scopeFor(p).destination!==scope.destination)
      return 'Select verified destinations again.';
  }
  return autoTargets(targets).length ? null : 'No eligible zero-cost chat models.';
}

function parseTargets(raw: string): RouteTarget[] {
  try {
    const parsed = JSON.parse(raw) as RouteTarget[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Every route whose targets name this provider.
 *
 * Routes store their targets as JSON, so a deleted provider would otherwise
 * leave an alias pointing at a provider and model that no longer exist. This is
 * what the delete route reports, and what it prunes when the operator confirms.
 */
function routesUsingProvider(providerId: string) {
  const rows = db.prepare('SELECT * FROM routes ORDER BY alias ASC').all() as RouteRow[];
  return rows
    .map((route) => {
      const targets = parseTargets(route.targets);
      return { route, targets, kept: targets.filter((target) => target.providerId !== providerId) };
    })
    .filter((entry) => entry.kept.length !== entry.targets.length);
}

export async function registerProviderRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/presets', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    return reply.send({ presets: PROVIDER_PRESETS });
  });

  app.get('/api/providers', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const providers = listProviders().map(publicProvider);
    return reply.send({ providers, circuits: listCircuits() });
  });

  app.post('/api/providers', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const body = (request.body ?? {}) as Record<string, any>;
    const name = String(body.name ?? '').trim();
    const kind = String(body.kind ?? '') as ProviderKind;
    const baseUrl = String(body.baseUrl ?? '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/i.test(name)) {
      return reply.code(400).send({ error: { message: 'Provider name must be 2-32 characters: letters, digits, hyphen or underscore.' } });
    }
    if (!VALID_KINDS.includes(kind)) {
      return reply.code(400).send({ error: { message: `Provider kind must be one of ${VALID_KINDS.join(', ')}.` } });
    }
    if (!providerOrigin(baseUrl)) {
      return reply.code(400).send({ error: { message: 'Use an HTTP or HTTPS base URL without embedded credentials, query or fragment.' } });
    }
    if (listProviders().some((provider) => provider.name.toLowerCase() === name.toLowerCase())) {
      return reply.code(409).send({ error: { message: `A provider named "${name}" already exists.` } });
    }
    const provider = createProvider({
      name,
      kind,
      baseUrl,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
      headers: body.headers && typeof body.headers === 'object' ? body.headers : undefined,
      notes: typeof body.notes === 'string' ? body.notes : undefined,
    });

    let skipped = 0;
    let syncStatus: number | undefined;
    let modelsSynced = 0;
    let syncError: string | null = null;
    if (body.syncModels !== false) {
      try {
        const models = await syncProviderModels(provider, () => { skipped++; });
        modelsSynced = models.length;
      } catch (error) {
        if (provider.kind === 'openai' && workersAI(provider.base_url)) {
          syncStatus = error instanceof EmptyWorkersCatalog ? 0 : error instanceof UpstreamError ? error.status : 502;
          syncError = 'Workers AI discovery failed.';
        } else syncError = error instanceof Error ? error.message : String(error);
      }
    }
    return reply.code(201).send({ provider: publicProvider(provider), modelsSynced, syncError, syncStatus, ...(skipped && { skipped }) });
  });

  app.patch('/api/providers/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: providerId } = request.params as { id: string };
    const body = (request.body ?? {}) as Record<string, any>;
    if (!getProvider(providerId)) return reply.code(404).send({ error: { message: 'Provider not found.' } });
    // A rename follows exactly the creation rules: the same shape, and a
    // case-insensitive duplicate check that excludes the provider itself, so
    // saving an unchanged name is always allowed.
    const name = body.name === undefined || body.name === null ? undefined : String(body.name).trim();
    if (name !== undefined) {
      if (!/^[a-z0-9][a-z0-9_-]{1,31}$/i.test(name)) {
        return reply.code(400).send({ error: { message: 'Provider name must be 2-32 characters: letters, digits, hyphen or underscore.' } });
      }
      const clash = listProviders().some(
        (provider) => provider.id !== providerId && provider.name.toLowerCase() === name.toLowerCase(),
      );
      if (clash) {
        return reply.code(409).send({ error: { message: `A provider named "${name}" already exists.` } });
      }
    }
    if (body.kind && !VALID_KINDS.includes(body.kind)) {
      return reply.code(400).send({ error: { message: `Provider kind must be one of ${VALID_KINDS.join(', ')}.` } });
    }
    if (body.baseUrl !== undefined) {
      const destination=providerOrigin(body.baseUrl);
      if (!destination) return reply.code(400).send({error:{message:'Use an HTTP or HTTPS base URL without embedded credentials, query or fragment.'}});
      const existing=getProvider(providerId)!;
      if (destination!==providerOrigin(existing.base_url)) {
        const missingKey=existing.api_key_enc && !(typeof body.apiKey==='string' && body.apiKey.trim());
        const missingHeaders=existing.headers_enc && (!body.headers || typeof body.headers!=='object' || Array.isArray(body.headers));
        if (missingKey || missingHeaders)
          return reply.code(409).send({error:{code:'credentials_required',message:'The destination changed. Supply credentials for the new server.'}});
      }
    }
    const updated = updateProvider(providerId, {
      name,
      kind: body.kind,
      baseUrl: body.baseUrl,
      apiKey: typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      notes: body.notes,
      headers: body.headers && typeof body.headers === 'object' ? body.headers : undefined,
    });
    if (!updated) return reply.code(404).send({ error: { message: 'Provider not found.' } });
    return reply.send({ provider: publicProvider(updated) });
  });

  app.delete('/api/providers/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: providerId } = request.params as { id: string };
    const provider = getProvider(providerId);
    if (!provider) return reply.code(404).send({ error: { message: 'Provider not found.' } });

    const affected = routesUsingProvider(providerId);
    // A route that still names a deleted provider would be a broken alias, so
    // the delete is refused until the operator has seen which routes change.
    const confirmed = String((request.query as { removeTargets?: string }).removeTargets ?? '') === 'true';
    if (affected.length > 0 && !confirmed) {
      const aliases = affected.map((entry) => entry.route.alias);
      return reply.code(409).send({
        error: {
          code: 'provider_in_use',
          message: `${provider.name} is used by ${affected.length} route${affected.length === 1 ? '' : 's'}: ${aliases.join(', ')}. Delete it and remove those targets, or take it out of the routes first.`,
          routes: affected.map((entry) => ({
            id: entry.route.id,
            alias: entry.route.alias,
            enabled: Boolean(entry.route.enabled),
            removedTargets: entry.targets.length - entry.kept.length,
            remainingTargets: entry.kept.length,
            disabled: entry.kept.length === 0,
          })),
        },
      });
    }

    // One transaction: prune the provider's targets from the affected routes,
    // disable (never delete) a route that is left with none, then remove the
    // provider. Its models cascade, and unrelated routes are untouched.
    const removeProvider = db.transaction((routes: typeof affected) => {
      for (const entry of routes) {
        db.prepare('UPDATE routes SET targets = ?, enabled = ?, updated_at = ? WHERE id = ?').run(
          JSON.stringify(entry.kept),
          entry.kept.length === 0 ? 0 : entry.route.enabled,
          nowMs(),
          entry.route.id,
        );
      }
      deleteProvider(providerId);
    });
    removeProvider(affected);

    return reply.send({
      ok: true,
      routesUpdated: affected.length,
      routesDisabled: affected.filter((entry) => entry.kept.length === 0).map((entry) => entry.route.alias),
    });
  });

  app.post('/api/providers/:id/test', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: providerId } = request.params as { id: string };
    const provider = getProvider(providerId);
    if (!provider) return reply.code(404).send({ error: { message: 'Provider not found.' } });
    const cloud = provider.kind === 'openai' && workersAI(provider.base_url);
    const body = request.body as { confirmInference?: boolean; model?: string } | undefined;
    if (cloud && (body?.confirmInference !== true || typeof body.model !== 'string' || !body.model.trim()))
      return reply.code(400).send({ error: { message: 'Confirm inference and select a Workers AI model.' } });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    const started = Date.now();
    const record = (ok: boolean, message: string | null) => {
      const current = getProvider(providerId);
      if (!current || current.updated_at !== provider.updated_at) return false;
      db.prepare('UPDATE providers SET last_test_at = ?, last_test_ok = ?, last_test_error = ? WHERE id = ?').run(
        nowMs(),
        ok ? 1 : 0,
        message,
        providerId,
      );
      return true;
    };
    try {
      await ADAPTERS[provider.kind].probe(provider, controller.signal, cloud ? body!.model : undefined);
      if (!record(true, null)) return reply.code(409).send({ error: { message: 'Provider changed. Test the current configuration again.' } });
      return reply.send({ ok: true, latencyMs: Date.now() - started });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (cloud) {
        const status = error instanceof UpstreamError ? error.status : controller.signal.aborted ? 408 : 502;
        record(false, 'Workers AI HTTP ' + status);
        return reply.send({ ok: false, status, latencyMs: Date.now() - started });
      }
      record(false, message.slice(0, 500));
      return reply.send({
        ok: false,
        latencyMs: Date.now() - started,
        error: message,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post('/api/providers/:id/sync', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: providerId } = request.params as { id: string };
    const provider = getProvider(providerId);
    if (!provider) return reply.code(404).send({ error: { message: 'Provider not found.' } });
    let skipped = 0;
    try {
      const models = await syncProviderModels(provider, () => { skipped++; });
      return reply.send({ models: models.map(publicModel), count: models.length, ...(skipped && { skipped }) });
    } catch (error) {
      if (provider.kind === 'openai' && workersAI(provider.base_url)) {
        const status = error instanceof UpstreamError ? error.status : 502;
        return reply.code(502).send({ error: { message: 'Workers AI discovery failed.', code: error instanceof EmptyWorkersCatalog ? 'workers_empty' : 'workers_discovery_' + status } });
      }
      return reply.code(502).send({ error: { message: error instanceof Error ? error.message : String(error) } });
    }
  });

  app.get('/api/providers/:id/models', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: providerId } = request.params as { id: string };
    if (!getProvider(providerId)) return reply.code(404).send({ error: { message: 'Provider not found.' } });
    return reply.send({ models: listModels(providerId).map(publicModel) });
  });

  app.post('/api/providers/:id/models', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: providerId } = request.params as { id: string };
    const provider = getProvider(providerId);
    if (!provider) return reply.code(404).send({ error: { message: 'Provider not found.' } });
    const body = (request.body ?? {}) as Record<string, any>;
    const modelId = String(body.modelId ?? '').trim();
    if (!modelId) return reply.code(400).send({ error: { message: 'Model id is required.' } });
    if (findModel(providerId, modelId)) {
      return reply.code(409).send({ error: { message: `Model "${modelId}" already exists for this provider.` } });
    }
    if ([body.inputPrice, body.outputPrice].some(price => price !== undefined && (!Number.isFinite(price) || price < 0)))
      return reply.code(400).send({ error: { message: 'Prices must be non-negative amounts.' } });
    const model = upsertModel(providerId, modelId, {
      displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
      inputPrice: typeof body.inputPrice === 'number' ? body.inputPrice : undefined,
      outputPrice: typeof body.outputPrice === 'number' ? body.outputPrice : undefined,
    });
    return reply.code(201).send({ model: publicModel(model) });
  });

  app.patch('/api/models/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: modelRowId } = request.params as { id: string };
    const existing = db.prepare('SELECT * FROM models WHERE id = ?').get(modelRowId) as ModelRow | undefined;
    if (!existing) return reply.code(404).send({ error: { message: 'Model not found.' } });
    const body = (request.body ?? {}) as Record<string, any>;
    const inputPrice = typeof body.inputPrice === 'number' ? Math.max(0, body.inputPrice) : existing.input_price;
    const outputPrice = typeof body.outputPrice === 'number' ? Math.max(0, body.outputPrice) : existing.output_price;
    const enabled = typeof body.enabled === 'boolean' ? body.enabled : Boolean(existing.enabled);
    if (body.chatFeatures !== undefined && (getProvider(existing.provider_id)?.kind !== 'openai' ||
        !Array.isArray(body.chatFeatures) || !body.chatFeatures.every((f:string)=>chatFeatures.includes(f))))
      return reply.code(400).send({error:{message:'Unsupported chat capability.'}});
    if (body.endpoints !== undefined && (getProvider(existing.provider_id)?.kind !== 'openai' ||
        !Array.isArray(body.endpoints) || !body.endpoints.every((entry: unknown) => typeof entry === 'string' && ENDPOINTS.includes(entry))))
      return reply.code(400).send({ error: { message: 'Unsupported model endpoint.' } });
    const pricing = body.inputPrice !== undefined || body.outputPrice !== undefined;
    if (pricing && [body.inputPrice, body.outputPrice].some(value =>
      (value !== undefined || !existing.priced) && (!Number.isFinite(value) || value < 0)))
      return reply.code(400).send({ error: { message: 'Confirm both non-negative prices before enabling cost estimates.' } });
    db.transaction(() => {
      if (pricing) updateModelPricing(modelRowId, inputPrice, outputPrice, enabled);
      else if (body.enabled !== undefined) db.prepare('UPDATE models SET enabled = ? WHERE id = ?').run(Number(enabled), modelRowId);
      if (body.chatFeatures !== undefined)
        db.prepare('UPDATE models SET chat_features=? WHERE id=?').run(JSON.stringify(body.chatFeatures),modelRowId);
      if (body.endpoints !== undefined)
        db.prepare('UPDATE models SET endpoints = ? WHERE id = ?').run(JSON.stringify(body.endpoints), modelRowId);
    })();
    const updated = db.prepare('SELECT * FROM models WHERE id = ?').get(modelRowId) as ModelRow;
    return reply.send({ model: publicModel(updated) });
  });

  app.delete('/api/models/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: modelRowId } = request.params as { id: string };
    db.prepare('DELETE FROM models WHERE id = ?').run(modelRowId);
    return reply.send({ ok: true });
  });

  app.get('/api/routes', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const rows = db.prepare('SELECT * FROM routes ORDER BY alias ASC').all() as RouteRow[];
    const providers = new Map(listProviders().map((provider) => [provider.id, provider.name]));
    return reply.send({
      automatic: listProviders().filter(verified).map(p => ({
        ...scopeFor(p), local: localProvider(p), name:p.name, count:autoTargets([scopeFor(p)]).length
      })),
      routes: rows.map((row) => ({
        ...(row.strategy==='auto' && {scopes:parseTargets(row.targets)}),
        id: row.id,
        alias: row.alias,
        strategy: row.strategy,
        enabled: Boolean(row.enabled),
        description: row.description,
        targets: (row.strategy==="auto" ? autoTargets(parseTargets(row.targets)) : parseTargets(row.targets)).map((target) => ({
          ...target,
          providerName: providers.get(target.providerId) ?? 'unknown',
          circuit: circuitStatus(target),
        })),
      })),
    });
  });

  app.post('/api/routes', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const body = (request.body ?? {}) as Record<string, any>;
    const alias = String(body.alias ?? '').trim();
    const strategy = String(body.strategy ?? 'priority');
    const targets = Array.isArray(body.targets) ? (body.targets as RouteTarget[]) : [];
    if (!/^[a-z0-9][a-z0-9._:-]{1,63}$/i.test(alias)) {
      return reply.code(400).send({ error: { message: 'Alias must be 2-64 characters: letters, digits, dot, colon, hyphen or underscore.' } });
    }
    if (!VALID_STRATEGIES.includes(strategy)) {
      return reply.code(400).send({ error: { message: `Strategy must be one of ${VALID_STRATEGIES.join(', ')}.` } });
    }
    if (targets.length === 0) return reply.code(400).send({ error: { message: 'Add at least one target.' } });
    const invalid = strategy === 'auto' ? validateScopes(targets) : validateTargets(targets);
    if (invalid) return reply.code(400).send({ error: { message: invalid } });
    if (db.prepare('SELECT 1 FROM routes WHERE alias = ?').get(alias)) {
      return reply.code(409).send({ error: { message: `An alias named "${alias}" already exists.` } });
    }
    db.prepare('INSERT INTO routes (id, alias, strategy, targets, enabled, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      id('rte'),
      alias,
      strategy,
      JSON.stringify(strategy === 'auto' ? targets.map(t => scopeFor(getProvider(t.providerId)!)) : targets),
      body.enabled === false ? 0 : 1,
      typeof body.description === 'string' ? body.description : null,
      nowMs(),
      nowMs(),
    );
    return reply.code(201).send({ ok: true });
  });

  app.patch('/api/routes/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: routeId } = request.params as { id: string };
    const existing = db.prepare('SELECT * FROM routes WHERE id = ?').get(routeId) as RouteRow | undefined;
    if (!existing) return reply.code(404).send({ error: { message: 'Route not found.' } });
    const body = (request.body ?? {}) as Record<string, any>;
    const existingTargets = JSON.parse(existing.targets) as RouteTarget[];
    // A pure enable/disable changes nothing else. It must work for a route whose
    // targets a provider deletion pruned — otherwise its switch is stuck — and it
    // must refuse, with a reason, to enable a route that has nothing to route to.
    const pureToggle = typeof body.enabled === 'boolean' && body.targets === undefined && body.strategy === undefined && body.description === undefined;
    if (pureToggle) {
      if (body.enabled && existingTargets.length === 0) {
        return reply.code(400).send({
          error: {
            code: 'route_without_targets',
            message: `${existing.alias} has no targets left, so it cannot be enabled. Add a target to it first.`,
          },
        });
      }
      db.prepare('UPDATE routes SET enabled = ?, updated_at = ? WHERE id = ?').run(body.enabled ? 1 : 0, nowMs(), routeId);
      return reply.send({
        ok: true,
        route: { id: routeId, alias: existing.alias, enabled: body.enabled, targetCount: existingTargets.length },
      });
    }
    const strategy = body.strategy ?? existing.strategy;
    if (!VALID_STRATEGIES.includes(strategy)) {
      return reply.code(400).send({ error: { message: `Strategy must be one of ${VALID_STRATEGIES.join(', ')}.` } });
    }
    if ((existing.strategy==='auto') !== (strategy==='auto') && !Array.isArray(body.targets))
      return reply.code(400).send({error:{message:'Select targets when changing routing mode.'}});
    const targets = Array.isArray(body.targets) ? (body.targets as RouteTarget[]) : existingTargets;
    if (targets.length === 0) return reply.code(400).send({ error: { message: 'Add at least one target.' } });
    const invalid = strategy === 'auto' ? validateScopes(targets) : validateTargets(targets);
    if (invalid) return reply.code(400).send({ error: { message: invalid } });
    const enabled = typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : existing.enabled;
    db.prepare('UPDATE routes SET strategy = ?, targets = ?, enabled = ?, description = ?, updated_at = ? WHERE id = ?').run(
      strategy,
      JSON.stringify(strategy === 'auto' ? targets.map(t => scopeFor(getProvider(t.providerId)!)) : targets),
      enabled,
      body.description === undefined ? existing.description : body.description,
      nowMs(),
      routeId,
    );
    return reply.send({ ok: true, route: { id: routeId, alias: existing.alias, enabled: Boolean(enabled), targetCount: targets.length } });
  });

  app.delete('/api/routes/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: routeId } = request.params as { id: string };
    db.prepare('DELETE FROM routes WHERE id = ?').run(routeId);
    return reply.send({ ok: true });
  });
}
