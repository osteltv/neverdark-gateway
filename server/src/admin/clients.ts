import type { FastifyInstance } from 'fastify';
import { db, id, nowMs } from '../db.ts';
import { requireAdmin } from './auth.ts';
import { newGatewayKey } from '../crypto.ts';
import { listClientDefinitions } from '../clients/registry.ts';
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
 * Usage is attributed through the key bound to the client, so a client's traffic
 * is a real aggregation of the request log rather than a guess from user agents.
 */
function usageForKey(keyId: string) {
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS requests,
              COALESCE(SUM(CASE WHEN status = 'success' THEN 0 ELSE 1 END), 0) AS errors,
              COALESCE(SUM(cost_usd), 0) AS cost,
              COALESCE(SUM(prompt_tokens), 0) AS prompt,
              COALESCE(SUM(completion_tokens), 0) AS completion,
              MAX(ts) AS lastTs
       FROM requests WHERE key_id = ?`,
    )
    .get(keyId) as { requests: number; errors: number; cost: number; prompt: number; completion: number; lastTs: number | null };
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

function clientIds(): string[] {
  return listClientDefinitions('http://localhost').map((client) => client.id);
}

export async function registerClientRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/clients', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const baseUrl = gatewayBaseUrl();
    const clients = listClientDefinitions(baseUrl).map((client) => {
      const key = keyForClient(client.id);
      return { ...client, key: key ? publicKey(key) : null, usage: key ? usageForKey(key.id) : null };
    });
    return reply.send({ baseUrl, clients });
  });

  app.post('/api/clients/:id/provision', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: clientId } = request.params as { id: string };
    if (!clientIds().includes(clientId)) {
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

    const definition = listClientDefinitions(gatewayBaseUrl()).find((client) => client.id === clientId);
    const generated = newGatewayKey();
    const keyId = id('key');
    const name = `${definition?.name ?? clientId} key`;
    db.prepare(
      'INSERT INTO api_keys (id, name, key_hash, key_prefix, budget_usd, spend_usd, enabled, created_at, request_count, client) VALUES (?, ?, ?, ?, ?, 0, 1, ?, 0, ?)',
    ).run(keyId, name, generated.hash, generated.prefix, budget, nowMs(), clientId);
    return reply.code(201).send({ id: keyId, name, key: generated.key, budgetUsd: budget, rotated: false });
  });

  app.delete('/api/clients/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: clientId } = request.params as { id: string };
    if (!clientIds().includes(clientId)) {
      return reply.code(404).send({ error: { message: 'Unknown client.' } });
    }
    const result = db.prepare('DELETE FROM api_keys WHERE client = ?').run(clientId);
    return reply.send({ ok: true, revoked: result.changes });
  });
}
