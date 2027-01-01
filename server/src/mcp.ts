import { postMcp } from './mcpTransport.ts';
/**
 * Minimal, real MCP client for remote servers that speak the Streamable HTTP
 * transport (JSON-RPC 2.0 over POST, answering with JSON or an SSE stream).
 *
 * Discovery and explicitly confirmed administrator calls. Never retry side effects.
 */

import { z } from 'zod';
import { config } from './env.ts';

const PROTOCOL_VERSION = '2025-06-18';
// Reported to remote MCP servers during `initialize`; it must be this build's version.
const CLIENT_INFO = { name: 'neverdark-gateway', version: config.version };

export interface McpTool {
  name: string;
  description: string;
  inputSchema: unknown;
  outputSchema?: unknown;
  executable: boolean;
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

function parseSsePayload(body: string, id: unknown): any {
  for (const block of body.split('\n\n')) {
    for (const line of block.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('data:')) {
        const data = trimmed.slice(5).trim();
        try {
          const message = JSON.parse(data);
          if (message.id === id) return message;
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

  if (payload.method !== 'initialize') requestHeaders['mcp-protocol-version'] = headers['mcp-protocol-version'] ?? PROTOCOL_VERSION;
  const res = await postMcp(url, requestHeaders, JSON.stringify(payload), signal);
  const returnedSession = res.headers.get('mcp-session-id') ?? sessionId;
  if (!res.ok || payload.id == null) {
    await res.body?.cancel();
    if (!res.ok) throw new Error('MCP HTTP status ' + res.status);
    return { json: null, sessionId: returnedSession };
  }
  if (!res.body) throw new Error('Empty MCP response');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const stream = res.headers.get('content-type')?.includes('text/event-stream');
  let body = '';
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      bytes += value?.byteLength ?? 0;
      if (bytes > 1024 * 1024) throw new Error('MCP response exceeds 1 MiB');
      body += decoder.decode(value, { stream: !done });
      if (stream || done) {
        const json: any = stream ? parseSsePayload(body.replace(/\r\n/g, '\n'), payload.id) : JSON.parse(body);
        if (json && json.id === payload.id && json.jsonrpc === '2.0' && !json.error && json.result) {
          const encoded = JSON.stringify(json);
          if (Object.entries(headers).some(([k, v]) => k !== 'mcp-protocol-version' && v &&
              encoded.includes(v.replace(/^Bearer /i, '')))) throw new Error('MCP echoed credentials');
          return { json, sessionId: returnedSession };
        }
        if (json || done) throw new Error('MCP request failed or returned an invalid response');
      }
    }
  } finally {
    await reader.cancel();
  }
}

async function openSession(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
) {
  const init = await rpc(
    url,
    headers,
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO } },
    null,
    signal,
  );
  if (!['2024-11-05', '2025-03-26', PROTOCOL_VERSION, '2025-11-25'].includes(init.json?.result?.protocolVersion)) throw new Error('Unsupported MCP protocol version');

  headers = { ...headers, 'mcp-protocol-version': init.json.result.protocolVersion };
  await rpc(url, headers, { jsonrpc: '2.0', method: 'notifications/initialized' }, init.sessionId, signal);

  const listed = await rpc(url, headers, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, init.sessionId, signal);
  if (!Array.isArray(listed.json?.result?.tools)) throw new Error('Invalid tools list');

  const tools: McpTool[] = Array.isArray(listed.json?.result?.tools)
    ? listed.json.result.tools.map((tool: any) => ({
        name: String(tool?.name ?? ''),
        description: String(tool?.description ?? ''),
        inputSchema: tool?.inputSchema ?? null,
        outputSchema: tool?.outputSchema,
        executable: supported(tool),
      })).filter((tool: McpTool) => tool.name.length > 0)
    : [];

  return {
    sessionId: listed.sessionId,
    serverInfo: init.json?.result?.serverInfo ?? null,
    protocolVersion: init.json?.result?.protocolVersion ?? null,
    tools,
  };
}

