import { matchesHistory } from './responses.ts';
import { responseFrames } from '../providers/eventStream.ts';
import { sha256 } from '../crypto.ts';
import { cancelLocal, localInputs, localResponse, prepareResponse } from './responses.ts';
import { once } from 'node:events';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { config } from '../env.ts';
import { ApiError, openaiErrorPayload } from '../errors.ts';
import { recordFailure, recordSuccess, resolveRoute } from '../routing.ts';
import { getProvider, findModel } from '../providers/index.ts';
import { headers } from '../providers/openai.ts';
import { joinUrl } from '../providers/http.ts';
import { authenticateGateway, recordRequest, requirePriceableTargets } from './auth.ts';
import { clientAbort } from './abort.ts';
import type { Usage } from '../types.ts';

const unsupported = (message: string) => new ApiError(400, 'unsupported_capability', message);

async function bounded(response: Response, limit=32 * 1024 * 1024): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Empty response');
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('Result too large');
      parts.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(parts);
}

function responseUsage(result:any): Usage | undefined {
  const {input_tokens:a,output_tokens:b}=result?.usage ?? {};
  if ([a,b,a+b].every(n=>Number.isSafeInteger(n) && n>=0))
    return {prompt_tokens:a,completion_tokens:b,total_tokens:a+b};
}

function decodeResponse(data:Buffer,upstreamHeaders:Record<string,string>) {
  const result=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
  if (Object.entries(upstreamHeaders).some(([name,value]) =>
      value && !['accept','content-type'].includes(name.toLowerCase()) && JSON.stringify(result).includes(value.replace(/^Bearer /i,''))))
    throw new Error('Unsafe response');
  return result;
}

