import type { FastifyInstance } from 'fastify';
import { db, id, nowMs } from '../db.ts';
import { requireAdmin } from './auth.ts';
import { newGatewayKey } from '../crypto.ts';
import { customClientDefinition, listClientDefinitions } from '../clients/registry.ts';
import {
  clientDisplayName,
  createCustomClient,
  deleteCustomClient,
  findCustomClient,
  findCustomClientByName,
  isKnownClient,
  isPresetClient,
  listCustomClients,
  validateClientName,
} from '../clients/store.ts';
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
              MAX(ts) AS lastTs
       FROM requests
       WHERE client_id = ?
          OR (client_id IS NULL AND key_id IN (SELECT id FROM api_keys WHERE client = ?))`,
    )
    .get(clientId, clientId) as { requests: number; errors: number; cost: number; prompt: number; completion: number; lastTs: number | null };
  return {
    requests: totals.requests,
    errors: totals.errors,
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
    budgetUsd: row.budget_usd,
    spendUsd: row.spend_usd,
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    requestCount: row.request_count,
  };
}

function withUsage<T extends { id: string }>(definition: T) {
  const key = keyForClient(definition.id);
  return { ...definition, key: key ? publicKey(key) : null, usage: usageForClient(definition.id) };
}

export async function registerClientRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/clients', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const baseUrl = gatewayBaseUrl();
    // Presets first so the built-in integrations keep their place, then the
    // operator's own registrations in the order they were added.
    const clients = [
      ...listClientDefinitions(baseUrl).map(withUsage),
      ...listCustomClients().map((client) => withUsage(customClientDefinition(baseUrl, client))),
    ];
    return reply.send({ baseUrl, clients });
  });

  // Register any application as a client. The presets are templates; this is the
  // path a client the gateway has never heard of takes, and it is the same one
  // the dashboard uses.
  app.post('/api/clients', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const body = (request.body ?? {}) as { name?: unknown };
    const { name, clientId, error } = validateClientName(body.name);
    if (error) return reply.code(400).send({ error: { message: error } });
    if (findCustomClient(clientId) || findCustomClientByName(name)) {
      return reply.code(409).send({ error: { message: `A client named "${name}" is already registered.` } });
    }
    const client = createCustomClient(clientId, name);
    return reply.code(201).send({ client, baseUrl: gatewayBaseUrl() });
  });

  app.post('/api/clients/:id/provision', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: clientId } = request.params as { id: string };
    if (!isKnownClient(clientId)) {
      return reply.code(404).send({ error: { message: 'Unknown client.' } });
    }

    const body = (request.body ?? {}) as { budgetUsd?: number; rotate?: boolean };
    const budget = typeof body.budgetUsd === 'number' && body.budgetUsd > 0 ? body.budgetUsd : 0;

    const existing = keyForClient(clientId);
    if (existing) {
      db.prepare('UPDATE api_keys SET budget_usd = ?, enabled = 1 WHERE id = ?').run(budget, existing.id);
      if (body.rotate !== true) {
        return reply.send({ id: existing.id, name: existing.name, budgetUsd: budget, rotated: false });
      }
      // Only the hash is stored, so a lost key is replaced rather than recovered.
      const replacement = newGatewayKey();
      db.prepare('UPDATE api_keys SET key_hash = ?, key_prefix = ? WHERE id = ?').run(replacement.hash, replacement.prefix, existing.id);
      return reply.send({ id: existing.id, name: existing.name, key: replacement.key, budgetUsd: budget, rotated: true });
    }

    const generated = newGatewayKey();
    const keyId = id('key');
    const name = `${clientDisplayName(clientId) ?? clientId} key`;
    db.prepare(
      'INSERT INTO api_keys (id, name, key_hash, key_prefix, budget_usd, spend_usd, enabled, created_at, request_count, client) VALUES (?, ?, ?, ?, ?, 0, 1, ?, 0, ?)',
    ).run(keyId, name, generated.hash, generated.prefix, budget, nowMs(), clientId);
    return reply.code(201).send({ id: keyId, name, key: generated.key, budgetUsd: budget, rotated: false });
  });

  // Revoke the key a client holds. The client itself stays listed, along with the
  // traffic it already produced.
  app.delete('/api/clients/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: clientId } = request.params as { id: string };
    if (!isKnownClient(clientId)) {
      return reply.code(404).send({ error: { message: 'Unknown client.' } });
    }
    const result = db.prepare('DELETE FROM api_keys WHERE client = ?').run(clientId);
    return reply.send({ ok: true, revoked: result.changes });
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
    db.prepare('DELETE FROM api_keys WHERE client = ?').run(clientId);
    deleteCustomClient(clientId);
    return reply.send({ ok: true });
  });
}
