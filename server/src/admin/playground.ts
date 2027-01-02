import type { FastifyInstance } from 'fastify';
import { config } from '../env.ts';
import { requireAdmin } from './auth.ts';
import { executeStream, resolveRoute, type ExecutionTrace } from '../routing.ts';
import { clientAbort } from '../gateway/abort.ts';
import { recordRequest } from '../gateway/auth.ts';
import { findModel } from '../providers/index.ts';
import { estimateCostUsd } from '../pricing.ts';
import type { ChatMessage, ChatRequest, FinishReason, StreamEvent } from '../types.ts';

/**
 * Admin-authenticated chat used by the in-app playground. It runs through the
 * same router, provider adapters and logging pipeline as the public API, so the
 * playground shows exactly what a real client would get.
 */
export async function registerPlaygroundRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/playground/chat', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;

    const body = (request.body ?? {}) as {
      model?: string;
      messages?: ChatMessage[];
      system?: string;
      temperature?: number;
      maxTokens?: number;
    };

    const model = String(body.model ?? '').trim();
    if (!model) return reply.code(400).send({ error: { message: 'Choose a model or route alias.' } });
    const conversation = Array.isArray(body.messages) ? body.messages : [];
    if (conversation.length === 0) return reply.code(400).send({ error: { message: 'Send at least one message.' } });

    const messages: ChatMessage[] = body.system?.trim()
      ? [{ role: 'system', content: body.system.trim() }, ...conversation]
      : conversation;

    const chatRequest: ChatRequest = {
      model,
      messages,
      temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
      max_tokens: typeof body.maxTokens === 'number' ? body.maxTokens : undefined,
      stream: true,
    };

    const resolution = resolveRoute(model, chatRequest);
    if (resolution.targets.length === 0) {
      return reply.code(404).send({ error: { message: `Nothing serves "${model}". Add a provider model or a route alias.` } });
    }

    const { signal, cleanup } = clientAbort(reply);
    const trace: ExecutionTrace = { alias: resolution.alias, strategy: resolution.strategy, attempts: [] };
    const started = Date.now();
    const iterator = executeStream(chatRequest, resolution, signal, config.upstreamTimeoutMs, trace);
    let first: IteratorResult<StreamEvent>;
    try {
      first = await iterator.next();
    } catch (error) {
      cleanup();
      const stopped = signal.aborted;
      const status = stopped ? 499 : 502;
      const message = stopped ? 'The client stopped the request.' : (error as Error).message;
      recordRequest(request, {
        key: null,
        alias: resolution.alias,
        strategy: resolution.strategy,
        endpoint: '/api/playground/chat',
        status: 'error',
        httpStatus: status,
        error: message,
        latencyMs: Date.now() - started,
        stream: true,
        attempts: trace.attempts,
      });
      return reply.code(status).send({ error: { message } });
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });

    const send = (payload: unknown) => reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`);
    let reported = false;
    let usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    let finishReason: FinishReason = 'stop';
    let firstTokenAt: number | null = null;

    const handle = (event: StreamEvent) => {
      switch (event.type) {
        case 'text':
          if (firstTokenAt === null) firstTokenAt = Date.now();
          send({ type: 'delta', text: event.text });
          break;
        case 'tool_start':
          send({ type: 'tool', name: event.name });
          break;
        case 'usage':
          reported = true;
          usage = event.usage;
          break;
        case 'finish':
          finishReason = event.reason;
          break;
        default:
          break;
      }
    };

    try {
      send({ type: 'start', provider: trace.providerName ?? null, model: trace.model ?? model, alias: trace.alias });
      if (!first.done) handle(first.value);
      for await (const event of { [Symbol.asyncIterator]: () => iterator }) handle(event);

      const latencyMs = Date.now() - started;
      const modelRow = trace.providerId && trace.model ? findModel(trace.providerId, trace.model) : undefined;
      // An unknown price is not a zero price. Without a configured price the cost
      // is reported as unknown so the playground cannot claim a measured $0.
      const unpriced = !modelRow || !modelRow.priced;
      const costUsd = reported && modelRow && modelRow.priced
        ? estimateCostUsd({ input: modelRow.input_price, output: modelRow.output_price }, usage.prompt_tokens, usage.completion_tokens)
        : null;
      send({
        type: 'done',
        provider: trace.providerName ?? null,
        model: trace.model ?? model,
        alias: trace.alias,
        latencyMs,
        ttftMs: firstTokenAt ? firstTokenAt - started : null,
        promptTokens: reported ? usage.prompt_tokens : null,
        completionTokens: reported ? usage.completion_tokens : null,
        costUsd,
        unpriced,
        finishReason,
        attempts: trace.attempts,
      });
      reply.raw.end();
      cleanup();
      recordRequest(request, {
        key: null,
        alias: trace.alias,
        strategy: trace.strategy,
        providerId: trace.providerId,
        providerName: trace.providerName,
        model: trace.model,
        endpoint: '/api/playground/chat',
        status: 'success',
        httpStatus: 200,
        usage: reported ? usage : undefined,
        latencyMs,
        ttftMs: firstTokenAt ? firstTokenAt - started : null,
        stream: true,
        attempts: trace.attempts,
      });
    } catch (error) {
      cleanup();
      // A request the operator stopped is recorded as stopped (HTTP 499), not as
      // a provider error: the log must say what actually happened.
      const stopped = signal.aborted;
      const message = stopped ? 'The client stopped the request.' : error instanceof Error ? error.message : String(error);
      try {
        send({ type: 'error', message });
        reply.raw.end();
      } catch {
        /* stream already closed */
      }
      recordRequest(request, {
        key: null,
        alias: trace.alias,
        strategy: trace.strategy,
        providerId: trace.providerId,
        providerName: trace.providerName,
        model: trace.model,
        endpoint: '/api/playground/chat',
        status: 'error',
        httpStatus: stopped ? 499 : (trace.httpStatus ?? 502),
        error: message,
        usage: reported ? usage : undefined,
        latencyMs: Date.now() - started,
        stream: true,
        attempts: trace.attempts,
      });
    }
  });
}