// Native OpenAI-compatible POSTs only. Never translate a chat request into
// another modality or retry an operation with ambiguous billing.
function owner(request:FastifyRequest,id:string) {
  const auth=request.headers.authorization;
  const credential=auth?.toLowerCase().startsWith('bearer ') ? auth.slice(7) : String(request.headers['x-api-key']);
  return id+':'+sha256(JSON.stringify([id,credential.trim()]));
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
  app.post<{Params:{id:string}}>('/v1/responses/:id/cancel',async (request,reply)=>{
    reply.header('Cache-Control','no-store');
    try {
      const key=authenticateGateway(request);
      if (Object.keys(request.query as object).length || (request.body != null &&
          (typeof request.body!=='object' || Array.isArray(request.body) || Object.keys(request.body).length)))
        throw unsupported('Cancel accepts no parameters.');
      return cancelLocal(owner(request,key.id),request.params.id);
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
        const alias=body.model.trim();
        const resolveNative=()=>resolveRoute(alias,undefined,t=>{
          if (endpoint!=='responses') return false;
          const m=findModel(t.providerId,t.model);
          const p=getProvider(t.providerId);
          if (!m || !p || !JSON.parse(m.endpoints ?? '[]').includes('responses')) return false;
          const features=new Set(JSON.parse(m.chat_features ?? m.discovered_features ?? '[]'));
          const input=Array.isArray(body.input)?body.input:[];
          const format=(body.text as any)?.format?.type;
          if (body.stream && !features.has('stream') ||
              (body.tools || input.some(i=>i?.type?.startsWith?.('function_call'))) && !features.has('tools') ||
              body.parallel_tool_calls!=null && !features.has('parallel_tool_calls') ||
              body.tool_choice!=null && !features.has('tool_choice') ||
              input.some(i=>Array.isArray(i?.content) && i.content.some((c:any)=>c?.type==='input_image')) && !features.has('image_url') ||
              format && format!=='text' && !features.has(format) ||
              body.max_output_tokens!=null && (!Number.isSafeInteger(body.max_output_tokens) || Number(body.max_output_tokens)<1 || !Number.isSafeInteger(m.context_window) || Number(body.max_output_tokens)>=Number(m.context_window))) return false;
          return matchesHistory(owner(request,key.id),JSON.stringify([p.id,p.base_url,t.model,body.model]),body);
        });
        const resolution=resolveNative();
        const automatic=resolution.strategy==='auto';
        if (automatic && !resolution.targets.length)
          throw unsupported('No eligible automatic target for this endpoint and conversation.');
        if (!automatic && resolution.targets.length !== 1) throw unsupported('Select one explicit provider/model or single-target route.');
        // A retry must still match the original destination approval and live permissions.
        for (const [index,target] of resolution.targets.entries()) {
        if (index) {
          signal.throwIfAborted();
          const live=resolveNative();
          if (live.strategy!=='auto' || !live.targets.some(t=>t.providerId===target.providerId &&
              t.model===target.model && t.destination===target.destination))
            throw unsupported('Automatic target no longer available.');
        }
        const provider = getProvider(target.providerId);
        const model = findModel(target.providerId, target.model);
        if (!provider?.enabled || provider.kind !== 'openai' || !model?.enabled ||
            !JSON.parse(model.endpoints ?? '[]').includes(endpoint))
          throw unsupported('This model has no permission for ' + endpoint + '. Check Providers.');
        if (key.budgetUsd !== -1 && (endpoint !== 'embeddings' || !model.priced))
          throw new ApiError(402, 'unpriced_model', 'This operation cannot be billed safely against a key budget.');
        const streaming = endpoint === 'responses' && body.stream === true;
        const background=endpoint==='responses' && body.background===true;
        const retain=request.headers['x-ndg-local-continuation']==='true';
        if (background && (!retain || streaming || body.store===false))
          throw unsupported('Local background work requires X-NDG-Local-Continuation: true, storage and no streaming.');
        if ((body.stream != null && body.stream !== false && !streaming) ||
            (body.background != null && body.background !== false && !background) ||
            (body.store != null && body.store !== false && !(background && body.store===true)) ||
            (endpoint !== 'responses' && (body.tools || body.include || body.conversation || body.previous_response_id)))
          throw unsupported('Only foreground requests without remote storage are supported.');
        const lifecycle = endpoint === 'responses' ? prepareResponse(body,
          owner(request,key.id), JSON.stringify([provider.id,provider.base_url,model.model_id,body.model]),
          retain) : null;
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
        const account = () => {
          const latencyMs = Date.now() - started;
          recordRequest(request, {
            key, alias: resolution.alias, strategy: resolution.strategy, endpoint: '/v1/' + endpoint,
            providerId: provider.id, providerName: provider.name, model: model.model_id,
            status: status === 200 ? 'success' : 'error', httpStatus: timeout.aborted ? 504 : status,
            usage, latencyMs, stream: streaming, attempts: [{ provider: provider.name, model: model.model_id, ok: status === 200, latencyMs }],
          });
        };
        if (background && lifecycle) {
          signal.throwIfAborted();
          const job=lifecycle.start();
          const workSignal=AbortSignal.any([job.controller.signal,timeout]);
          const execute=async () => {
            try {
              const upstream=await fetch(joinUrl(provider.base_url,endpoint),{
                method:'POST',headers:upstreamHeaders,redirect:'error',signal:workSignal,
                body:JSON.stringify({...payload,background:false,store:false}),
              });
              if (!upstream.ok) {
                await upstream.body?.cancel();
                throw new Error('Upstream rejected response');
              }
              const result=decodeResponse(await bounded(upstream,1024*1024),upstreamHeaders);
              if (automatic) result.model=body.model;
              usage=responseUsage(result);
              workSignal.throwIfAborted();
              status=lifecycle.finish(result);
            } catch {
              status=job.controller.signal.aborted ? 499 : timeout.aborted ? 504 : 502;
              lifecycle.fail(timeout.aborted);
            } finally {
              account();
            }
          };
          void execute().catch(()=>app.log.error('Background response accounting failed'));
          return reply.header('Cache-Control','no-store').send(job.initial);
        }
        try {
          const response = await fetch(joinUrl(provider.base_url, endpoint), {
            method: 'POST', headers: upstreamHeaders, redirect: 'error', signal, body: form ?? JSON.stringify(payload),
          });
          if (!response.ok) {
            await response.body?.cancel();
            status = response.status >= 400 ? response.status : 502;
            if (automatic && (status===429 || status===503)) {
              recordFailure(target,'HTTP '+status);
              if (index+1<resolution.targets.length) continue;
            }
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
                  let event = JSON.parse(json);
                  if (typeof event?.type!=='string') throw new Error('Missing event type');
                  if (event.type==='error') {
                    // Only return recognized codes. Provider diagnostics may contain private data.
                    const code=event.code ?? event.error?.code;
                    event={type:'error',sequence_number:event.sequence_number,
                      code:['rate_limit_exceeded','context_length_exceeded','invalid_request_error','server_error'].includes(code)
                        ? code : 'upstream_error',
                      message:'Provider stopped the response. Check for charges before retrying.',param:null};
                  }
                  signal.throwIfAborted();
                  if (event.type==='response.created' && event.response?.status!=null &&
                      !['queued','in_progress'].includes(event.response.status)) throw new Error('Bad creation state');
                  if (event.type==='response.in_progress' && event.response?.status!=='in_progress')
                    throw new Error('Bad progress state');
                  if (event.type==='response.failed' && event.response) {
                    event.response.error={code:'upstream_error',message:'Provider failed. Check charges before retrying.'};
                    delete event.error;
                  } else if (event.error!=null || event.response?.error!=null) throw new Error('Unexpected event error');
                  if (event.type==='response.created' && (sequence!==-1 || typeof event.response?.id!=='string' || !event.response.id))
                    throw new Error('Invalid response creation');
                  if (declared && declared!==event.type) throw new Error('Event name mismatch');
                  if (!/^(response\.[a-z0-9_.]+|error)$/.test(event.type) ||
                      secrets.some(secret => JSON.stringify(event).includes(secret))) throw new Error('Invalid stream');
                  event.sequence_number ??= sequence+1;
                  if (!Number.isSafeInteger(event.sequence_number) || event.sequence_number <= sequence) throw new Error('Out of order');
                  sequence = event.sequence_number;
                  if (automatic && event.response?.model!=null) event.response.model=body.model;
                  if (event.response?.id) {
                    if (typeof event.response.id!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(event.response.id))
                      throw new Error('Invalid stream id');
                    if (responseId && responseId !== event.response.id) throw new Error('Changed response');
                    responseId = event.response.id;
                    if (lifecycle!.previous) event.response.previous_response_id=lifecycle!.previous;
                  }
                  const terminal = ['response.completed','response.incomplete','response.failed','response.cancelled'].includes(event.type);
                  if (terminal) {
                    if (event.type !== 'response.'+event.response?.status) throw new Error('Mismatched status');
                    status = lifecycle!.finish(event.response);
                    usage=responseUsage(event.response);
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
          const result = lifecycle ? decodeResponse(data,upstreamHeaders) : JSON.parse(data.toString('utf8'));
          if (endpoint === 'responses' ? result?.object !== 'response' : transcript ? typeof result?.text !== 'string' : !Array.isArray(result?.data))
            throw new Error('Invalid upstream response');
          if (automatic) result.model=body.model;
          const prompt = endpoint === 'embeddings' ? result.usage?.prompt_tokens : result.usage?.input_tokens;
          const completion = endpoint === 'embeddings' ? 0 : result.usage?.output_tokens;
          if (!media && endpoint !== 'images/generations' && [prompt, completion].every(n => Number.isSafeInteger(n) && n >= 0))
            usage = { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
          signal.throwIfAborted();
          status = lifecycle ? lifecycle.finish(result) : 200;
          return reply.header('Cache-Control','no-store').send(result);
        } finally {
          if (client.signal.aborted && status!==200) status=499;
          if (automatic && status===200) recordSuccess(target);
          account();
        }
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
