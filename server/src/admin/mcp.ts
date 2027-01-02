import { destination } from '../mcpTransport.ts';
import type { FastifyInstance } from 'fastify';
import { db, id, nowMs } from '../db.ts';
import { getAdmin, requireAdmin } from './auth.ts';
import { decryptSecret, encryptSecret } from '../crypto.ts';
import { resourceOperation, mcpFailure, invokeTool, discoverMcpServer, type McpTool } from '../mcp.ts';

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
    tools: Array.isArray(tools) ? tools.map(tool=>tool?.definitionHash ? tool : {...tool,executable:false}) : [],
    toolCount: Array.isArray(tools) ? tools.length : 0,
    checkedAt: row.checked_at,
    createdAt: row.created_at,
  };
}

function headersFor(row: McpRow): Record<string, string> {
  if (!row.headers_enc) return {};
  try {
    return JSON.parse(decryptSecret(row.headers_enc)) as Record<string, string>;
  } catch {
    throw new Error('Could not load MCP authentication.');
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
    try { await destination(url); }
    catch { return reply.code(400).send({ error: { message: 'Use a reachable public MCP endpoint.' } }); }
    const parsed = URL.canParse(url) ? new URL(url) : null;
    if (!parsed || parsed.username || parsed.password || parsed.search || parsed.hash)
      return reply.code(400).send({ error: { message: 'Use a plain endpoint URL and provide credentials separately.' } });
    if (body.headers && Object.entries(body.headers).some(([key, value]) =>
      !/^(authorization|x-api-key)$/i.test(key) || typeof value !== 'string' || /[\r\n]/.test(value)))
      return reply.code(400).send({ error: { message: 'Use Authorization or X-API-Key.' } });
    if (parsed.protocol!=='https:' && body.headers && Object.keys(body.headers).length)
      return reply.code(400).send({error:{message:'Credentials require HTTPS.'}});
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

    if (!row.enabled) return reply.code(409).send({ error: { message: 'Server is disabled.' } });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException('Timeout','TimeoutError')), 20_000);
    const disconnect = () => controller.abort();
    reply.raw.once('close',disconnect);
    try {
      const result = await discoverMcpServer(row.url, headersFor(row), controller.signal);
      controller.signal.throwIfAborted();
      db.prepare('UPDATE mcp_servers SET status = ?, last_error = NULL, tools = ?, checked_at = ? WHERE id = ?').run(
        'connected',
        JSON.stringify(result.tools),
        Math.max(nowMs(), (row.checked_at ?? 0)+1),
        serverId,
      );
      const updated = db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(serverId) as McpRow;
      return reply.header('Cache-Control','no-store').send({ server: publicServer(updated), serverInfo: result.serverInfo,
        protocolVersion: result.protocolVersion, pageMetadata:result.pageMetadata });
    } catch (error) {
      if (reply.raw.destroyed) return;
      const failure=mcpFailure(error,controller.signal);
      const message=failure.error.message;
      db.prepare('UPDATE mcp_servers SET status = ?, last_error = ?, checked_at = ? WHERE id = ?').run('error', message.slice(0, 400), nowMs(), serverId);
      const updated = db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(serverId) as McpRow;
      return reply.code(failure.status).send({ server: publicServer(updated), error: failure.error });
    } finally {
      clearTimeout(timer);
      reply.raw.off('close',disconnect);
    }
  });

  app.post('/api/mcp/:id/resources',{bodyLimit:16384},async(request,reply)=>{
    if (!requireAdmin(request,reply)) return;
    reply.header('Cache-Control','no-store');
    const {id}=request.params as {id:string};
    const rowFor=()=>db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id) as McpRow|undefined;
    const row=rowFor();
    const body=request.body as Record<string,unknown>;
    const op=body?.operation;
    if (!row?.enabled || row.status!=='connected' || body?.checkedAt!==row.checked_at ||
        body?.confirmed!==true || (op!=='list' && op!=='templates' && op!=='read') ||
        (op==='read' && typeof body.uri!=='string') ||
        (('uriTemplate' in body || 'variables' in body) && (typeof body.uriTemplate!=='string' ||
          !body.variables || typeof body.variables!=='object' || Array.isArray(body.variables))) ||
        Object.keys(body).some(k=>!['operation','checkedAt','confirmed'].includes(k) && !(op==='read' && ['uri','uriTemplate','variables'].includes(k))))
      return reply.code(400).send({error:{message:'Refresh and confirm a resource operation.'}});
    const controller=new AbortController();
    const disconnect=()=>controller.abort();
    reply.raw.once('close',disconnect);
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
    try {
      const result=await resourceOperation(row.url,headersFor(row),signal,op,body.uri as string|undefined,()=>{
        const current=rowFor();
        return Boolean(getAdmin(request) && current?.enabled && current.status==='connected' &&
          current.checked_at===row.checked_at && current.url===row.url && current.headers_enc===row.headers_enc);
      },typeof body.uriTemplate==='string'?{uriTemplate:body.uriTemplate,variables:body.variables as Record<string,string>}:undefined);
      signal.throwIfAborted();
      return reply.send(result);
    } catch(error) {
      if (reply.raw.destroyed) return;
      const failure=mcpFailure(error,signal);
      return reply.code(failure.status).send({error:failure.error});
    } finally { reply.raw.off('close',disconnect); }
  });

  app.post('/api/mcp/:id/call', { bodyLimit: 65536 }, async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id } = request.params as { id: string };
    const row = db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id) as McpRow | undefined;
    if (!row?.enabled || row.status !== 'connected') return reply.code(409).send({ error: { message: 'Refresh the server first.' } });
    const body = request.body as { name?: string; arguments?: unknown; confirmed?: boolean; checkedAt?: number; clientFormat?:unknown; callId?:unknown };
    const format=body?.clientFormat;
    const callId=body?.callId;
    if ((format!==undefined || callId!==undefined) && ((format!=='chat' && format!=='responses') ||
        typeof callId!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(callId)))
      return reply.code(400).send({error:{code:'mcp_conversion',message:'Choose chat or responses and supply the original call ID.'}});
    const tool = publicServer(row).tools.find(item => item.name === body?.name);
    if (!tool?.executable || body.confirmed !== true || body.checkedAt !== row.checked_at)
      return reply.code(400).send({ error: { message: 'Refresh and confirm a supported tool.' } });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException('Timeout','TimeoutError')), 20000);
    const disconnect = () => controller.abort();
    reply.raw.once('close', disconnect);
    try {
      const result = await invokeTool(row.url, headersFor(row), tool, body.arguments, controller.signal, ()=>{
        // Discovery can take seconds. Removal, refresh or revocation during it
        // invalidates the original confirmation before any tool call is sent.
        const current=db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id) as McpRow | undefined;
        return Boolean(getAdmin(request) && current?.enabled && current.status==='connected' && current.checked_at===row.checked_at &&
          current.url===row.url && current.headers_enc===row.headers_enc && current.tools===row.tools);
      });
      reply.header('Cache-Control','no-store');
      if (!format) return reply.send(result);
      // The operator chooses whether to submit this inert, reversible JSON string.
      // Exclude the dashboard convenience projections (which duplicate content).
      const {text,resources,structured,...wire}=result;
      const encoded=JSON.stringify(wire);
      const clientItem=format==='chat' ? {role:'tool',tool_call_id:callId,content:encoded}
        : {type:'function_call_output',call_id:callId,output:encoded};
      return reply.send({serverId:id,toolName:tool.name,callId,result:wire,clientItem});
    } catch (error) {
      if (reply.raw.destroyed) return;
      const failure=mcpFailure(error,controller.signal);
      return reply.code(failure.status).send({error:{...failure.error,
        message:failure.error.message+' Check remote effects before retrying.'}});
    } finally {
      clearTimeout(timer);
      reply.raw.off('close', disconnect);
    }
  });

  app.delete('/api/mcp/:id', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const { id: serverId } = request.params as { id: string };
    db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(serverId);
    return reply.send({ ok: true });
  });
}
