import type { FastifyInstance } from 'fastify';
import { config } from '../env.ts';
import { ApiError } from '../errors.ts';
import { executeChat, executeStream, resolveRoute, type ExecutionTrace } from '../routing.ts';
import { authenticateGateway, recordRequest, requirePriceableTargets, type GatewayIdentity } from './auth.ts';
import { clientAbort } from './abort.ts';
import type { ChatMessage, ChatRequest, FinishReason, StreamEvent } from '../types.ts';

/**
 * Anthropic Messages API compatibility, so Anthropic-native clients (Claude Code,
 * Claude Desktop MCP hosts, the Anthropic SDKs) can point their base URL at the
 * gateway and get routed to whichever provider the alias resolves to.
 */

function anthropicError(error: Error, status: number) {
  const type =
    status === 401 ? 'authentication_error' : status === 400 ? 'invalid_request_error' : status === 404 ? 'not_found_error' : 'api_error';
  return { type: 'error', error: { type, message: error.message } };
}

function blockText(blocks: unknown): string {
  if (typeof blocks === 'string') return blocks;
  if (!Array.isArray(blocks)) return '';
  return blocks
    .map((block: any) => (block?.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .join('');
}

function fromAnthropicBody(body: any): ChatRequest {
  if (!body || typeof body !== 'object') throw new ApiError(400, 'invalid_request_error', 'Request body must be a JSON object.');
  if (typeof body.model !== 'string' || !body.model.trim()) throw new ApiError(400, 'invalid_request_error', '`model` is required.');
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new ApiError(400, 'invalid_request_error', '`messages` must be a non-empty array.');
  }

  const messages: ChatMessage[] = [];
  const systemText = blockText(body.system);
  if (systemText) messages.push({ role: 'system', content: systemText });

  for (const message of body.messages) {
    const role = message?.role === 'assistant' ? 'assistant' : 'user';
    const content = message?.content;
    if (typeof content === 'string') {
      messages.push({ role, content });
      continue;
    }
    if (!Array.isArray(content)) continue;

    const textParts: string[] = [];
    const imageParts: { type: 'image_url'; image_url: { url: string } }[] = [];
    const toolCalls: { id: string; type: 'function'; function: { name: string; arguments: string } }[] = [];
    const toolResults: { toolCallId: string; text: string }[] = [];

    for (const block of content) {
      if (block?.type === 'text' && typeof block.text === 'string') textParts.push(block.text);
      if (block?.type === 'image' && block.source) {
        if (block.source.type === 'base64') {
          imageParts.push({ type: 'image_url', image_url: { url: `data:${block.source.media_type};base64,${block.source.data}` } });
        } else if (block.source.type === 'url' && block.source.url) {
          imageParts.push({ type: 'image_url', image_url: { url: block.source.url } });
        }
      }
      if (block?.type === 'tool_use') {
        toolCalls.push({
          id: block.id ?? `call_${toolCalls.length}`,
          type: 'function',
          function: { name: block.name ?? '', arguments: JSON.stringify(block.input ?? {}) },
        });
      }
      if (block?.type === 'tool_result') {
        toolResults.push({ toolCallId: block.tool_use_id ?? '', text: blockText(block.content) || JSON.stringify(block.content ?? '') });
      }
    }

    if (toolResults.length) {
      for (const result of toolResults) {
        messages.push({ role: 'tool', tool_call_id: result.toolCallId, content: result.text });
      }
      if (textParts.length) messages.push({ role, content: textParts.join('\n') });
      continue;
    }

    if (role === 'assistant') {
      const content: ChatMessage['content'] = textParts.length ? textParts.join('\n') : toolCalls.length ? null : '';
      messages.push({ role, content, tool_calls: toolCalls.length ? toolCalls : undefined });
      continue;
    }

    if (imageParts.length) {
      messages.push({ role: 'user', content: [...textParts.map((text) => ({ type: 'text' as const, text })), ...imageParts] });
    } else {
      messages.push({ role: 'user', content: textParts.join('\n') });
    }
  }

  const tools = Array.isArray(body.tools)
    ? body.tools
        .filter((tool: any) => tool?.name)
        .map((tool: any) => ({
          type: 'function' as const,
          function: { name: tool.name, description: tool.description ?? '', parameters: tool.input_schema ?? { type: 'object', properties: {} } },
        }))
    : undefined;

  let toolChoice: unknown;
  if (body.tool_choice?.type === 'auto') toolChoice = 'auto';
  else if (body.tool_choice?.type === 'any') toolChoice = 'required';
  else if (body.tool_choice?.type === 'tool' && body.tool_choice?.name) {
    toolChoice = { type: 'function', function: { name: body.tool_choice.name } };
  }

  return {
    model: body.model.trim(),
    messages,
    temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
    top_p: typeof body.top_p === 'number' ? body.top_p : undefined,
    max_tokens: typeof body.max_tokens === 'number' ? body.max_tokens : undefined,
    stop: Array.isArray(body.stop_sequences) ? body.stop_sequences : undefined,
    stream: body.stream === true,
    tools,
    tool_choice: toolChoice,
  };
}

function stopReason(reason: FinishReason): string {
  switch (reason) {
    case 'length':
      return 'max_tokens';
    case 'tool_calls':
      return 'tool_use';
    case 'content_filter':
      return 'refusal';
    default:
      return 'end_turn';
  }
}

function messageId(): string {
  return `msg_${Math.random().toString(36).slice(2, 14)}`;
}

export async function registerAnthropicRoutes(app: FastifyInstance): Promise<void> {
  app.post('/v1/messages', async (request, reply) => {
    const started = Date.now();
    let identity: GatewayIdentity;
    try {
      identity = authenticateGateway(request);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 401;
      return reply.code(status).send(anthropicError(error as Error, status));
    }

    let body: ChatRequest;
    try {
      body = fromAnthropicBody(request.body);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 400;
      return reply.code(status).send(anthropicError(error as Error, status));
    }

    const resolution = resolveRoute(body.model,body);
    if (resolution.targets.length === 0) {
      const message = `No route, provider model or alias named "${body.model}".`;
      return reply.code(404).send({ type: 'error', error: { type: 'not_found_error', message } });
    }

    try {
      requirePriceableTargets(identity, resolution);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 402;
      return reply.code(status).send(anthropicError(error as Error, status));
    }

    const { signal, cleanup } = clientAbort(reply);
    const id = messageId();

    if (!body.stream) {
      try {
        const { result, trace } = await executeChat(body, resolution, signal, config.upstreamTimeoutMs);
        cleanup();
        const content: Record<string, unknown>[] = [];
        if (result.text) content.push({ type: 'text', text: result.text });
        for (const call of result.toolCalls) {
          let input: unknown = {};
          try {
            input = JSON.parse(call.function.arguments);
          } catch {
            input = { raw: call.function.arguments };
          }
          content.push({ type: 'tool_use', id: call.id, name: call.function.name, input });
        }
        if (content.length === 0) content.push({ type: 'text', text: '' });
        recordRequest(request, {
          key: identity,
          alias: trace.alias,
          strategy: trace.strategy,
          providerId: trace.providerId,
          providerName: trace.providerName,
          model: trace.model,
          endpoint: '/v1/messages',
          status: 'success',
          httpStatus: 200,
          usage: result.usage,
          latencyMs: Date.now() - started,
          stream: false,
          attempts: trace.attempts,
        });
        return reply.send({
          id,
          type: 'message',
          role: 'assistant',
          model: resolution.strategy==='auto' ? body.model : trace.model ?? body.model,
          content,
          stop_reason: stopReason(result.finishReason),
          stop_sequence: null,
          usage: result.usage && { input_tokens: result.usage.prompt_tokens, output_tokens: result.usage.completion_tokens },
        });
      } catch (error) {
        cleanup();
        const status = error instanceof ApiError ? error.status : 502;
        recordRequest(request, {
          key: identity,
          alias: resolution.alias,
          strategy: resolution.strategy,
          endpoint: '/v1/messages',
          status: 'error',
          httpStatus: status,
          error: (error as Error).message,
          latencyMs: Date.now() - started,
          stream: false,
          attempts: [],
        });
        return reply.code(status).send(anthropicError(error as Error, status));
      }
    }

    const trace: ExecutionTrace = { alias: resolution.alias, strategy: resolution.strategy, attempts: [] };
    const iterator = executeStream(body, resolution, signal, config.upstreamTimeoutMs, trace);
    let first: IteratorResult<StreamEvent>;
    try {
      first = await iterator.next();
    } catch (error) {
      cleanup();
      const status = error instanceof ApiError ? error.status : 502;
      recordRequest(request, {
        key: identity,
        alias: resolution.alias,
        strategy: resolution.strategy,
        endpoint: '/v1/messages',
        status: 'error',
        httpStatus: status,
        error: (error as Error).message,
        latencyMs: Date.now() - started,
        stream: true,
        attempts: trace.attempts,
      });
      return reply.code(status).send(anthropicError(error as Error, status));
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });

    const send = (event: string, data: unknown) => reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const modelLabel = resolution.strategy==='auto' ? body.model : trace.model ?? body.model;

    send('message_start', {
      type: 'message_start',
      message: { id, type: 'message', role: 'assistant', model: modelLabel, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } },
    });

    let textBlockIndex: number | null = null;
    const toolBlocks = new Map<number, number>();
    let nextIndex = 0;
    let firstTokenAt: number | null = null;
    let reported = false;
    let usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    let finishReason: FinishReason = 'stop';

    const openBlocks = () => [...(textBlockIndex !== null ? [textBlockIndex] : []), ...toolBlocks.values()].sort((a, b) => a - b);

    const handle = (event: StreamEvent) => {
      switch (event.type) {
        case 'text': {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          if (textBlockIndex === null) {
            textBlockIndex = nextIndex++;
            send('content_block_start', { type: 'content_block_start', index: textBlockIndex, content_block: { type: 'text', text: '' } });
          }
          send('content_block_delta', { type: 'content_block_delta', index: textBlockIndex, delta: { type: 'text_delta', text: event.text } });
          break;
        }
        case 'tool_start': {
          if (firstTokenAt === null) firstTokenAt = Date.now();
          const index = nextIndex++;
          toolBlocks.set(event.index, index);
          send('content_block_start', {
            type: 'content_block_start',
            index,
            content_block: { type: 'tool_use', id: event.id, name: event.name, input: {} },
          });
          break;
        }
        case 'tool_args': {
          const index = toolBlocks.get(event.index);
          if (index === undefined) break;
          send('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: event.args } });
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
      for await (const event of { [Symbol.asyncIterator]: () => iterator }) handle(event);
      for (const index of openBlocks()) {
        send('content_block_stop', { type: 'content_block_stop', index });
      }
      send('message_delta', {
        type: 'message_delta',
        delta: { stop_reason: stopReason(finishReason), stop_sequence: null },
        usage: { output_tokens: usage.completion_tokens },
      });
      send('message_stop', { type: 'message_stop' });
      reply.raw.end();
      cleanup();
      recordRequest(request, {
        key: identity,
        alias: trace.alias,
        strategy: trace.strategy,
        providerId: trace.providerId,
        providerName: trace.providerName,
        model: trace.model,
        endpoint: '/v1/messages',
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
      const message = error instanceof Error ? error.message : String(error);
      try {
        send('error', { type: 'error', error: { type: 'api_error', message } });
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
        endpoint: '/v1/messages',
        status: 'error',
        httpStatus: trace.httpStatus ?? 502,
        error: message,
        usage: reported ? usage : undefined,
        latencyMs: Date.now() - started,
        stream: true,
        attempts: trace.attempts,
      });
    }
  });

  // Claude Code calls this to size its context window. We return a heuristic
  // estimate (roughly 4 characters per token) rather than pretending to run a
  // provider tokenizer we do not have.
  app.post('/v1/messages/count_tokens', async (request, reply) => {
    try {
      authenticateGateway(request);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 401;
      return reply.code(status).send(anthropicError(error as Error, status));
    }
    const body = (request.body ?? {}) as any;
    const raw = JSON.stringify(body.messages ?? []) + JSON.stringify(body.system ?? '') + JSON.stringify(body.tools ?? '');
    return reply.send({ input_tokens: Math.max(1, Math.ceil(raw.length / 4)) });
  });
}
