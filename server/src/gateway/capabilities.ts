import { resolveRoute } from '../routing.ts';
import { agentBase, authenticateAgent, agentInputs, knownAgentTargets } from './agent.ts';
import { readRateLimit } from '../settings.ts';
import type { FastifyInstance } from 'fastify';
import { config } from '../env.ts';
import { db, getSetting } from '../db.ts';
import { ApiError, openaiErrorPayload } from '../errors.ts';
import { authenticateGateway, type GatewayIdentity } from './auth.ts';
import { findModel, listProviders, listModels } from '../providers/index.ts';

/**
 * Bump when the shape of the descriptor changes incompatibly, so clients can
 * detect a gateway they do not understand instead of failing in odd ways.
 */
export const CONTRACT_VERSION = '1';

/**
 * The capability descriptor is the gateway's client-neutral discovery contract.
 *
 * Any client holding a gateway key can call it once to learn what the gateway
 * actually does: which protocols it speaks, which models and route aliases it
 * exposes, and what its key may still spend. Every flag is a fact about this
 * gateway's implementation, not an aspiration, and the document names what is
 * not supported. It carries nothing specific to any one client.
 */
export interface GatewayCapabilities {
  object: 'gateway.capabilities';
  contractVersion: string;
  gateway: { name: string; version: string; baseUrl: string };
  capabilities: {
    modelDiscovery: boolean;
    chatCompletion: boolean;
    streaming: boolean;
    cancellation: boolean;
    usageReporting: boolean;
    toolCalls: boolean;
    imageInput: boolean;
    embeddings: boolean;
    responses: boolean;
    localBackgroundResponses: boolean;
    hostedResponseTools: false;
    structuredOutput: boolean;
    mcpToolInvocation: boolean;
  };
  protocols: {
    openai: { baseUrl: string; chatCompletions: string; responses: string; models: string; auth: string };
    anthropic: { baseUrl: string; messages: string; auth: string };
  };
  routes: { alias: string; strategy: string; description: string | null }[];
  models: {
    id: string;
    source: 'route' | 'provider';
    ownedBy: string;
    contextWindow: number | null;
    /** `null` when there is no single figure: a route is served by whichever target runs. */
    inputPrice: number | null;
    outputPrice: number | null;
    /** False when no price is configured, so the figures above are unknown, not zero. */
    endpoints?: string[];
    priced: boolean;
  }[];
  mcpServers: { name: string; status: string; toolCount: number }[];
  key: {
    name: string;
    client: string | null;
    budgetUsd: number | 'unlimited';
    spendUsd: number;
    remainingUsd: number | null;
    requestCount: number;
  };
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

function gatewayBaseUrl(): string {
  return getSetting('publicBaseUrl') ?? `http://localhost:${config.port}`;
}

/** A route is priceable only when every model it can reach has a configured price. */
function routeTargetsPriced(raw: string): boolean {
  try {
    const targets = JSON.parse(raw) as { providerId: string; model: string }[];
    if (!Array.isArray(targets) || targets.length === 0) return false;
    return targets.every((target) => {
      const model = findModel(target.providerId, target.model);
      return Boolean(model && model.priced);
    });
  } catch {
    return false;
  }
}

export function buildCapabilities(identity: GatewayIdentity): GatewayCapabilities {
  const baseUrl = gatewayBaseUrl();
  const root = baseUrl.replace(/\/+$/, '');
  const routes = db.prepare('SELECT alias, strategy, description, targets FROM routes WHERE enabled = 1 ORDER BY alias').all() as RouteRow[];

  // An alias has no price of its own: whichever target serves the request sets
  // it. Reporting 0 here would advertise a free route, so the figures are null
  // and `priced` only says whether every target has a configured price.
  const models: GatewayCapabilities['models'] = routes.map((route) => ({
    id: route.alias,
    source: 'route',
    ownedBy: 'neverdark-gateway',
    contextWindow: null,
    inputPrice: null,
    outputPrice: null,
    priced: route.strategy==='auto' ? resolveRoute(route.alias).targets.length>0 : routeTargetsPriced(route.targets),
  }));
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
        endpoints: provider.kind === 'openai' ? JSON.parse(model.endpoints ?? '[]') : [],
        priced: Boolean(model.priced),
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

  return {
    object: 'gateway.capabilities',
    contractVersion: CONTRACT_VERSION,
    gateway: { name: 'Neverdark Gateway', version: config.version, baseUrl },
    capabilities: {
      modelDiscovery: true,
      chatCompletion: true,
      streaming: true,
      // Closing the client connection aborts the in-flight upstream call.
      cancellation: true,
      usageReporting: true,
      toolCalls: true,
      imageInput: true,
      embeddings: models.some(model => model.endpoints?.includes('embeddings') && (identity.budgetUsd === -1 || model.priced)),
      hostedResponseTools: false,
      localBackgroundResponses: identity.budgetUsd === -1 && models.some(model=>model.endpoints?.includes('responses')),
      responses: identity.budgetUsd === -1 && models.some(model=>model.endpoints?.includes('responses')),
      structuredOutput: false,
      mcpToolInvocation: false,
    },
    protocols: {
      openai: {
        baseUrl: `${root}/v1`,
        chatCompletions: `${root}/v1/chat/completions`,
        responses: `${root}/v1/responses`,
        models: `${root}/v1/models`,
        auth: 'Authorization: Bearer <gateway key>',
      },
      anthropic: {
        baseUrl: root,
        messages: `${root}/v1/messages`,
        auth: 'x-api-key: <gateway key> (Authorization: Bearer also accepted)',
      },
    },
    routes,
    models,
    mcpServers,
    key: {
      name: identity.name,
      client: identity.client,
      budgetUsd: identity.budgetUsd === -1 ? 'unlimited' : identity.budgetUsd,
      spendUsd: identity.spendUsd,
      remainingUsd: identity.budgetUsd !== -1 ? Math.max(0, identity.budgetUsd - identity.spendUsd) : null,
      requestCount: identity.requestCount,
    },
    limits: [
      'Additional endpoints require per-model permission. Responses can select one automatic target and pin retained turns. Responses are stateless by default. Set X-NDG-Local-Continuation: true to retain terminal responses (GET or DELETE /v1/responses/{id}) in memory for up to 15 minutes (32 turns globally, 1 MiB per chain). Media and Responses require unbudgeted keys.',
      'Auto-route supports verified, explicitly scoped zero-cost chat models and opt-in native Responses. Chat response_format is forwarded only for eligible automatic chat targets. Responses text.format and top_logprobs are forwarded to the selected provider without a guarantee of model support.',
      'GET /v1/responses/{id}/input_items lists locally retained inputs. item_reference resolves retained output IDs for the same credential and target only. Local background:true requires the same opt-in header and no streaming. Poll GET /v1/responses/{id}. Cancel with POST /v1/responses/{id}/cancel. Cancellation aborts local work but cannot reverse upstream charges. No hosted tools, remote files or upstream storage.',
      'MCP servers are discovered as metadata. The gateway does not invoke their tools on a client behalf.',
      'Model prices are editable references, so every cost figure is an estimate.',
      'A model with no configured price is recorded as unpriced rather than $0, and a key with a spend budget refuses it until its prices are set.',
      'Request logs omit content. Opt-in local Responses retention keeps content in process memory until eviction, deletion, expiry or shutdown.',
    ],
  };
}

function agentModels(identity:GatewayIdentity) {
  const {models,key}=buildCapabilities(identity);
  const reserved=new Set((db.prepare('SELECT alias FROM routes').all() as {alias:string}[]).map(row=>row.alias));
  const available=models.filter(model=>model.source==='route'
    ? knownAgentTargets(resolveRoute(model.id).targets) : !reserved.has(model.id));
  return {available,key};
}

export async function registerCapabilitiesRoute(app: FastifyInstance): Promise<void> {
  app.post(agentBase+'/verify',{bodyLimit:8192},async(request,reply)=>{
    reply.header('Cache-Control','no-store');
    try {
      const identity=authenticateAgent(request);
      const body=request.body as {client?:unknown;model?:unknown};
      if (!body || typeof body.client!=='string' || Object.keys(body).some(k=>k!=='client' && k!=='model') ||
          (body.model!==undefined && (typeof body.model!=='string' || !body.model.trim())))
        throw new ApiError(400,'invalid_request_error','Supply a client ID and optional model or route.');
      if (body.client!==identity.client) throw new ApiError(403,'client_mismatch','Use the key issued to this client.');
      const {available,key}=agentModels(identity);
      const selected=available.find(m=>m.id===body.model);
      if (body.model!==undefined && !selected)
        throw new ApiError(404,'model_not_found','Select an enabled model or route.');
      return {object:'gateway.agent.verification',client:identity.client,credentialVerified:true,
        model:selected?.id??null,models:available.map(({id,source,priced})=>({id,source,priced})),
        budgetUsd:key.budgetUsd,remainingUsd:key.remainingUsd,requestsPerMinute:readRateLimit(),
        restriction:key.remainingUsd!==null && key.remainingUsd<=0 ? 'budget_exceeded' :
          selected && !selected.priced && key.budgetUsd!=='unlimited' ? 'unpriced_model' : null};
    } catch(error) {
      const failure=openaiErrorPayload(error as Error);
      return reply.code(failure.status).send(failure.body);
    }
  });
  app.get(agentBase, async (request,reply)=>{
    reply.header('Cache-Control','no-store');
    try {
      const identity=authenticateAgent(request);
      const {available,key}=agentModels(identity);
      return {object:'gateway.agent',inputs:agentInputs,version:1,client:identity.client,
        chatCompletions:agentBase+'/chat/completions',streaming:true,
        responseModels:identity.budgetUsd===-1 ? available.filter(model=>{
          if (model.source==='provider') return model.endpoints?.includes('responses');
          const route=resolveRoute(model.id,undefined,t=>
            JSON.parse(findModel(t.providerId,t.model)?.endpoints ?? '[]').includes('responses'));
          return route.strategy==='auto' && route.targets.length>0;
        }).map(model=>model.id) : [],
        requestsPerMinute:readRateLimit(),budgetUsd:key.budgetUsd,remainingUsd:key.remainingUsd,
        models:available.map(({id,source,priced})=>({id,source,priced}))};
    } catch (error) {
      const failure=openaiErrorPayload(error as Error);
      return reply.code(failure.status).send(failure.body);
    }
  });
  app.get('/v1/gateway/capabilities', async (request, reply) => {
    let identity: GatewayIdentity;
    try {
      identity = authenticateGateway(request);
    } catch (error) {
      const payload = openaiErrorPayload(error as Error, 401);
      return reply.code(payload.status).send(payload.body);
    }
    return reply.send(buildCapabilities(identity));
  });
}
