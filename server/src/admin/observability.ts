import type { FastifyInstance } from 'fastify';
import { db, id, nowMs } from '../db.ts';
import { requireAdmin } from './auth.ts';
import { newGatewayKey } from '../crypto.ts';
import { readDefaultKeyBudgetUsd } from '../settings.ts';
import { clientNameIndex, createCustomClient, findCustomClient, findCustomClientByName, isKnownClient, validateClientName } from '../clients/store.ts';

/**
 * Resolve a client name supplied when creating a key to a registration id,
 * registering the client when it is new. The key is then bound to a client the
 * gateway knows, so its traffic has one place to be attributed to.
 */
function bindKeyToClient(raw: string): { clientId: string; error: null } | { clientId: null; error: string } {
  const value = raw.trim().slice(0, 60);
  if (isKnownClient(value)) return { clientId: value, error: null };
  const { name, clientId, error } = validateClientName(value);
  if (error) return { clientId: null, error };
  const existing = findCustomClient(clientId) ?? findCustomClientByName(name);
  if (existing) return { clientId: existing.id, error: null };
  return { clientId: createCustomClient(clientId, name).id, error: null };
}

interface RequestRow {
  id: string;
  ts: number;
  key_id: string | null;
  key_name: string | null;
  client_id: string | null;
  alias: string | null;
  strategy: string | null;
  provider_id: string | null;
  provider_name: string | null;
  model: string | null;
  endpoint: string;
  status: string;
  http_status: number | null;
  error: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  cost_usd: number;
  usage_reported: number | null;
  unpriced: number;
  latency_ms: number;
  ttft_ms: number | null;
  stream: number;
  attempts: string | null;
  client: string | null;
}

function publicRequest(row: RequestRow, clientNames: Map<string, string> = clientNameIndex()) {
  let attempts: unknown = [];
  try {
    attempts = row.attempts ? JSON.parse(row.attempts) : [];
  } catch {
    attempts = [];
  }
  return {
    id: row.id,
    ts: row.ts,
    keyName: row.key_name,
    // The client the authenticated key is bound to — the trustworthy attribution.
    clientId: row.client_id,
    clientName: row.client_id ? (clientNames.get(row.client_id) ?? row.client_id) : null,
    alias: row.alias,
    strategy: row.strategy,
    providerName: row.provider_name,
    model: row.model,
    endpoint: row.endpoint,
    status: row.status,
    httpStatus: row.http_status,
    error: row.error,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    costUsd: row.cost_usd,
    // True when the model had no configured price, so costUsd is unknown, not zero.
    usageReported: row.usage_reported == null ? row.prompt_tokens + row.completion_tokens > 0 : Boolean(row.usage_reported),
    unpriced: Boolean(row.unpriced),
    latencyMs: row.latency_ms,
    ttftMs: row.ttft_ms,
    stream: Boolean(row.stream),
    // The client name is a guess derived from the request's user agent. It is not
    // the client a key is bound to; that binding lives on the key itself.
    clientLabel: row.client,
    attempts,
  };
}

function rangeToMs(range: string): number {
  switch (range) {
    case '1h':
      return 60 * 60 * 1000;
    case '7d':
      return 7 * 24 * 60 * 60 * 1000;
    case '30d':
      return 30 * 24 * 60 * 60 * 1000;
    case '24h':
    default:
      return 24 * 60 * 60 * 1000;
  }
}

