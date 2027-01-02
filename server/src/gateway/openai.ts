import { agentBase, authenticateAgent, agentChat, knownAgentTargets, explicitAgentTarget } from './agent.ts';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { config } from '../env.ts';
import { db } from '../db.ts';
import { ApiError, openaiErrorPayload } from '../errors.ts';
import { executeChat, executeStream, resolveRoute, type ExecutionTrace } from '../routing.ts';
import { authenticateGateway, recordRequest, requirePriceableTargets, type GatewayIdentity } from './auth.ts';
import { clientAbort } from './abort.ts';
import type { ChatMessage, ChatRequest, FinishReason, StreamEvent, ToolCall } from '../types.ts';
import { listProviders, listModels } from '../providers/index.ts';

function normalizeRequest(body: any): ChatRequest {
  if (!body || typeof body !== 'object') throw new ApiError(400, 'invalid_request_error', 'Request body must be a JSON object.');
  if (typeof body.model !== 'string' || !body.model.trim()) {
    throw new ApiError(400, 'invalid_request_error', '`model` is required.');
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new ApiError(400, 'invalid_request_error', '`messages` must be a non-empty array.');
  }
  const messages: ChatMessage[] = body.messages.map((message: any, index: number) => {
    if (!message || typeof message.role !== 'string') {
      throw new ApiError(400, 'invalid_request_error', `messages[${index}].role is required.`);
    }
    return {
      role: message.role,
      content: message.content ?? null,
      name: message.name,
      tool_calls: message.tool_calls,
      tool_call_id: message.tool_call_id,
    } as ChatMessage;
  });
  return {
    model: body.model.trim(),
    messages,
    temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
    top_p: typeof body.top_p === 'number' ? body.top_p : undefined,
    max_tokens: typeof body.max_tokens === 'number' ? body.max_tokens : typeof body.max_completion_tokens === 'number' ? body.max_completion_tokens : undefined,
    stop: body.stop ?? undefined,
    stream: body.stream === true,
    tools: Array.isArray(body.tools) ? body.tools : undefined,
    parallel_tool_calls: typeof body.parallel_tool_calls === "boolean" ? body.parallel_tool_calls : undefined,
    tool_choice: body.tool_choice,
    user: typeof body.user === 'string' ? body.user : undefined,
  };
}

function completionId(): string {
  return `chatcmpl_${Math.random().toString(36).slice(2, 14)}`;
}

function finishFor(result: { finishReason: FinishReason }): string {
  return result.finishReason;
}

