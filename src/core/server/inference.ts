import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Event, type Protocol, newCollector } from '../protocols/ir.ts';
import { sseParser } from '../protocols/sse.ts';
import { providerHeaders, providerUrl } from '../providers/upstream.ts';
import { type Candidate, RouteError, plan } from '../routing/router.ts';
import { redactSecrets, toolAllowed } from '../security/redact.ts';
import type { RequestLog, Token } from '../storage/db.ts';
import type { Gateway } from '../gateway.ts';
import { clientCodecs, errorBody, providerCodecs } from './codecs.ts';
import { type Prepared, prepare } from './prepare.ts';

const RETRYABLE = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);
/** The request itself is at fault; another target would fail the same way. */
const NO_FALLBACK = new Set([400, 413, 422]);

class UpstreamError extends Error {
  status: number;
  retryAfterMs?: number;
  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export function requestNeeds(body: any, headers: IncomingMessage['headers']) {
  // Base64 payloads would dominate a character-based token estimate.
  const text = JSON.stringify(body, (k, v) => ((k === 'data' || k === 'url' || k === 'image_url') && typeof v === 'string' && v.length > 500 ? '' : v)) ?? '';
  return {
    tools: !!body.tools?.length,
    vision: /"type":"(input_image|image_url|image)"/.test(text),
    estimatedTokens: Math.ceil(text.length / 4),
    localOnly: headers['x-neverdark-privacy'] === 'local-only',
  };
}

const toolName = (t: any): string => t.function?.name ?? t.name ?? t.type;

function filterTools(gw: Gateway, body: any, adaptations: string[], actor: string) {
  const rules = gw.config.get().tools;
  if (!body.tools?.length || (!rules.allow.length && !rules.deny.length)) return body;
  const tools = body.tools.filter((t: any) => toolAllowed(toolName(t), rules));
  if (tools.length === body.tools.length) return body;
  const removed = body.tools.filter((t: any) => !tools.includes(t)).map(toolName);
  adaptations.push(`tools removed by policy: ${removed.join(', ')}`);
  gw.db.audit(actor, 'tools.filtered', removed.join(', '));
  const next = { ...body, tools };
  if (!tools.length) {
    delete next.tools;
    delete next.tool_choice;
  }
  return next;
}

/** Reads the body with an inactivity limit that resets on every chunk. */
async function* chunks(res: Response, idleMs: number, abort: AbortController) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const timer = setTimeout(() => abort.abort(new Error(`provider sent nothing for ${idleMs} ms`)), idleMs);
      const { done, value } = await reader.read().finally(() => clearTimeout(timer));
      if (done) break;
      yield decoder.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

async function callProvider(gw: Gateway, c: Candidate, prepared: Prepared, abort: AbortController): Promise<Response> {
  const { firstByteMs } = gw.config.get().timeouts;
  const headers = { ...providerHeaders(c.provider, gw.vault), ...prepared.headers };
  const timer = setTimeout(() => abort.abort(new Error(`no response within ${firstByteMs} ms`)), firstByteMs);
  let res: Response;
  try {
    res = await fetch(providerUrl(c.provider, prepared.path), {
      method: 'POST', headers, body: JSON.stringify(prepared.body), signal: abort.signal, redirect: 'error',
    });
  } catch (e: any) {
    const reason = abort.signal.reason?.message ?? e.cause?.message ?? e.message;
    throw new UpstreamError(`cannot reach ${c.providerId}: ${reason}`, 502);
  } finally {
    clearTimeout(timer);
  }
  if (res.ok) return res;
  const text = await res.text().catch(() => '');
  let message = text;
  try {
    const json = JSON.parse(text);
    message = json.error?.message ?? json.message ?? json.error ?? text;
  } catch {}
  const retryAfter = Number(res.headers.get('retry-after'));
  throw new UpstreamError(
    `${c.providerId} returned ${res.status}: ${String(message).slice(0, 1000)}`,
    res.status,
    retryAfter > 0 ? retryAfter * 1000 : undefined,
  );
}

async function write(res: ServerResponse, text: string) {
  if (!text || res.destroyed) return;
  if (!res.write(text)) await new Promise<void>((done) => {
    const finish = () => (res.off('drain', finish), res.off('close', finish), done());
    res.on('drain', finish).on('close', finish);
  });
}

function cost(c: Candidate, usage: ReturnType<typeof newCollector>['res']['usage']): Pick<RequestLog, 'cost_usd' | 'cost_source'> {
  if (usage.costUsd !== undefined) return { cost_usd: usage.costUsd, cost_source: 'provider-reported' };
  if (c.provider.local && !c.info.pricing) return { cost_usd: 0, cost_source: 'local' };
  const p = c.info.pricing;
  if (!p || usage.input === undefined || usage.output === undefined) return { cost_source: 'unknown' };
  const read = usage.cacheRead ?? 0;
  const written = usage.cacheWrite ?? 0;
  const usd =
    (Math.max(0, usage.input - read - written) * p.inputPerMTok +
      read * (p.cacheReadPerMTok ?? p.inputPerMTok) +
      written * (p.cacheWritePerMTok ?? p.inputPerMTok) +
      usage.output * p.outputPerMTok) / 1e6;
  return { cost_usd: usd, cost_source: 'estimated' };
}

const headerSafe = (s: string) => s.replace(/[^\x20-\x7e]/g, '?').slice(0, 1500);

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string>) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

