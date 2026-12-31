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

function publicProvider(provider: ProviderRow) {
  const models = listModels(provider.id);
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
    lastTestOk: provider.last_test_ok === null ? null : Boolean(provider.last_test_ok),
    lastTestAt: provider.last_test_at,
    lastTestError: provider.last_test_error,
  };
}

function publicModel(model: ModelRow) {
  return {
    id: model.id,
    providerId: model.provider_id,
    modelId: model.model_id,
    displayName: model.display_name,
    contextWindow: model.context_window,
    inputPrice: model.input_price,
    outputPrice: model.output_price,
    priced: Boolean(model.priced),
    enabled: Boolean(model.enabled),
  };
}

const VALID_KINDS: ProviderKind[] = ['openai', 'anthropic', 'google'];
const VALID_STRATEGIES = ['priority', 'cheapest', 'fastest', 'balanced'];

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
    if (!/^https?:\/\//.test(baseUrl)) {
      return reply.code(400).send({ error: { message: 'Base URL must start with http:// or https://' } });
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

    let modelsSynced = 0;
    let syncError: string | null = null;
    if (body.syncModels !== false) {
      try {
        const models = await syncProviderModels(provider);
        modelsSynced = models.length;
      } catch (error) {
        syncError = error instanceof Error ? error.message : String(error);
      }
    }
    return reply.code(201).send({ provider: publicProvider(provider), modelsSynced, syncError });
  });

  app.patch('/api/providers/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: providerId } = request.params as { id: string };
    const body = (request.body ?? {}) as Record<string, any>;
    if (body.kind && !VALID_KINDS.includes(body.kind)) {
      return reply.code(400).send({ error: { message: `Provider kind must be one of ${VALID_KINDS.join(', ')}.` } });
    }
    if (body.baseUrl && !/^https?:\/\//.test(String(body.baseUrl))) {
      return reply.code(400).send({ error: { message: 'Base URL must start with http:// or https://' } });
    }
    const updated = updateProvider(providerId, {
      name: body.name,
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
    if (!getProvider(providerId)) return reply.code(404).send({ error: { message: 'Provider not found.' } });
    deleteProvider(providerId);
    return reply.send({ ok: true });
  });

  app.post('/api/providers/:id/test', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: providerId } = request.params as { id: string };
    const provider = getProvider(providerId);
    if (!provider) return reply.code(404).send({ error: { message: 'Provider not found.' } });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    const started = Date.now();
    const record = (ok: boolean, message: string | null) => {
      db.prepare('UPDATE providers SET last_test_at = ?, last_test_ok = ?, last_test_error = ? WHERE id = ?').run(
        nowMs(),
        ok ? 1 : 0,
        message,
        providerId,
      );
    };
    try {
      await ADAPTERS[provider.kind].probe(provider, controller.signal);
      record(true, null);
      return reply.send({ ok: true, latencyMs: Date.now() - started });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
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
    try {
      const models = await syncProviderModels(provider);
      return reply.send({ models: models.map(publicModel), count: models.length });
    } catch (error) {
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
    updateModelPricing(modelRowId, inputPrice, outputPrice, enabled);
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
      routes: rows.map((row) => ({
        id: row.id,
        alias: row.alias,
        strategy: row.strategy,
        enabled: Boolean(row.enabled),
        description: row.description,
        targets: (JSON.parse(row.targets) as RouteTarget[]).map((target) => ({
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
    const invalid = validateTargets(targets);
    if (invalid) return reply.code(400).send({ error: { message: invalid } });
    if (db.prepare('SELECT 1 FROM routes WHERE alias = ?').get(alias)) {
      return reply.code(409).send({ error: { message: `An alias named "${alias}" already exists.` } });
    }
    db.prepare('INSERT INTO routes (id, alias, strategy, targets, enabled, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      id('rte'),
      alias,
      strategy,
      JSON.stringify(targets),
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
    const strategy = body.strategy ?? existing.strategy;
    if (!VALID_STRATEGIES.includes(strategy)) {
      return reply.code(400).send({ error: { message: `Strategy must be one of ${VALID_STRATEGIES.join(', ')}.` } });
    }
    const targets = Array.isArray(body.targets) ? (body.targets as RouteTarget[]) : (JSON.parse(existing.targets) as RouteTarget[]);
    if (targets.length === 0) return reply.code(400).send({ error: { message: 'Add at least one target.' } });
    const invalid = validateTargets(targets);
    if (invalid) return reply.code(400).send({ error: { message: invalid } });
    db.prepare('UPDATE routes SET strategy = ?, targets = ?, enabled = ?, description = ?, updated_at = ? WHERE id = ?').run(
      strategy,
      JSON.stringify(targets),
      typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : existing.enabled,
      body.description === undefined ? existing.description : body.description,
      nowMs(),
      routeId,
    );
    return reply.send({ ok: true });
  });

  app.delete('/api/routes/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: routeId } = request.params as { id: string };
    db.prepare('DELETE FROM routes WHERE id = ?').run(routeId);
    return reply.send({ ok: true });
  });
}