export async function registerOpenAiRoutes(app: FastifyInstance): Promise<void> {
  app.get('/v1/models', async (request, reply) => {
    let identity: GatewayIdentity;
    try {
      identity = authenticateGateway(request);
    } catch (error) {
      const payload = openaiErrorPayload(error as Error, 401);
      return reply.code(payload.status).send(payload.body);
    }
    void identity;
    const created = Math.floor(Date.now() / 1000);
    const models: Record<string, unknown>[] = [];
    const routes = db.prepare('SELECT alias, strategy FROM routes WHERE enabled = 1 ORDER BY alias').all() as { alias: string; strategy:string }[];
    for (const route of routes) {
      if (route.strategy === 'auto' && !resolveRoute(route.alias).targets.length) continue;
      models.push({ id: route.alias, object: 'model', created, owned_by: 'neverdark-gateway' });
    }
    for (const provider of listProviders()) {
      if (!provider.enabled) continue;
      for (const model of listModels(provider.id)) {
        if (!model.enabled) continue;
        models.push({ id: `${provider.name}/${model.model_id}`, object: 'model', created, owned_by: provider.name });
      }
    }
    return reply.send({ object: 'list', data: models });
  });

  app.post('/v1/chat/completions', chat);
  app.post(agentBase+'/chat/completions', chat);

  async function chat(request:FastifyRequest, reply:FastifyReply) {
    const endpoint=request.routeOptions.url!;
    const agent=endpoint===agentBase+'/chat/completions';
    if (agent) reply.header('Cache-Control','no-store');
    const started = Date.now();
    let identity: GatewayIdentity;
    try {
      identity = agent ? authenticateAgent(request) : authenticateGateway(request);
    } catch (error) {
      const payload = openaiErrorPayload(error as Error, 401);
      return reply.code(payload.status).send(payload.body);
    }

    let includeUsage=true;
    let body: ChatRequest;
    try {
      if (agent) ({chat:body,includeUsage}=agentChat(request.body));
      else body=normalizeRequest(request.body);
    } catch (error) {
      const payload = openaiErrorPayload(error as Error, 400);
      return reply.code(payload.status).send(payload.body);
    }

    const raw = request.body as Record<string,unknown>;
    const resolution = resolveRoute(body.model,{...body,response_format:raw.response_format as ChatRequest['response_format']});
    if (resolution.strategy === 'auto') {
      if ((raw.max_tokens != null && !Number.isSafeInteger(raw.max_tokens)) ||
          (raw.max_completion_tokens != null && !Number.isSafeInteger(raw.max_completion_tokens)) ||
          (raw.max_tokens != null && raw.max_completion_tokens != null) ||
          raw.n != null && raw.n !== 1 || raw.modalities != null && (!Array.isArray(raw.modalities) || raw.modalities.some(v=>v!=='text')) ||
          raw.audio != null || raw.functions != null || raw.parallel_tool_calls != null && typeof raw.parallel_tool_calls!=='boolean' ||
          raw.tools != null && (!Array.isArray(raw.tools) || raw.tools.some(t=>t?.type!=='function'))) {
        return reply.code(400).send({error:{code:'unsupported_parameter',message:'Unsupported automatic chat request.'}});
      }
      body.response_format=raw.response_format as ChatRequest['response_format'];
      if (!resolution.targets.length) {
        recordRequest(request,{key:identity,alias:resolution.alias,strategy:'auto',endpoint,status:'error',
          httpStatus:503,error:'No eligible automatic target',latencyMs:Date.now()-started,stream:!!body.stream,attempts:[]});
        return reply.code(503).send({error:{code:'no_eligible_model',
        message:'No verified, enabled zero-cost model meets this route and request. Check model capabilities and access.'}});
      }
    }
    if (resolution.targets.length === 0 || (agent && (resolution.alias ? !knownAgentTargets(resolution.targets) : !explicitAgentTarget(body.model)))) {
      const message = `No route, provider model or alias named "${body.model}". Add a model in Providers or create an alias in Routes.`;
      return reply.code(404).send({ error: { message, type: 'model_not_found', code: 'model_not_found' } });
    }

    try {
      requirePriceableTargets(identity, resolution);
    } catch (error) {
      const payload = openaiErrorPayload(error as Error, 402);
      return reply.code(payload.status).send(payload.body);
    }

    const { signal, cleanup } = clientAbort(reply);
    const id = completionId();
    const created = Math.floor(Date.now() / 1000);

    const attempts: ExecutionTrace['attempts'] = [];
    if (!body.stream) {
      try {
        const { result, trace } = await executeChat(body, resolution, signal, config.upstreamTimeoutMs, attempts);
        cleanup();
        const latencyMs = Date.now() - started;
        recordRequest(request, {
          key: identity,
          alias: trace.alias,
          strategy: trace.strategy,
          providerId: trace.providerId,
          providerName: trace.providerName,
          model: trace.model,
          endpoint,
          status: 'success',
          httpStatus: 200,
          usage: result.usage,
          latencyMs,
          stream: false,
          attempts: trace.attempts,
        });
        const message: Record<string, unknown> = { role: 'assistant', content: result.text };
        if (result.toolCalls.length) {
          message.tool_calls = result.toolCalls;
          message.content = result.text || null;
        }
        return reply.send({
          id,
          object: 'chat.completion',
          created,
          model: resolution.strategy==='auto' ? body.model : trace.model ?? body.model,
          choices: [{ index: 0, message, finish_reason: finishFor(result), logprobs: null }],
          usage: result.usage,
        });
      } catch (error) {
        cleanup();
        const latencyMs = Date.now() - started;
        const payload = openaiErrorPayload(agent ? new Error('Provider request failed. Check request history before retrying.') : error as Error, 502);
        recordRequest(request, {
          key: identity,
          alias: resolution.alias,
          strategy: resolution.strategy,
          endpoint,
          status: 'error',
          httpStatus: payload.status,
          error: payload.body.error.message,
          latencyMs,
          stream: false,
          attempts,
        });
        return reply.code(payload.status).send(payload.body);
      }
    }

    // Streaming: pull the first event before committing to a 200 so that a total
    // upstream failure can still return a normal JSON error.
    const trace: ExecutionTrace = { alias: resolution.alias, strategy: resolution.strategy, attempts: [] };
    const iterator = executeStream(body, resolution, signal, config.upstreamTimeoutMs, trace);
    let first: IteratorResult<StreamEvent>;
    try {
      first = await iterator.next();
    } catch (error) {
      cleanup();
      const payload = openaiErrorPayload(agent ? new Error('Provider request failed. Check request history before retrying.') : error as Error, 502);
      recordRequest(request, {
        key: identity,
        alias: resolution.alias,
        strategy: resolution.strategy,
        endpoint,
        status: 'error',
        httpStatus: payload.status,
        error: payload.body.error.message,
        latencyMs: Date.now() - started,
        stream: true,
        attempts: trace.attempts,
      });
      return reply.code(payload.status).send(payload.body);
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });

    const write = (payload: unknown) => reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`);
    const modelLabel = resolution.strategy==='auto' ? body.model : trace.model ?? body.model;
    let firstTokenAt: number | null = null;
    let reported = false;
    let usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    let finishReason: FinishReason = 'stop';
    const toolCalls = new Map<number, ToolCall>();
    let announcedRole = false;

    const handle = (event: StreamEvent) => {
      switch (event.type) {
        case 'text': {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          if (!announcedRole) {
            announcedRole = true;
            write({ id, object: 'chat.completion.chunk', created, model: modelLabel, choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] });
          }
          write({ id, object: 'chat.completion.chunk', created, model: modelLabel, choices: [{ index: 0, delta: { content: event.text }, finish_reason: null }] });
          break;
        }
        case 'tool_start': {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          toolCalls.set(event.index, { id: event.id, type: 'function', function: { name: event.name, arguments: '' } });
          write({
            id,
            object: 'chat.completion.chunk',
            created,
            model: modelLabel,
            choices: [{ index: 0, delta: { tool_calls: [{ index: event.index, id: event.id, type: 'function', function: { name: event.name, arguments: '' } }] }, finish_reason: null }],
          });
          break;
        }
        case 'tool_args': {
          const existing = toolCalls.get(event.index);
          if (existing) existing.function.arguments += event.args;
          write({
            id,
            object: 'chat.completion.chunk',
            created,
            model: modelLabel,
            choices: [{ index: 0, delta: { tool_calls: [{ index: event.index, function: { arguments: event.args } }] }, finish_reason: null }],
          });
          break;
        }
        case 'usage':
          reported = true;
          usage = event.usage;
          break;
        case 'finish':
          finishReason = event.reason;
          break;
      }
    };

    try {
      if (!first.done) handle(first.value);
      for await (const event of { [Symbol.asyncIterator]: () => iterator }) {
        handle(event);
      }
      write({ id, object: 'chat.completion.chunk', created, model: modelLabel, choices: [{ index: 0, delta: {}, finish_reason: finishReason }] });
      if (reported && includeUsage) {
        write({ id, object: 'chat.completion.chunk', created, model: modelLabel, choices: [], usage });
      }
      reply.raw.write('data: [DONE]\n\n');
      reply.raw.end();
      cleanup();
      recordRequest(request, {
        key: identity,
        alias: trace.alias,
        strategy: trace.strategy,
        providerId: trace.providerId,
        providerName: trace.providerName,
        model: trace.model,
        endpoint,
        status: 'success',
        httpStatus: 200,
        usage: reported ? usage : undefined,
        latencyMs: Date.now() - started,
        ttftMs: firstTokenAt ? firstTokenAt - started : null,
        stream: true,
        attempts: trace.attempts,
      });
    } catch (error) {
      cleanup();
      const message = agent ? 'Provider stream interrupted. Check request history before retrying.' : error instanceof Error ? error.message : String(error);
      try {
        reply.raw.write(`data: ${JSON.stringify({ error: { message, type: 'upstream_error', code: 'upstream_error' } })}\n\n`);
        reply.raw.end();
      } catch {
        /* stream already closed */
      }
      recordRequest(request, {
        key: identity,
        alias: trace.alias,
        strategy: trace.strategy,
        providerId: trace.providerId,
        providerName: trace.providerName,
        model: trace.model,
        endpoint,
        status: 'error',
        httpStatus: trace.httpStatus ?? 502,
        error: message,
        usage: reported ? usage : undefined,
        latencyMs: Date.now() - started,
        stream: true,
        attempts: trace.attempts,
      });
    }
  }
}
