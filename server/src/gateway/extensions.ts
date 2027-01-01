import { sha256 } from '../crypto.ts';
import { localInputs, localResponse, prepareResponse } from './responses.ts';
import { once } from 'node:events';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { config } from '../env.ts';
import { ApiError, openaiErrorPayload } from '../errors.ts';
import { resolveRoute } from '../routing.ts';
import { getProvider, findModel } from '../providers/index.ts';
import { headers } from '../providers/openai.ts';
import { joinUrl } from '../providers/http.ts';
import { authenticateGateway, recordRequest, requirePriceableTargets } from './auth.ts';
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
function owner(request:FastifyRequest,id:string) {
  const auth=request.headers.authorization;
  const credential=auth?.toLowerCase().startsWith('bearer ') ? auth.slice(7) : String(request.headers['x-api-key']);
  return sha256(JSON.stringify([id,credential.trim()]));
}

// Retain only the current SSE frame. CRLF may span two reads. Incomplete
// frames at EOF must not commit a response or a continuation.
function responseFrames() {
  let cr=false, declared='', size=0;
  let partial:string[]=[];
  let data:string[]=[];
  return function* decode(chunk:string) {
    let start=0;
    for (let i=0;i<chunk.length;i++) {
      const char=chunk[i];
      const skip=cr && char==='\n';
      cr=char==='\r';
      if (skip) { start=i+1; continue; }
      if (++size>4*1024*1024) throw new Error('Event too large');
      if (!cr && char!=='\n') continue;
      partial.push(chunk.slice(start,i));
      start=i+1;
      const line=partial.join('');
      partial=[];
      if (!line) {
        if (data.length) yield {json:data.join('\n'),declared};
        data=[];
        declared='';
        size=0;
      } else if (line.startsWith('data:') || line==='data') data.push(line.slice(5).replace(/^ /,''));
      else if (line.startsWith('event:')) declared=line.slice(6).trim();
    }
    if (start<chunk.length) partial.push(chunk.slice(start));
  };
}

