import type { FastifyInstance } from 'fastify';
import { db, id, nowMs } from '../db.ts';
import { requireAdmin } from './auth.ts';
import { decryptSecret, encryptSecret } from '../crypto.ts';
import { discoverMcpServer, type McpTool } from '../mcp.ts';

interface McpRow {
  id: string;
  name: string;
  url: string;
  headers_enc: string | null;
  enabled: number;
  status: string;
  last_error: string | null;
  tools: string | null;
  checked_at: number | null;
  created_at: number;
}

function publicServer(row: McpRow) {
  let tools: McpTool[] = [];
  try {
    tools = row.tools ? (JSON.parse(row.tools) as McpTool[]) : [];
  } catch {
    tools = [];
  }
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    enabled: Boolean(row.enabled),
    status: row.status,
    lastError: row.last_error,
    tools,
    toolCount: tools.length,
    checkedAt: row.checked_at,
    createdAt: row.created_at,
  };
}

function headersFor(row: McpRow): Record<string, string> {
  if (!row.headers_enc) return {};
  try {
    return JSON.parse(decryptSecret(row.headers_enc)) as Record<string, string>;
  } catch {
    return {};
  }
}

export async function registerMcpRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/mcp', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const rows = db.prepare('SELECT * FROM mcp_servers ORDER BY created_at DESC').all() as McpRow[];
    return reply.send({ servers: rows.map(publicServer) });
  });

  app.post('/api/mcp', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const body = (request.body ?? {}) as { name?: string; url?: string; headers?: Record<string, string> };
    const name = String(body.name ?? '').trim();
    const url = String(body.url ?? '').trim();
    if (name.length < 2) return reply.code(400).send({ error: { message: 'Give the server a name.' } });
    if (!/^https?:\/\//.test(url)) return reply.code(400).send({ error: { message: 'Server URL must start with http:// or https://' } });
    const serverId = id('mcp');
    db.prepare(
      'INSERT INTO mcp_servers (id, name, url, headers_enc, enabled, status, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)',
    ).run(
      serverId,
      name,
      url,
      body.headers && Object.keys(body.headers).length ? encryptSecret(JSON.stringify(body.headers)) : null,
      'unchecked',
      nowMs(),
    );
    const row = db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(serverId) as McpRow;
    return reply.code(201).send({ server: publicServer(row) });
  });

  app.post('/api/mcp/:id/refresh', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: serverId } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(serverId) as McpRow | undefined;
    if (!row) return reply.code(404).send({ error: { message: 'MCP server not found.' } });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const result = await discoverMcpServer(row.url, headersFor(row), controller.signal);
      db.prepare('UPDATE mcp_servers SET status = ?, last_error = NULL, tools = ?, checked_at = ? WHERE id = ?').run(
        'connected',
        JSON.stringify(result.tools),
        nowMs(),
        serverId,
      );
      const updated = db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(serverId) as McpRow;
      return reply.send({ server: publicServer(updated), serverInfo: result.serverInfo, protocolVersion: result.protocolVersion });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      db.prepare('UPDATE mcp_servers SET status = ?, last_error = ?, checked_at = ? WHERE id = ?').run('error', message.slice(0, 400), nowMs(), serverId);
      const updated = db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(serverId) as McpRow;
      return reply.code(502).send({ server: publicServer(updated), error: { message } });
    } finally {
      clearTimeout(timer);
    }
  });

  app.delete('/api/mcp/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: serverId } = request.params as { id: string };
    db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(serverId);
    return reply.send({ ok: true });
  });
}
