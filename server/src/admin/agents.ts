import type { FastifyInstance } from 'fastify';
import { db, id, nowMs } from '../db.ts';
import { requireAdmin } from './auth.ts';
import { newGatewayKey } from '../crypto.ts';
import { AGENTS, findAgent } from '../agents/registry.ts';
import { buildAgentManifest } from '../agents/manifest.ts';
import type { GatewayIdentity } from '../gateway/auth.ts';

interface AgentKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  budget_usd: number;
  spend_usd: number;
  enabled: number;
  created_at: number;
  last_used_at: number | null;
  request_count: number;
  agent: string | null;
}

function keyForAgent(agentId: string): AgentKeyRow | undefined {
  return db.prepare('SELECT * FROM api_keys WHERE agent = ? ORDER BY created_at DESC LIMIT 1').get(agentId) as AgentKeyRow | undefined;
}

function usageForKey(keyId: string) {
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS requests, COALESCE(SUM(cost_usd),0) AS cost, COALESCE(SUM(prompt_tokens),0) AS prompt,
              COALESCE(SUM(completion_tokens),0) AS completion, COALESCE(SUM(CASE WHEN status = 'success' THEN 0 ELSE 1 END),0) AS errors,
              MAX(ts) AS lastTs
       FROM requests WHERE key_id = ?`,
    )
    .get(keyId) as { requests: number; cost: number; prompt: number; completion: number; errors: number; lastTs: number | null };
  return {
    requests: totals.requests,
    errors: totals.errors,
    costUsd: totals.cost,
    promptTokens: totals.prompt,
    completionTokens: totals.completion,
    lastRequestAt: totals.lastTs,
  };
}

function identityFromKey(row: AgentKeyRow): GatewayIdentity {
  return {
    id: row.id,
    name: row.name,
    agent: row.agent,
    budgetUsd: row.budget_usd,
    spendUsd: row.spend_usd,
    requestCount: row.request_count,
  };
}

export async function registerAgentRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/agents', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const agents = AGENTS.map((agent) => {
      const key = keyForAgent(agent.id);
      return {
        id: agent.id,
        name: agent.name,
        summary: agent.summary,
        provides: agent.provides,
        key: key
          ? {
              id: key.id,
              name: key.name,
              prefix: key.key_prefix,
              budgetUsd: key.budget_usd,
              spendUsd: key.spend_usd,
              enabled: Boolean(key.enabled),
              createdAt: key.created_at,
              lastUsedAt: key.last_used_at,
              requestCount: key.request_count,
            }
          : null,
        usage: key ? usageForKey(key.id) : null,
        // The exact payload the agent receives, built from live gateway state.
        manifest: buildAgentManifest(key ? identityFromKey(key) : null),
      };
    });
    return reply.send({ agents });
  });

  app.post('/api/agents/:id/provision', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: agentId } = request.params as { id: string };
    const agent = findAgent(agentId);
    if (!agent) return reply.code(404).send({ error: { message: 'Unknown agent.' } });

    const body = (request.body ?? {}) as { budgetUsd?: number; rotate?: boolean };
    const budget = typeof body.budgetUsd === 'number' && body.budgetUsd > 0 ? body.budgetUsd : 0;

    const existing = keyForAgent(agent.id);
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
    const name = `${agent.name} gateway key`;
    db.prepare(
      'INSERT INTO api_keys (id, name, key_hash, key_prefix, budget_usd, spend_usd, enabled, created_at, request_count, agent) VALUES (?, ?, ?, ?, ?, 0, 1, ?, 0, ?)',
    ).run(keyId, name, generated.hash, generated.prefix, budget, nowMs(), agent.id);
    return reply.code(201).send({ id: keyId, name, key: generated.key, budgetUsd: budget, rotated: false });
  });

  app.delete('/api/agents/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: agentId } = request.params as { id: string };
    if (!findAgent(agentId)) return reply.code(404).send({ error: { message: 'Unknown agent.' } });
    db.prepare('DELETE FROM api_keys WHERE agent = ?').run(agentId);
    return reply.send({ ok: true });
  });
}
