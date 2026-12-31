import type { FastifyInstance } from 'fastify';
import { config } from '../env.ts';
import { db, getSetting } from '../db.ts';
import { openaiErrorPayload } from '../errors.ts';
import { authenticateGateway, type GatewayIdentity } from '../gateway/auth.ts';
import { listProviders, listModels } from '../providers/index.ts';

function gatewayBaseUrl(): string {
  return getSetting('publicBaseUrl') ?? `http://localhost:${config.port}`;
}

/**
 * The agent manifest is the gateway's contract with a coding agent.
 *
 * An agent that holds a gateway key calls this once at startup instead of
 * duplicating provider configuration: it learns which dialects the gateway
 * speaks, which models and route aliases exist with their context windows and
 * prices, how much budget the key has left, and what the gateway does not do.
 * Everything in it is read from live gateway state.
 */
export interface AgentManifest {
  object: 'agent.manifest';
  schemaVersion: number;
  gateway: { name: string; version: string; baseUrl: string };
  identity: {
    keyName: string;
    agent: string | null;
    budgetUsd: number;
    spendUsd: number;
    remainingUsd: number | null;
    requestCount: number;
  };
  dialects: Record<string, unknown>;
  routes: { alias: string; strategy: string; description: string | null }[];
  models: {
    id: string;
    source: 'route' | 'provider';
    ownedBy: string;
    contextWindow: number | null;
    inputPrice: number;
    outputPrice: number;
  }[];
  tools: { functionCalling: boolean; mcpServers: { name: string; status: string; toolCount: number }[]; mcpToolInvocation: boolean };
  limits: string[];
}

interface RouteRow {
  alias: string;
  strategy: string;
  description: string | null;
  targets: string;
}

interface McpRow {
  name: string;
  status: string;
  tools: string | null;
}

function dialectEndpoints(baseUrl: string) {
  const root = baseUrl.replace(/\/+$/, '');
  return {
    openai: {
      baseUrl: `${root}/v1`,
      chatCompletions: `${root}/v1/chat/completions`,
      models: `${root}/v1/models`,
      auth: 'Authorization: Bearer <gateway key>',
      streaming: true,
      toolCalls: true,
    },
    anthropic: {
      baseUrl: root,
      messages: `${root}/v1/messages`,
      auth: 'x-api-key: <gateway key> (Authorization: Bearer also accepted)',
      streaming: true,
      toolCalls: true,
    },
  };
}

export function buildAgentManifest(identity: GatewayIdentity | null): AgentManifest {
  const baseUrl = gatewayBaseUrl();
  const routes = db.prepare('SELECT alias, strategy, description, targets FROM routes WHERE enabled = 1 ORDER BY alias').all() as RouteRow[];
  const models: AgentManifest['models'] = [];

  for (const route of routes) {
    models.push({ id: route.alias, source: 'route', ownedBy: 'neverdark-gateway', contextWindow: null, inputPrice: 0, outputPrice: 0 });
  }
  for (const provider of listProviders()) {
    if (!provider.enabled) continue;
    for (const model of listModels(provider.id)) {
      if (!model.enabled) continue;
      models.push({
        id: `${provider.name}/${model.model_id}`,
        source: 'provider',
        ownedBy: provider.name,
        contextWindow: model.context_window,
        inputPrice: model.input_price,
        outputPrice: model.output_price,
      });
    }
  }

  const mcpServers = (db.prepare('SELECT name, status, tools FROM mcp_servers ORDER BY name').all() as McpRow[]).map((row) => {
    let toolCount = 0;
    try {
      toolCount = row.tools ? (JSON.parse(row.tools) as unknown[]).length : 0;
    } catch {
      toolCount = 0;
    }
    return { name: row.name, status: row.status, toolCount };
  });

  const budgetUsd = identity?.budgetUsd ?? 0;
  const spendUsd = identity?.spendUsd ?? 0;

  return {
    object: 'agent.manifest',
    schemaVersion: 1,
    gateway: { name: 'Neverdark Gateway', version: config.version, baseUrl },
    identity: {
      keyName: identity?.name ?? '',
      agent: identity?.agent ?? null,
      budgetUsd,
      spendUsd,
      remainingUsd: budgetUsd > 0 ? Math.max(0, budgetUsd - spendUsd) : null,
      requestCount: identity?.requestCount ?? 0,
    },
    dialects: dialectEndpoints(baseUrl),
    routes: routes.map((route) => ({ alias: route.alias, strategy: route.strategy, description: route.description })),
    models,
    tools: { functionCalling: true, mcpServers, mcpToolInvocation: false },
    limits: [
      'Chat completions and messages only. The gateway does not proxy /v1/responses, embeddings, batch, files or fine-tuning endpoints.',
      'MCP servers are discovered as metadata. The gateway does not invoke their tools on the agent behalf.',
      'Model prices are editable references, so every cost figure is an estimate.',
      'Model content is never stored: request rows hold routing metadata and token counts only.',
    ],
  };
}

export async function registerAgentManifestRoute(app: FastifyInstance): Promise<void> {
  app.get('/v1/agents/manifest', async (request, reply) => {
    let identity: GatewayIdentity;
    try {
      identity = authenticateGateway(request);
    } catch (error) {
      const payload = openaiErrorPayload(error as Error, 401);
      return reply.code(payload.status).send(payload.body);
    }
    return reply.send(buildAgentManifest(identity));
  });
}
