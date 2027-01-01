import type { FastifyInstance } from 'fastify';
import { config } from '../env.ts';
import { ApiError, openaiErrorPayload } from '../errors.ts';
import { resolveRoute } from '../routing.ts';
import { getProvider, findModel } from '../providers/index.ts';
import { headers } from '../providers/openai.ts';
import { joinUrl } from '../providers/http.ts';
import { authenticateGateway, recordRequest } from './auth.ts';
import { clientAbort } from './abort.ts';
import type { Usage } from '../types.ts';

const unsupported = (message: string) => new ApiError(400, 'unsupported_capability', message);

async function bounded(response: Response): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Empty response');
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32 * 1024 * 1024) throw new Error('Result too large');
      parts.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(parts);
}

// Native OpenAI-compatible POSTs only. Never translate a chat request into
// another modality or retry an operation with ambiguous billing.
export async function registerExtensions(app: FastifyInstance) {
  for (const endpoint of ['responses', 'embeddings', 'images/generations', 'audio/speech']) {
    app.post('/v1/' + endpoint, async (request, reply) => {
      const started = Date.now();
      const client = clientAbort(reply);
      const timeout = AbortSignal.timeout(config.upstreamTimeoutMs);
      const signal = AbortSignal.any([client.signal, timeout]);
      try {
        const key = authenticateGateway(request);
        const body = request.body as Record<string, unknown>;
        if (typeof body?.model !== 'string' || !body.model.trim())
          throw new ApiError(400, 'invalid_request_error', 'A model or route is required.');
        const resolution = resolveRoute(body.model.trim());
        if (resolution.targets.length !== 1) throw unsupported('Select one explicit provider/model or single-target route.');
        const target = resolution.targets[0];
        const provider = getProvider(target.providerId);
        const model = findModel(target.providerId, target.model);
        if (!provider?.enabled || provider.kind !== 'openai' || !model?.enabled ||
            !JSON.parse(model.endpoints ?? '[]').includes(endpoint))
          throw unsupported('This model has no permission for ' + endpoint + '. Check Providers.');
        if (key.budgetUsd !== -1 && (endpoint !== 'embeddings' || !model.priced))
          throw new ApiError(402, 'unpriced_model', 'This operation cannot be billed safely against a key budget.');
        if (body.stream || body.background || body.store || body.previous_response_id || body.conversation ||
            body.tools || body.include || body.prompt && endpoint === 'responses')
          throw unsupported('Only stateless, foreground calls without tools or streaming are supported.');
        if (endpoint === 'responses' && typeof body.input !== 'string')
          throw unsupported('Use plain text input for stateless Responses.');
        if (endpoint === 'audio/speech' && typeof body.voice !== 'string')
          throw unsupported('Choose a named voice.');
        const payload = { ...body, model: model.model_id, ...(endpoint === 'responses' ? { store: false } : {}) };
        const upstreamHeaders = headers(provider);
        if (endpoint === 'audio/speech') upstreamHeaders.accept = 'audio/*, application/octet-stream';
        let usage: Usage | undefined;
        let status = 502;
        try {
          const response = await fetch(joinUrl(provider.base_url, endpoint), {
            method: 'POST', headers: upstreamHeaders, redirect: 'error', signal, body: JSON.stringify(payload),
          });
          if (!response.ok) {
            await response.body?.cancel();
            status = response.status >= 400 ? response.status : 502;
            throw new ApiError(status, 'upstream_error', 'Provider rejected ' + endpoint + ' (HTTP ' + status + ').');
          }
          const data = await bounded(response);
          if (!data.length) throw new Error('Empty result');
          for (const [name, value] of Object.entries(upstreamHeaders)) {
            if (!['accept', 'content-type'].includes(name.toLowerCase()) && value && data.includes(value.replace(/^Bearer /i, '')))
              throw new Error('Unsafe provider response');
          }
          if (endpoint === 'audio/speech') {
            const type = response.headers.get('content-type')?.split(';')[0] ?? '';
            if (!/^(audio\/[\w.+-]+|application\/octet-stream)$/.test(type)) throw new Error('Invalid audio');
            status = 200;
            return reply.type(type).send(data);
          }
          const result = JSON.parse(data.toString('utf8'));
          if (endpoint === 'responses' ? result?.object !== 'response' : !Array.isArray(result?.data))
            throw new Error('Invalid upstream response');
          const prompt = endpoint === 'embeddings' ? result.usage?.prompt_tokens : result.usage?.input_tokens;
          const completion = endpoint === 'embeddings' ? 0 : result.usage?.output_tokens;
          if (endpoint !== 'images/generations' && [prompt, completion].every(n => Number.isSafeInteger(n) && n >= 0))
            usage = { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
          status = 200;
          return reply.send(result);
        } finally {
          const latencyMs = Date.now() - started;
          recordRequest(request, {
            key, alias: resolution.alias, strategy: resolution.strategy, endpoint: '/v1/' + endpoint,
            providerId: provider.id, providerName: provider.name, model: model.model_id,
            status: status === 200 ? 'success' : 'error', httpStatus: timeout.aborted ? 504 : status,
            usage, latencyMs, stream: false, attempts: [{ provider: provider.name, model: model.model_id, ok: status === 200, latencyMs }],
          });
        }
      } catch (error) {
        const failure = error instanceof ApiError ? error : timeout.aborted
          ? new ApiError(504, 'upstream_timeout', 'Provider timed out. Check for charges before retrying.')
          : new ApiError(502, 'upstream_error', 'No usable provider response. Check the endpoint before retrying.');
        return reply.code(failure.status).send(openaiErrorPayload(failure).body);
      } finally {
        client.cleanup();
      }
    });
  }
  for (const path of ['audio/transcriptions', 'audio/translations', 'images/edits', 'images/variations']) {
    app.post('/v1/' + path, async (request, reply) => {
      try { authenticateGateway(request); }
      catch (error) {
        const failure = openaiErrorPayload(error as Error, 401);
        return reply.code(failure.status).send(failure.body);
      }
      return reply.code(501).send({ error: { code: 'unsupported_capability', message: path + ' is not supported.' } });
    });
  }
}
