import { findModel } from '../providers/index.ts';
import { revokeLocalResponses } from '../gateway/responses.ts';
import { parseBudget, publicBudget } from '../settings.ts';
import type { FastifyInstance } from 'fastify';
import { resolveRoute } from '../routing.ts';
import { explicitAgentTarget, knownAgentTargets } from '../gateway/agent.ts';
import { db, id, nowMs, getSetting, setSetting } from '../db.ts';
import { requireAdmin } from './auth.ts';
import { newGatewayKey } from '../crypto.ts';
import { customClientDefinition, listClientDefinitions } from '../clients/registry.ts';
import {
  clientDisplayName,
  createCustomClient,
  createCustomClientWithKey,
  deleteCustomClient,
  findCustomClient,
  findCustomClientByName,
  isKnownClient,
  isPresetClient,
  listCustomClients,
  validateClientName,
} from '../clients/store.ts';
import { readDefaultKeyBudgetUsd } from '../settings.ts';
import { detectedLauncher } from '../clients/detection.ts';
import { gatewayBaseUrl } from './system.ts';

interface ClientKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  budget_usd: number;
  spend_usd: number;
  enabled: number;
  created_at: number;
  last_used_at: number | null;
  request_count: number;
  client: string | null;
}

function keyForClient(clientId: string): ClientKeyRow | undefined {
  return db.prepare('SELECT * FROM api_keys WHERE client = ? ORDER BY created_at DESC LIMIT 1').get(clientId) as ClientKeyRow | undefined;
}

/**
 * Usage is a property of the client, not of one key row: every request records
 * the client its authenticated key belongs to, so rotating or revoking a key
 * never rewrites the client's history. Rows written before that column existed
 * are attributed through their key instead.
 */