export async function handleInference(
  gw: Gateway,
  inbound: Protocol,
  req: IncomingMessage,
  res: ServerResponse,
  original: any,
  token: Token,
  agent: string,
) {
  const config = gw.config.get();
  const started = Date.now();
  const id = `req_${randomUUID().replaceAll('-', '')}`;
  const log: RequestLog = {
    id, ts: started, token: token.name, agent, protocol: inbound, requested_model: String(original?.model ?? ''),
    status: 'error', stream: !!original?.stream, retries: 0, tool_calls: 0,
  };
  const attempts: { target: string; status: number; error: string }[] = [];
  const policyNotes: string[] = [];
  const headers = (extra: Record<string, string> = {}) => ({ 'x-neverdark-request-id': id, ...extra });
  let collector = newCollector('');
  let abort = new AbortController();
  let cancelled = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      cancelled = true;
      abort.abort(new Error('client disconnected'));
    }
  });

  try {
    const body = filterTools(gw, original, policyNotes, token.name);
    const { candidates, virtual } = plan(config, gw.db, gw.health, body.model, requestNeeds(body, req.headers), token);
    let failure: UpstreamError | Error | undefined;

    for (const c of candidates) {
      log.provider = c.providerId;
      log.model = c.model;
      let prepared: Prepared;
      try {
        prepared = prepare(inbound, body, c, req.headers, { redactPii: config.privacy.redactPii, toolExtras: gw.toolExtras });
      } catch (e: any) {
        // This target cannot represent the request; a later one may speak the protocol natively.
        failure = e;
        attempts.push({ target: `${c.providerId}/${c.model}`, status: e.status ?? 500, error: e.message });
        continue;
      }

      for (let attempt = 0; attempt <= config.retry.maxRetries && !cancelled; attempt++) {
        abort = new AbortController();
        const attemptStarted = Date.now();
        collector = newCollector(c.model);
        const adaptations = [...policyNotes, ...prepared.adaptations];
        const responseHeaders = () =>
          headers({
            'x-neverdark-provider': c.providerId,
            'x-neverdark-model': headerSafe(c.model),
            ...(adaptations.length ? { 'x-neverdark-adaptations': headerSafe(adaptations.join('; ')) } : {}),
          });
        const observe = (e: Event) => {
          collector.push(e);
          if (e.type === 'tool_start') {
            log.tool_calls!++;
            if (e.extra) gw.rememberToolExtra(e.id, e.extra);
          }
        };
        let committed = false;
        try {
          const upstream = await callProvider(gw, c, prepared, abort);
          const streaming = !!body.stream;
          if (streaming && !upstream.headers.get('content-type')?.includes('text/event-stream')) {
            throw new UpstreamError(`${c.providerId} did not return an event stream`, 502);
          }
          if (streaming) {
            const parse = providerCodecs[prepared.protocol].streamParser();
            const formatter = prepared.ir ? clientCodecs[inbound].streamFormatter(c.model, prepared.ir) : undefined;
            const split = sseParser();
            let done = false;
            let midError: string | undefined;
            const commit = async () => {
              if (committed) return;
              committed = true;
              log.ttft_ms = Date.now() - started;
              res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no', ...responseHeaders() });
              if (formatter) await write(res, formatter.start());
            };
            for await (const chunk of chunks(upstream, config.timeouts.idleMs, abort)) {
              for (const event of split(chunk)) {
                let data: any;
                if (event.data === '[DONE]') done = true;
                else if (event.data) data = JSON.parse(event.data);
                const events = data ? parse(data) : [];
                const error = events.find((e) => e.type === 'error') as Extract<Event, { type: 'error' }> | undefined;
                // An error before anything was sent can still be retried or fall back.
                if (error && !committed) throw new UpstreamError(`${c.providerId}: ${error.message}`, Number(error.status) || 502);
                events.forEach(observe);
                if (error) midError = error.message;
                if (data?.type === 'message_stop' || data?.type === 'response.completed' || data?.type === 'response.incomplete') done = true;
                if (data?.choices?.[0]?.finish_reason) done = true;
                if (!committed && !events.length && !event.data) continue;
                await commit();
                if (formatter) {
                  for (const e of events) await write(res, formatter.event(e));
                } else if (!(prepared.hideUsageChunk && data?.usage && !data.choices?.length)) {
                  await write(res, event.raw);
                }
              }
            }
            if (!done && !midError) throw new UpstreamError(`${c.providerId} closed the stream early`, 502);
            await commit();
            if (formatter) await write(res, formatter.end(!!midError));
            res.end();
            if (midError) throw new UpstreamError(`${c.providerId}: ${midError}`, 502);
          } else {
            const timer = setTimeout(() => abort.abort(new Error('response timed out')), config.timeouts.idleMs);
            const json: any = await upstream.json().finally(() => clearTimeout(timer));
            providerCodecs[prepared.protocol].parseResponse(json).forEach(observe);
            if (collector.res.error) throw new UpstreamError(`${c.providerId}: ${collector.res.error}`, 502);
            committed = true;
            sendJson(res, 200, prepared.ir ? clientCodecs[inbound].formatResponse(collector.res, prepared.ir) : json, responseHeaders());
          }
          gw.health.ok(c, Date.now() - attemptStarted);
          log.status = 'ok';
          log.http_status = 200;
          Object.assign(log, cost(c, collector.res.usage));
          log.adaptations = adaptations.join('; ') || undefined;
          return;
        } catch (e: any) {
          if (cancelled) {
            Object.assign(log, cost(c, collector.res.usage));
            return;
          }
          const error = e instanceof UpstreamError || e.status ? e : new UpstreamError(`${c.providerId}: ${abort.signal.reason?.message ?? e.message}`, 502);
          attempts.push({ target: `${c.providerId}/${c.model}`, status: error.status, error: redactSecrets(error.message) });
          if (RETRYABLE.has(error.status) || error.status === 401 || error.status === 403) gw.health.fail(c, redactSecrets(error.message));
          failure = error;
          if (committed) {
            // Output already reached the client: retrying would duplicate it.
            if (!res.writableEnded) {
              const formatter = prepared.ir ? clientCodecs[inbound].streamFormatter(c.model, prepared.ir) : undefined;
              const frame = formatter?.event({ type: 'error', message: redactSecrets(error.message) })
                ?? `event: error\ndata: ${JSON.stringify({ type: 'error', ...errorBody(inbound, 502, redactSecrets(error.message)) })}\n\n`;
              res.end(frame);
            }
            Object.assign(log, cost(c, collector.res.usage));
            log.http_status = 200;
            throw error;
          }
          const wait = error.retryAfterMs ?? config.retry.baseDelayMs * 2 ** attempt;
          if (!RETRYABLE.has(error.status) || attempt >= config.retry.maxRetries || wait > 30_000) break;
          log.retries!++;
          await sleep(wait, undefined, { signal: abort.signal }).catch(() => {});
        }
      }
      if (cancelled) return;
      if (!virtual || NO_FALLBACK.has((failure as any)?.status)) break;
    }
    throw failure ?? new RouteError('no target could serve the request', 503);
  } catch (e: any) {
    const message = redactSecrets(e.message ?? String(e));
    // A provider refusing the gateway's key must not look like the client's token was refused.
    const status = e instanceof UpstreamError && (e.status === 401 || e.status === 403) ? 502 : (e.status ?? 500);
    log.error = message;
    log.http_status ??= status;
    log.status = e instanceof RouteError && [403, 429].includes(status) ? 'blocked' : 'error';
    if (log.status === 'blocked') gw.db.audit(token.name, 'request.blocked', message);
    if (!res.headersSent) {
      sendJson(res, status, errorBody(inbound, status, message), headers(log.provider ? { 'x-neverdark-provider': log.provider } : {}));
    }
  } finally {
    if (cancelled) log.status = 'cancelled';
    const usage = collector.res.usage;
    log.input_tokens = usage.input;
    log.output_tokens = usage.output;
    log.cache_read_tokens = usage.cacheRead;
    log.cache_write_tokens = usage.cacheWrite;
    log.latency_ms = Date.now() - started;
    if (attempts.length) log.attempts = JSON.stringify(attempts);
    gw.db.insertRequest(log);
    if (config.logging.content) gw.db.saveContent(id, original, collector.res);
  }
}
