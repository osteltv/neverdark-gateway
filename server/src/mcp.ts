/**
 * Minimal, real MCP client for remote servers that speak the Streamable HTTP
 * transport (JSON-RPC 2.0 over POST, answering with JSON or an SSE stream).
 *
 * Scope: discovery (`initialize` + `tools/list`). We deliberately do not claim
 * tool execution against remote servers yet.
 */

import { config } from './env.ts';

const PROTOCOL_VERSION = '2025-06-18';
// Reported to remote MCP servers during `initialize`; it must be this build's version.
const CLIENT_INFO = { name: 'neverdark-gateway', version: config.version };

export interface McpTool {
  name: string;
  description: string;
  inputSchema: unknown;
}

export interface McpDiscoveryResult {
  serverInfo: { name: string; version: string } | null;
  protocolVersion: string | null;
  tools: McpTool[];
}

interface RpcResponse {
  json: any;
  sessionId: string | null;
}

function parseSsePayload(body: string): any {
  for (const block of body.split('\n\n')) {
    for (const line of block.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('data:')) {
        const data = trimmed.slice(5).trim();
        try {
          return JSON.parse(data);
        } catch {
          /* keep looking */
        }
      }
    }
  }
  return null;
}

async function rpc(
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  sessionId: string | null,
  signal: AbortSignal,
): Promise<RpcResponse> {
  const requestHeaders: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...headers,
  };
  if (sessionId) requestHeaders['mcp-session-id'] = sessionId;

  const res = await fetch(url, { method: 'POST', headers: requestHeaders, body: JSON.stringify(payload), signal });
  const returnedSession = res.headers.get('mcp-session-id') ?? sessionId;

  if (res.status === 202 || res.status === 204) return { json: null, sessionId: returnedSession };
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`MCP server responded ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('text/event-stream')) {
    const text = await res.text();
    return { json: parseSsePayload(text), sessionId: returnedSession };
  }
  const text = await res.text();
  if (!text.trim()) return { json: null, sessionId: returnedSession };
  try {
    return { json: JSON.parse(text), sessionId: returnedSession };
  } catch {
    throw new Error('MCP server returned a response that was not JSON');
  }
}

export async function discoverMcpServer(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<McpDiscoveryResult> {
  const init = await rpc(
    url,
    headers,
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO } },
    null,
    signal,
  );
  if (init.json?.error) throw new Error(init.json.error.message ?? 'MCP initialize failed');

  await rpc(url, headers, { jsonrpc: '2.0', method: 'notifications/initialized' }, init.sessionId, signal);

  const listed = await rpc(url, headers, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.sessionId, signal);
  if (listed.json?.error) throw new Error(listed.json.error.message ?? 'MCP tools/list failed');

  const tools: McpTool[] = Array.isArray(listed.json?.result?.tools)
    ? listed.json.result.tools.map((tool: any) => ({
        name: String(tool?.name ?? ''),
        description: String(tool?.description ?? ''),
        inputSchema: tool?.inputSchema ?? null,
      })).filter((tool: McpTool) => tool.name.length > 0)
    : [];

  return {
    serverInfo: init.json?.result?.serverInfo ?? null,
    protocolVersion: init.json?.result?.protocolVersion ?? null,
    tools,
  };
}
