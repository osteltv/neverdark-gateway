// MCP server side: the gateway's own tools plus the allowed tools of connected servers,
// served over Streamable HTTP. stdio clients reach it through `gateway mcp-stdio`.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Gateway } from '../gateway.ts';
import type { Token } from '../storage/db.ts';
import { redactSecrets, toolAllowed } from '../security/redact.ts';
import { VERSION } from '../version.ts';

const object = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: 'object', properties, required });

const OWN_TOOLS = [
  { name: 'gateway_status', description: 'Health of the Neverdark Gateway: providers, circuits and connected MCP servers.', inputSchema: object() },
  { name: 'list_models', description: 'Models and routes available through the gateway.', inputSchema: object() },
  {
    name: 'usage_summary',
    description: 'Request, token and estimated cost totals for recent days.',
    inputSchema: object({ days: { type: 'integer', minimum: 1, maximum: 365 } }),
  },
  {
    name: 'ask_model',
    description: 'Send one prompt to a specific model or route through the gateway and return its answer.',
    inputSchema: object({ model: { type: 'string' }, prompt: { type: 'string' }, system: { type: 'string' } }, ['model', 'prompt']),
  },
];

const text = (value: unknown, isError = false) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  ...(isError ? { isError } : {}),
});

async function callOwn(gw: Gateway, name: string, args: any, token: Token) {
  if (name === 'gateway_status') return text(gw.status());
  if (name === 'list_models') return text(gw.modelList().map((m) => m.id));
  if (name === 'usage_summary') return text(gw.db.usage(args.days ?? 7).totals);
  if (!token.scopes.includes('inference')) return text('this token is not allowed to call models', true);
  // Goes through the normal HTTP pipeline so routing, limits and logging apply.
  const res = await fetch(`${gw.url}/v1/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${gw.internalToken(token)}`, 'content-type': 'application/json', 'user-agent': 'neverdark-mcp' },
    body: JSON.stringify({
      model: args.model,
      messages: [...(args.system ? [{ role: 'system', content: args.system }] : []), { role: 'user', content: args.prompt }],
    }),
  });
  const json: any = await res.json();
  if (!res.ok) return text(json.error?.message ?? 'request failed', true);
  return text(`${json.choices[0].message.content ?? ''}\n\n[served by ${res.headers.get('x-neverdark-provider')}/${res.headers.get('x-neverdark-model')}]`);
}

export async function handleMcp(gw: Gateway, req: IncomingMessage, res: ServerResponse, body: unknown, token: Token) {
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST', 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'stateless server: use POST' }, id: null }));
    return;
  }
  const server = new Server({ name: 'neverdark-gateway', version: VERSION }, { capabilities: { tools: {} } });
  const rules = gw.config.get().tools;
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [...OWN_TOOLS.filter((t) => toolAllowed(t.name, rules)), ...(await gw.mcp.listTools())],
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name, arguments: args = {} } = request.params;
    const own = OWN_TOOLS.some((t) => t.name === name);
    try {
      if (own) {
        if (!toolAllowed(name, rules)) return text(`tool "${name}" is blocked by policy`, true);
        return await callOwn(gw, name, args, token);
      }
      return await gw.mcp.callTool(name, args, token.name, extra.signal);
    } catch (e: any) {
      return text(redactSecrets(e.message), true);
    }
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