export async function registerObservabilityRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/keys', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const rows = db.prepare('SELECT * FROM api_keys ORDER BY created_at DESC').all() as any[];
    return reply.send({
      keys: rows.map((row) => ({
        id: row.id,
        name: row.name,
        prefix: row.key_prefix,
        budgetUsd: row.budget_usd,
        spendUsd: row.spend_usd,
        enabled: Boolean(row.enabled),
        client: row.client ?? null,
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at,
        requestCount: row.request_count,
      })),
    });
  });

  app.post('/api/keys', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const body = (request.body ?? {}) as { name?: string; budgetUsd?: number; client?: string };
    const name = String(body.name ?? '').trim();
    if (name.length < 2) return reply.code(400).send({ error: { message: 'Give the key a name of at least 2 characters.' } });
    // An explicitly supplied budget always wins — including an explicit 0, which
    // means "no budget configured" and must not be silently replaced by the
    // default. Only a field that is genuinely absent falls back to the default.
    // This is validated before anything is written: a refused request must not
    // leave a client registered behind it.
    const supplied = (body as { budgetUsd?: unknown }).budgetUsd;
    let budget: number;
    if (supplied === undefined) {
      budget = readDefaultKeyBudgetUsd();
    } else if (typeof supplied === 'number' && Number.isFinite(supplied) && supplied >= 0) {
      budget = supplied;
    } else {
      // Null, a string, a negative number or anything else is refused rather
      // than quietly becoming the default budget.
      return reply.code(400).send({
        error: { message: 'Budget must be a number of US dollars, zero or more. Omit it to use the default budget.' },
      });
    }
    // A key can be bound to a client, but the binding always resolves to a
    // registration: a client the gateway does not know yet is registered here, so
    // there is no unmanaged way to label traffic. Registering that client and
    // writing the key happen in one transaction, so a failure cannot leave a
    // registration whose key never landed.
    const generated = newGatewayKey();
    const create = db.transaction((): { client: string | null; error: string | null } => {
      let client: string | null = null;
      if (typeof body.client === 'string' && body.client.trim()) {
        const bound = bindKeyToClient(body.client);
        if (bound.error) return { client: null, error: bound.error };
        client = bound.clientId;
      }
      db.prepare(
        'INSERT INTO api_keys (id, name, key_hash, key_prefix, budget_usd, spend_usd, enabled, created_at, request_count, client) VALUES (?, ?, ?, ?, ?, 0, 1, ?, 0, ?)',
      ).run(id('key'), name, generated.hash, generated.prefix, budget, nowMs(), client);
      return { client, error: null };
    });
    const created = create();
    if (created.error) return reply.code(400).send({ error: { message: created.error } });
    return reply.code(201).send({ key: generated.key, name, budgetUsd: budget, client: created.client });
  });

  app.patch('/api/keys/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: keyId } = request.params as { id: string };
    const existing = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(keyId) as any;
    if (!existing) return reply.code(404).send({ error: { message: 'Key not found.' } });
    const body = (request.body ?? {}) as { name?: string; budgetUsd?: number; enabled?: boolean };
    if (body.budgetUsd !== undefined && (!Number.isFinite(body.budgetUsd) || body.budgetUsd < 0)) {
      return reply.code(400).send({ error: { message: 'Enter a non-negative numeric budget.' } });
    }
    db.prepare('UPDATE api_keys SET name = ?, budget_usd = ?, enabled = ? WHERE id = ?').run(
      typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name,
      typeof body.budgetUsd === 'number' ? Math.max(0, body.budgetUsd) : existing.budget_usd,
      typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : existing.enabled,
      keyId,
    );
    return reply.send({ ok: true });
  });

  app.post('/api/keys/:id/rotate', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id } = request.params as { id: string };
    const replacement = newGatewayKey();
    const result = db.prepare('UPDATE api_keys SET key_hash = ?, key_prefix = ? WHERE id = ?')
      .run(replacement.hash, replacement.prefix, id);
    if (!result.changes) return reply.code(404).send({ error: { message: 'Key not found.' } });
    return reply.header('Cache-Control', 'no-store').send({ key: replacement.key });
  });

  app.post('/api/keys/:id/reset-spend', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: keyId } = request.params as { id: string };
    db.prepare('UPDATE api_keys SET spend_usd = 0 WHERE id = ?').run(keyId);
    return reply.send({ ok: true });
  });

  app.delete('/api/keys/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: keyId } = request.params as { id: string };
    db.prepare('DELETE FROM api_keys WHERE id = ?').run(keyId);
    return reply.send({ ok: true });
  });

  app.get('/api/requests', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const query = request.query as { limit?: string; offset?: string; status?: string; search?: string; client?: string };
    const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 200);
    // `offset` is additive: an existing caller that sends only `limit` gets the
    // same first page it always did, plus `hasMore` telling it whether older
    // records exist beyond it.
    const offset = Math.max(Number(query.offset ?? 0) || 0, 0);
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (query.status === 'success' || query.status === 'error') {
      clauses.push('status = ?');
      params.push(query.status);
    }
    if (query.client) {
      // Rows recorded before the client was stored on the request are attributed
      // through the key they were made with.
      clauses.push('(client_id = ? OR (client_id IS NULL AND key_id IN (SELECT id FROM api_keys WHERE client = ?)))');
      params.push(query.client, query.client);
    }
    if (query.search) {
      clauses.push('(model LIKE ? OR alias LIKE ? OR provider_name LIKE ? OR endpoint LIKE ? OR client_id LIKE ?)');
      const like = `%${query.search}%`;
      params.push(like, like, like, like, like);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    // One extra row answers "is there another page?" without a second count
    // query. `id` breaks ties between records written in the same millisecond,
    // so a page boundary can never repeat or skip a row.
    const rows = db
      .prepare(`SELECT * FROM requests ${where} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, limit + 1, offset) as RequestRow[];
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const clientNames = clientNameIndex();
    // `total` counts every recorded request, ignoring the filters, and `matched`
    // counts the ones this query selects. The interface needs both: an empty page
    // from a filter over an empty log is "nothing has been recorded yet", while an
    // empty page from a filter over a populated log is "nothing matches".
    const total = (db.prepare('SELECT COUNT(*) AS n FROM requests').get() as { n: number }).n;
    const matched = clauses.length
      ? (db.prepare(`SELECT COUNT(*) AS n FROM requests ${where}`).get(...params) as { n: number }).n
      : total;
    return reply.send({
      requests: page.map((row) => publicRequest(row, clientNames)),
      hasMore,
      offset,
      limit,
      total,
      matched,
    });
  });

  app.get('/api/requests/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: requestId } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM requests WHERE id = ?').get(requestId) as RequestRow | undefined;
    if (!row) return reply.code(404).send({ error: { message: 'Request not found.' } });
    return reply.send({ request: publicRequest(row) });
  });

  app.delete('/api/requests', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    db.prepare('DELETE FROM requests').run();
    return reply.send({ ok: true });
  });

  app.get('/api/stats/overview', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const range = String((request.query as any)?.range ?? '24h');
    const since = nowMs() - rangeToMs(range);
    const clientNames = clientNameIndex();
    const rows = db.prepare('SELECT * FROM requests WHERE ts >= ? ORDER BY ts ASC').all(since) as RequestRow[];

    const successes = rows.filter((row) => row.status === 'success');
    const latencies = successes.map((row) => row.latency_ms).sort((a, b) => a - b);
    const p95 = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] ?? 0;
    const ttfts = successes.filter((row) => row.ttft_ms).map((row) => row.ttft_ms as number);

    const bucketMs = range === '1h' ? 60_000 : range === '24h' ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    const start = Math.floor(since / bucketMs) * bucketMs;
    // Include the bucket containing "now", otherwise the most recent traffic is dropped.
    const bucketCount = Math.floor((nowMs() - start) / bucketMs) + 1;
    const series = Array.from({ length: bucketCount }, (_, index) => ({
      t: start + index * bucketMs,
      requests: 0,
      errors: 0,
      cost: 0,
      latency: 0,
      latencySamples: 0,
    }));
    for (const row of rows) {
      const index = Math.min(series.length - 1, Math.max(0, Math.floor((row.ts - start) / bucketMs)));
      const bucket = series[index];
      if (!bucket) continue;
      bucket.requests += 1;
      if (row.status !== 'success') bucket.errors += 1;
      bucket.cost += row.cost_usd;
      if (row.status === 'success') {
        bucket.latency += row.latency_ms;
        bucket.latencySamples += 1;
      }
    }

    const byProvider = new Map<string, { providerName: string; requests: number; successes: number; cost: number; latency: number }>();
    for (const row of rows) {
      const name = row.provider_name ?? 'unrouted';
      const entry = byProvider.get(name) ?? { providerName: name, requests: 0, successes: 0, cost: 0, latency: 0 };
      entry.requests += 1;
      if (row.status === 'success') {
        entry.successes += 1;
        entry.latency += row.latency_ms;
      }
      entry.cost += row.cost_usd;
      byProvider.set(name, entry);
    }

    const byModel = new Map<string, { model: string; providerName: string; requests: number; cost: number }>();
    for (const row of rows) {
      const key = `${row.provider_name ?? '—'}::${row.model ?? '—'}`;
      const entry = byModel.get(key) ?? { model: row.model ?? '—', providerName: row.provider_name ?? '—', requests: 0, cost: 0 };
      entry.requests += 1;
      entry.cost += row.cost_usd;
      byModel.set(key, entry);
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const today = db
      .prepare("SELECT COALESCE(SUM(cost_usd),0) AS cost, COUNT(*) AS count FROM requests WHERE ts >= ?")
      .get(todayStart.getTime()) as { cost: number; count: number };

    return reply.send({
      range,
      totals: {
        requests: rows.length,
        missingUsage: successes.filter(row => !(row.usage_reported ?? (row.prompt_tokens + row.completion_tokens > 0))).length,
        unpriced: successes.filter(row => row.unpriced).length,
        errors: rows.length - successes.length,
        // A rate, an average or a percentile with no sample behind it is
        // unknown, not 100% and not 0 ms. The interface renders `null` as "—".
        successRate: rows.length ? successes.length / rows.length : null,
        costUsd: rows.reduce((sum, row) => sum + row.cost_usd, 0),
        promptTokens: rows.reduce((sum, row) => sum + row.prompt_tokens, 0),
        completionTokens: rows.reduce((sum, row) => sum + row.completion_tokens, 0),
        avgLatencyMs: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
        p95LatencyMs: latencies.length ? p95 : null,
        avgTtftMs: ttfts.length ? Math.round(ttfts.reduce((a, b) => a + b, 0) / ttfts.length) : null,
      },
      today: { costUsd: today.cost, requests: today.count },
      series,
      providers: [...byProvider.values()]
        .map((entry) => ({
          providerName: entry.providerName,
          requests: entry.requests,
          successRate: entry.requests ? entry.successes / entry.requests : null,
          costUsd: entry.cost,
          avgLatencyMs: entry.successes ? Math.round(entry.latency / entry.successes) : null,
        }))
        .sort((a, b) => b.requests - a.requests),
      models: [...byModel.values()].sort((a, b) => b.requests - a.requests).slice(0, 8),
      recent: rows.slice(-8).reverse().map((row) => publicRequest(row, clientNames)),
    });
  });
}