export async function registerExtensions(app: FastifyInstance) {
  app.get<{Params:{id:string}, Querystring:Record<string,unknown>}>('/v1/responses/:id/input_items',async (request,reply)=>{
    reply.header('Cache-Control','no-store');
    try {
      const key=authenticateGateway(request);
      return localInputs(owner(request,key.id),request.params.id,request.query);
    } catch (error) {
      const failure=openaiErrorPayload(error as Error);
      return reply.code(failure.status).send(failure.body);
    }
  });
  app.route<{Params:{id:string}}>({
    method:['GET','DELETE'],url:'/v1/responses/:id',
    async handler(request,reply) {
      reply.header('Cache-Control','no-store');
      try {
        const key=authenticateGateway(request);
        if (Object.keys(request.query as object).length) throw unsupported('Local response lookup does not accept query parameters.');
        return localResponse(owner(request,key.id),request.params.id,request.method==='DELETE');
      } catch (error) {
        const failure=openaiErrorPayload(error as Error);
        return reply.code(failure.status).send(failure.body);
      }
    },
  });
  app.addContentTypeParser('multipart/form-data', {parseAs:'buffer', bodyLimit: 26 * 1024 * 1024},
    (_req, body, done) => done(null, body));
  for (const endpoint of ['responses', 'embeddings', 'images/generations', 'audio/speech', 'audio/transcriptions', 'audio/translations', 'images/edits', 'images/variations']) {
    app.post('/v1/' + endpoint, async (request, reply) => {
      const started = Date.now();
      const client = clientAbort(reply);
      const timeout = AbortSignal.timeout(config.upstreamTimeoutMs);
      const signal = AbortSignal.any([client.signal, timeout]);
      try {
        const key = authenticateGateway(request);
        const media = ['audio/transcriptions','audio/translations','images/edits','images/variations'].includes(endpoint);
        let form: FormData | undefined;
        let body = request.body as Record<string, unknown>;
        if (media) {
          if (!Buffer.isBuffer(request.body)) throw unsupported('Use multipart/form-data with a model and file.');
          try {
            form = await new Response(new Uint8Array(request.body), {
              headers:{'content-type':request.headers['content-type'] ?? ''},
            }).formData();
          } catch { throw unsupported('Invalid multipart body.'); }
          const audio = endpoint.startsWith('audio/');
          const files = audio ? form.getAll('file') : [...form.getAll('image'),...form.getAll('image[]')];
          if (!files.length || files.some(file => typeof file === 'string' || !file.size) ||
              (audio && files.length !== 1) || form.getAll('model').length !== 1 || form.has('stream'))
            throw unsupported('Supply one model and the required media files without streaming.');
          body = Object.fromEntries(form);
        } else if (Buffer.isBuffer(request.body)) throw unsupported('Use application/json.');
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
        const streaming = endpoint === 'responses' && body.stream === true;
        if ((body.stream != null && body.stream !== false && !streaming) ||
            (body.background != null && body.background !== false) || (body.store != null && body.store !== false) ||
            (endpoint !== 'responses' && (body.tools || body.include || body.conversation || body.previous_response_id)))
          throw unsupported('Only foreground requests without remote storage are supported.');
        const lifecycle = endpoint === 'responses' ? prepareResponse(body,
          owner(request,key.id), JSON.stringify([provider.id,provider.base_url,model.model_id,body.model]),
          request.headers['x-ndg-local-continuation'] === 'true') : null;
        if (endpoint === 'audio/speech' && typeof body.voice !== 'string')
          throw unsupported('Choose a named voice.');
        const payload = { ...(lifecycle?.payload ?? body), model: model.model_id };
        const upstreamHeaders = headers(provider);
        if (endpoint === 'audio/speech') upstreamHeaders.accept = 'audio/*, application/octet-stream';
        if (form) {
          form.set('model', model.model_id);
          for (const name of Object.keys(upstreamHeaders)) {
            if (['content-type','content-length'].includes(name.toLowerCase())) delete upstreamHeaders[name];
          }
        }
        if (streaming) upstreamHeaders.accept = 'text/event-stream';
        if (key.budgetUsd !== -1) {
          if (typeof body.input !== 'string') throw unsupported('Use one text input per budgeted embedding request.');
          requirePriceableTargets(key,resolution);
        }
        let usage: Usage | undefined;
        let status = 502;
        try {
          const response = await fetch(joinUrl(provider.base_url, endpoint), {
            method: 'POST', headers: upstreamHeaders, redirect: 'error', signal, body: form ?? JSON.stringify(payload),
          });
          if (!response.ok) {
            await response.body?.cancel();
            status = response.status >= 400 ? response.status : 502;
            throw new ApiError(status, 'upstream_error', 'Provider rejected ' + endpoint + ' (HTTP ' + status + ').');
          }
          if (streaming) {
            if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/event-stream' || !response.body)
              throw new Error('Expected event stream');
            const secrets = Object.entries(upstreamHeaders).filter(([k,v]) => v && !['accept','content-type'].includes(k.toLowerCase()))
              .map(([,v]) => v.replace(/^Bearer /i,''));
            const frames = responseFrames();
            let sequence = -1;
            let responseId: string | undefined;
            reply.hijack();
            reply.raw.writeHead(200, {'content-type':'text/event-stream', 'cache-control':'no-store'});
            try {
              for await (const chunk of response.body.pipeThrough(new TextDecoderStream('utf-8',{fatal:true}))) {
                for (const {json,declared} of frames(chunk)) {
                  const event = JSON.parse(json);
                  if (declared && declared!==event.type) throw new Error('Event name mismatch');
                  if (!/^(response\.[a-z0-9_.]+|error)$/.test(event.type) ||
                      secrets.some(secret => JSON.stringify(event).includes(secret))) throw new Error('Invalid stream');
                  event.sequence_number ??= sequence+1;
                  if (!Number.isSafeInteger(event.sequence_number) || event.sequence_number <= sequence) throw new Error('Out of order');
                  sequence = event.sequence_number;
                  if (event.response?.id) {
                    if (responseId && responseId !== event.response.id) throw new Error('Changed response');
                    responseId = event.response.id;
                    if (lifecycle!.previous) event.response.previous_response_id=lifecycle!.previous;
                  }
                  const terminal = ['response.completed','response.incomplete','response.failed','response.cancelled'].includes(event.type);
                  if (terminal) {
                    if (event.type !== 'response.'+event.response?.status) throw new Error('Mismatched status');
                    status = lifecycle!.finish(event.response);
                    const {input_tokens:a,output_tokens:b} = event.response.usage ?? {};
                    if ([a,b].every(n => Number.isSafeInteger(n) && n >= 0))
                      usage = {prompt_tokens:a,completion_tokens:b,total_tokens:a+b};
                  }
                  if (!reply.raw.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n'))
                    await once(reply.raw,'drain',{signal});
                  if (terminal || event.type==='error') return;
                }
              }
              throw new Error('Incomplete stream');
            } catch {
              status = client.signal.aborted ? 499 : timeout.aborted ? 504 : 502;
              if (!reply.raw.destroyed) reply.raw.write('event: error\ndata: '+JSON.stringify({
                type:'error',sequence_number:sequence+1,code:timeout.aborted?'upstream_timeout':'upstream_error',
                message:'Response stream interrupted. Check for charges before retrying.',
              })+'\n\n');
            } finally { reply.raw.end(); }
            return;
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
          const transcript = media && endpoint.startsWith('audio/');
          if (transcript && ['text','srt','vtt'].includes(String(body.response_format))) {
            status = 200;
            return reply.type('text/plain; charset=utf-8').send(data);
          }
          const result = JSON.parse(data.toString('utf8'));
          if (lifecycle && Object.entries(upstreamHeaders).some(([name,value]) =>
            value && !['accept','content-type'].includes(name.toLowerCase()) && JSON.stringify(result).includes(value.replace(/^Bearer /i,''))))
            throw new Error('Unsafe response');
          if (endpoint === 'responses' ? result?.object !== 'response' : transcript ? typeof result?.text !== 'string' : !Array.isArray(result?.data))
            throw new Error('Invalid upstream response');
          const prompt = endpoint === 'embeddings' ? result.usage?.prompt_tokens : result.usage?.input_tokens;
          const completion = endpoint === 'embeddings' ? 0 : result.usage?.output_tokens;
          if (!media && endpoint !== 'images/generations' && [prompt, completion].every(n => Number.isSafeInteger(n) && n >= 0))
            usage = { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
          status = lifecycle ? lifecycle.finish(result) : 200;
          return reply.header('Cache-Control','no-store').send(result);
        } finally {
          const latencyMs = Date.now() - started;
          recordRequest(request, {
            key, alias: resolution.alias, strategy: resolution.strategy, endpoint: '/v1/' + endpoint,
            providerId: provider.id, providerName: provider.name, model: model.model_id,
            status: status === 200 ? 'success' : 'error', httpStatus: timeout.aborted ? 504 : status,
            usage, latencyMs, stream: streaming, attempts: [{ provider: provider.name, model: model.model_id, ok: status === 200, latencyMs }],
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
}
