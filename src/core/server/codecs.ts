import * as anthropic from '../protocols/anthropic.ts';
import * as chat from '../protocols/chat.ts';
import * as responses from '../protocols/responses.ts';
import type { Event, IRRequest, IRResponse, Protocol } from '../protocols/ir.ts';
import { parseUsage } from '../protocols/chat.ts';

export type StreamFormatter = { start(): string; event(e: Event): string; end(failed: boolean): string };

export const clientCodecs = {
  chat: {
    parseRequest: chat.parseRequest,
    formatResponse: (r: IRResponse, _ir: IRRequest) => chat.formatResponse(r),
    streamFormatter: (model: string, ir: IRRequest): StreamFormatter => chat.streamFormatter(model, ir),
  },
  anthropic: {
    parseRequest: anthropic.parseRequest,
    formatResponse: (r: IRResponse, _ir: IRRequest) => anthropic.formatResponse(r),
    streamFormatter: (model: string, _ir: IRRequest): StreamFormatter => anthropic.streamFormatter(model),
  },
  responses: {
    parseRequest: responses.parseRequest,
    formatResponse: responses.formatResponse,
    streamFormatter: (model: string, ir: IRRequest): StreamFormatter => responses.streamFormatter(model, ir),
  },
};

/** Observes a natively forwarded Responses stream for usage and tool calls. */
function responsesObserver() {
  let tools = 0;
  return (d: any): Event[] => {
    const out: Event[] = [];
    const item = d.item;
    if (d.type === 'response.output_item.added' && /_call$/.test(item?.type)) {
      out.push({ type: 'tool_start', index: tools++, id: item.call_id ?? item.id, name: item.name ?? item.type });
    }
    if (d.type === 'response.output_text.delta') out.push({ type: 'text', text: d.delta });
    if (d.type === 'error') out.push({ type: 'error', message: d.message ?? 'upstream error' });
    if (d.type === 'response.failed') out.push({ type: 'error', message: d.response?.error?.message ?? 'response failed' });
    const u = d.response?.usage ?? (d.object === 'response' ? d.usage : undefined);
    if (u) {
      out.push({
        type: 'usage',
        usage: {
          ...parseUsage({ prompt_tokens: u.input_tokens, completion_tokens: u.output_tokens }),
          cacheRead: u.input_tokens_details?.cached_tokens,
          reasoning: u.output_tokens_details?.reasoning_tokens,
        },
      });
    }
    return out;
  };
}

function responsesParse(json: any): Event[] {
  const observe = responsesObserver();
  return [
    ...(json.output ?? []).flatMap((item: any) => [
      ...observe({ type: 'response.output_item.added', item }),
      ...(item.content ?? []).flatMap((c: any) => (c.text ? [{ type: 'text', text: c.text } as Event] : [])),
    ]),
    ...observe(json),
  ];
}

export const providerCodecs: Record<Protocol, { streamParser: () => (d: any) => Event[]; parseResponse: (json: any) => Event[] }> = {
  chat: { streamParser: chat.streamParser, parseResponse: chat.parseResponse },
  anthropic: { streamParser: anthropic.streamParser, parseResponse: anthropic.parseResponse },
  responses: { streamParser: responsesObserver, parseResponse: responsesParse },
};

export function errorBody(protocol: Protocol, status: number, message: string) {
  const type =
    { 400: 'invalid_request_error', 401: 'authentication_error', 403: 'permission_error', 404: 'not_found_error', 429: 'rate_limit_error', 529: 'overloaded_error' }[status]
    ?? 'api_error';
  return protocol === 'anthropic' ? { type: 'error', error: { type, message } } : { error: { message, type, code: status } };
}