export async function discoverMcpServer(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<McpDiscoveryResult> {
  const { serverInfo, protocolVersion, tools } = await openSession(url, headers, signal);
  return { serverInfo, protocolVersion, tools };
}

// Compile a bounded subset without executing server-provided code, references or regular expressions.
export function validator(schema: any, depth = 0): z.ZodTypeAny {
  if (!schema || typeof schema !== 'object' || depth > 10) throw new Error('Invalid schema');
  const allowed = ['type', 'description', 'title', 'default', '$schema'];
  let result: z.ZodTypeAny;
  switch (schema.type) {
    case 'string': result = z.string(); break;
    case 'integer': result = z.number().finite().int(); break;
    case 'number': result = z.number().finite(); break;
    case 'boolean': result = z.boolean(); break;
    case 'array':
      allowed.push('items');
      result = z.array(validator(schema.items, depth + 1));
      break;
    case 'object': {
      allowed.push('properties', 'required', 'additionalProperties');
      const required = schema.required ?? [];
      const properties = schema.properties ?? {};
      if (typeof properties !== 'object' || Array.isArray(properties) ||
          !Array.isArray(required) || required.some(k => typeof k !== 'string' || !Object.hasOwn(properties, k)) ||
          (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean')) throw new Error('Invalid object schema');
      const shape: Record<string, z.ZodTypeAny> = Object.create(null);
      for (const [key, entry] of Object.entries(properties)) {
        if (key in Object.prototype || key === 'prototype') throw new Error('Invalid field');
        const item = validator(entry, depth + 1);
        shape[key] = required.includes(key) ? item : item.optional();
      }
      result = z.object(shape).strict();
      break;
    }
    default: throw new Error('Unsupported schema');
  }
  const numeric = ['number','integer'].includes(schema.type);
  if (numeric || schema.type === 'string') {
    const [low,high] = numeric ? ['minimum','maximum'] : ['minLength','maxLength'];
    allowed.push(low,high);
    for (const k of [low,high]) if (k in schema && (!Number.isFinite(schema[k]) ||
      (!numeric && (!Number.isSafeInteger(schema[k]) || schema[k] < 0)))) throw new Error('Invalid bounds');
    const min = schema[low] ?? -Infinity, max = schema[high] ?? Infinity;
    if (min > max) throw new Error('Invalid bounds');
    result = result.refine(value => {
      const n = numeric ? value : Array.from(value).length;
      return n >= min && n <= max;
    });
  }
  if ('enum' in schema) {
    allowed.push('enum');
    if (!Array.isArray(schema.enum) || !schema.enum.length || schema.enum.some((v: unknown) => !result.safeParse(v).success))
      throw new Error('Unsupported enum');
    if (['object','array'].includes(schema.type)) throw new Error('Unsupported enum');
    result = result.refine(value => schema.enum.includes(value));
  }
  if (Object.keys(schema).some(key => !allowed.includes(key))) throw new Error('Unsupported constraint');
  return result;
}

function supported(tool: any): boolean {
  try {
    if (tool?.inputSchema?.type !== 'object' || !tool.name) return false;
    validator(tool.inputSchema);
    if (tool.outputSchema !== undefined) validator(tool.outputSchema);
    return true;
  } catch { return false; }
}

export async function invokeTool(url: string, headers: Record<string, string>, tool: McpTool, args: unknown, signal: AbortSignal) {
  const input = validator(tool.inputSchema).parse(args);
  const session = await openSession(url, headers, signal);
  const matches = session.tools.filter(item => item.name === tool.name);
  if (matches.length !== 1 || !matches[0].executable || JSON.stringify(matches[0]) !== JSON.stringify(tool))
    throw new Error('Tool changed. Refresh discovery.');
  const called = await rpc(url, { ...headers, 'mcp-protocol-version': session.protocolVersion }, { jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: tool.name, arguments: input } }, session.sessionId, signal);
  return toolResult(called.json.result, tool.outputSchema);
}

export function toolResult(raw: unknown, outputSchema?: unknown) {
  const result = z.object({
    content: z.array(z.discriminatedUnion('type', [
      z.object({ type: z.literal('text'), text: z.string() }),
      z.object({ type: z.literal('resource'), resource: z.object({ uri:z.string(), text:z.string(), mimeType:z.string().optional() }).strict() }),
      z.object({ type: z.literal('resource_link'), uri:z.string(), name:z.string(), description:z.string().optional(), mimeType:z.string().optional() }),
    ])),
    isError: z.boolean().optional(), structuredContent: z.unknown().optional(),
  }).parse(raw);
  if (result.isError) throw new Error('Tool reported failure');
  const structured = outputSchema ? validator(outputSchema).parse(result.structuredContent) : z.record(z.string(), z.unknown()).optional().parse(result.structuredContent);
  return { resources: result.content.filter(part => part.type !== 'text'), text: result.content.filter(part => part.type === 'text').map(part => part.text).join('\n'), structured };
}