function usageForClient(clientId: string) {
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS requests,
              COALESCE(SUM(CASE WHEN status = 'success' THEN 0 ELSE 1 END), 0) AS errors,
              COALESCE(SUM(cost_usd), 0) AS cost,
              COALESCE(SUM(prompt_tokens), 0) AS prompt,
              COALESCE(SUM(completion_tokens), 0) AS completion,
              COUNT(CASE WHEN usage_reported IS NOT 1 THEN 1 END) AS missingUsage,
              COUNT(CASE WHEN unpriced=1 OR provider_id IS NULL THEN 1 END) AS missingPrice,
              MAX(CASE WHEN status='success' THEN ts END) AS lastSuccess,
              MAX(ts) AS lastTs
       FROM requests
       WHERE client_id = ?
          OR (client_id IS NULL AND key_id IN (SELECT id FROM api_keys WHERE client = ?))`,
    )
    .get(clientId, clientId) as { requests: number; errors: number; cost: number; prompt: number; completion: number; missingUsage: number; missingPrice: number; lastSuccess: number | null; lastTs: number | null };
  return {
    requests: totals.requests,
    errors: totals.errors,
    missingUsage: totals.missingUsage,
    missingPrice: totals.missingPrice,
    lastSuccessAt: totals.lastSuccess,
    costUsd: totals.cost,
    promptTokens: totals.prompt,
    completionTokens: totals.completion,
    lastRequestAt: totals.lastTs,
  };
}

function publicKey(row: ClientKeyRow) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.key_prefix,
    budgetUsd: publicBudget(row.budget_usd),
    spendUsd: row.spend_usd,
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    requestCount: row.request_count,
  };
}

function withUsage<T extends { id: string }>(definition: T) {
  const key = keyForClient(definition.id);
  return { ...definition, detected: detectedLauncher(definition.id), key: key ? publicKey(key) : null, usage: usageForClient(definition.id) };
}

/**
 * A model name this gateway can actually resolve, used in the client examples.
 *
 * A real route alias comes first because that is the name clients should use;
 * otherwise a real `provider/model` from the enabled catalogue. `null` means the
 * instance has neither, so no example may name one.
 */
function exampleModel(): string | null {
  const route = db
    .prepare('SELECT alias FROM routes WHERE enabled = 1 ORDER BY created_at ASC LIMIT 1')
    .get() as { alias: string } | undefined;
  if (route) return route.alias;
  const model = db
    .prepare(
      `SELECT p.name AS provider, m.model_id AS model
         FROM models m JOIN providers p ON p.id = m.provider_id
        WHERE m.enabled = 1 AND p.enabled = 1
        ORDER BY p.name ASC, m.model_id ASC LIMIT 1`,
    )
    .get() as { provider: string; model: string } | undefined;
  return model ? `${model.provider}/${model.model}` : null;
}

export async function registerClientRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/clients', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const baseUrl = gatewayBaseUrl();
    const responseModels = db.prepare(
      "SELECT p.name || '/' || m.model_id AS name FROM models m JOIN providers p ON p.id=m.provider_id " +
      "WHERE p.enabled=1 AND p.kind='openai' AND m.enabled=1 AND EXISTS " +
      "(SELECT 1 FROM json_each(COALESCE(m.endpoints,'[]')) WHERE value='responses') ORDER BY name"
    ).pluck().all() as string[];
    const aliases=db.prepare("SELECT alias FROM routes WHERE enabled=1 AND strategy='auto' ORDER BY alias").pluck().all() as string[];
    responseModels.unshift(...aliases.filter(alias=>resolveRoute(alias,undefined,target=>
      JSON.parse(findModel(target.providerId,target.model)?.endpoints ?? '[]').includes('responses')).targets.length));
    const options = { exampleModel: exampleModel(), responseModels };
    // Presets first so the built-in integrations keep their place, then the
    // operator's own registrations in the order they were added.
    const clients = [
      ...listClientDefinitions(baseUrl, options).filter(item => !findCustomClient(item.id)).map(withUsage),
      ...listCustomClients().map((client) => withUsage({
        ...customClientDefinition(baseUrl,client,options),
        agentTarget:getSetting('agentTarget:'+client.id),
      })),
    ];
    return reply.header('Cache-Control','no-store').send({ baseUrl, clients });
  });

  // This is a saved client example only. It never overrides a request or mutates a route.
  app.patch('/api/clients/:id/agent-target',{bodyLimit:8192},async(request,reply)=>{
    if (!requireAdmin(request,reply)) return;
    const {id:client}=request.params as {id:string};
    if (!findCustomClient(client)) return reply.code(404).send({error:{message:'Unknown custom client.'}});
    const body=request.body as {model?:unknown};
    const model=body?.model;
    if ((model!==null && (typeof model!=='string'||!model.trim())) || Object.keys(body).length!==1)
      return reply.code(400).send({error:{message:'Select a model or clear the configuration.'}});
    const setting='agentTarget:'+client;
    if (model===null) db.prepare('DELETE FROM settings WHERE key=?').run(setting);
    else {
      const route=resolveRoute(model);
      if (!route.targets.length || !(route.alias?knownAgentTargets(route.targets):explicitAgentTarget(model)))
        return reply.code(404).send({error:{message:'Unknown model or route.'}});
      setSetting(setting,model);
    }
    return reply.send({agentTarget:model});
  });

  // Register any application as a client. The presets are templates; this is the
  // path a client the gateway has never heard of takes, and it is the same one
  // the dashboard uses.
  app.post('/api/clients', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const body = (request.body ?? {}) as { name?: unknown; budgetUsd?: unknown; provision?: unknown };
    const { name, clientId, error } = validateClientName(body.name);
    if (error) return reply.code(400).send({ error: { message: error } });
    if (findCustomClient(clientId) || findCustomClientByName(name)) {
      return reply.code(409).send({ error: { message: `A client named "${name}" is already registered.` } });
    }

    // Registering and issuing the first key in one request is the safe path: the
    // registration and its key are written in a single transaction, so a failure
    // can never leave a client behind that holds no key.
    const wantsKey = body.provision === true || body.budgetUsd !== undefined;
    if (!wantsKey) {
      const client = createCustomClient(clientId, name);
      return reply.code(201).send({ client, baseUrl: gatewayBaseUrl() });
    }

    const budget = body.budgetUsd === undefined ? readDefaultKeyBudgetUsd() : parseBudget(body.budgetUsd);
    if (budget === null) {
      return reply.code(400).send({
        error: { message: 'Enter unlimited or a non-negative USD amount. Omit it to use the default.' },
      });
    }

    const generated = newGatewayKey();
    const client = createCustomClientWithKey(clientId, name, {
      hash: generated.hash,
      prefix: generated.prefix,
      budgetUsd: budget,
    });
    return reply.code(201).send({ client, key: generated.key, budgetUsd: publicBudget(budget), baseUrl: gatewayBaseUrl() });
  });

  app.post('/api/clients/:id/provision', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: clientId } = request.params as { id: string };
    if (!isKnownClient(clientId)) {
      return reply.code(404).send({ error: { message: 'Unknown client.' } });
    }

    const body = (request.body ?? {}) as { budgetUsd?: number; rotate?: boolean };
    const existing = keyForClient(clientId);
    if (body.budgetUsd !== undefined && parseBudget(body.budgetUsd) === null) {
      return reply.code(400).send({ error: { message: 'Enter a non-negative numeric budget.' } });
    }
    const budget = parseBudget(body.budgetUsd) ?? existing?.budget_usd ?? (clientId==='jael' ? 0 : readDefaultKeyBudgetUsd());
    if (existing) {
      db.prepare('UPDATE api_keys SET budget_usd = ? WHERE id = ?').run(budget, existing.id);
      if (body.rotate !== true) {
        return reply.send({ id: existing.id, name: existing.name, budgetUsd: publicBudget(budget), rotated: false });
      }
      // Only the hash is stored, so a lost key is replaced rather than recovered.
      const replacement = newGatewayKey();
      db.prepare('UPDATE api_keys SET key_hash = ?, key_prefix = ? WHERE id = ?').run(replacement.hash, replacement.prefix, existing.id);
      revokeLocalResponses(existing.id);
      return reply.send({ id: existing.id, name: existing.name, key: replacement.key, budgetUsd: publicBudget(budget), rotated: true });
    }

    const generated = newGatewayKey();
    const keyId = id('key');
    const name = `${clientDisplayName(clientId) ?? clientId} key`;
    db.prepare(
      'INSERT INTO api_keys (id, name, key_hash, key_prefix, budget_usd, spend_usd, enabled, created_at, request_count, client) VALUES (?, ?, ?, ?, ?, 0, 1, ?, 0, ?)',
    ).run(keyId, name, generated.hash, generated.prefix, budget, nowMs(), clientId);
    return reply.code(201).send({ id: keyId, name, key: generated.key, budgetUsd: publicBudget(budget), rotated: false });
  });

  // Revoke the key a client holds. The client itself stays listed, along with the
  // traffic it already produced.
  app.delete('/api/clients/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: clientId } = request.params as { id: string };
    if (!isKnownClient(clientId)) {
      return reply.code(404).send({ error: { message: 'Unknown client.' } });
    }
    const result = db.prepare('DELETE FROM api_keys WHERE client = ? RETURNING id').pluck().all(clientId) as string[];
    result.forEach(revokeLocalResponses);
    return reply.send({ ok: true, revoked: result.length });
  });

  // Remove a registration entirely. Presets are part of the gateway, so only a
  // client the operator registered can be removed this way.
  app.delete('/api/clients/:id/registration', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: clientId } = request.params as { id: string };
    if (!findCustomClient(clientId)) {
      return reply.code(isPresetClient(clientId) ? 400 : 404).send({
        error: {
          message: isPresetClient(clientId)
            ? 'A preset client cannot be removed. Revoke its key instead.'
            : 'Unknown client.',
        },
      });
    }
    (db.prepare('DELETE FROM api_keys WHERE client = ? RETURNING id').pluck().all(clientId) as string[]).forEach(revokeLocalResponses);
    db.prepare('DELETE FROM settings WHERE key=?').run('agentTarget:'+clientId);
    deleteCustomClient(clientId);
    return reply.send({ ok: true });
  });
}
