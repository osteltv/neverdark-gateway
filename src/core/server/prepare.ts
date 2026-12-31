// Builds the upstream request for one candidate: forwarded as-is when the provider
// speaks the client's protocol, translated through the canonical form otherwise.
import * as anthropic from '../protocols/anthropic.ts';
import * as chat from '../protocols/chat.ts';
import type { IRRequest, Protocol } from '../protocols/ir.ts';
import type { Candidate } from '../routing/router.ts';
import { redactPii } from '../security/redact.ts';
import { clientCodecs } from './codecs.ts';

const PATHS: Record<Protocol, string> = { chat: '/chat/completions', responses: '/responses', anthropic: '/messages' };

export type Prepared = {
  body: any;
  path: string;
  protocol: Protocol;
  headers: Record<string, string>;
  /** Set when translating. */
  ir?: IRRequest;
  adaptations: string[];
  /** Chat usage chunk was requested by the gateway, not the client. */
  hideUsageChunk: boolean;
};

export function prepare(
  inbound: Protocol,
  original: any,
  c: Candidate,
  clientHeaders: Record<string, string | string[] | undefined>,
  options: { redactPii: boolean; toolExtras: Map<string, unknown> },
): Prepared {
  const adaptations: string[] = [];
  const supported = c.provider.protocols ?? [c.provider.type === 'anthropic' ? 'anthropic' : 'chat'];
  let body = original;
  if (options.redactPii && !c.provider.local) {
    const redacted = redactPii(body);
    body = redacted.body;
    if (redacted.count) adaptations.push(`redacted ${redacted.count} PII value(s)`);
  }
  const headers: Record<string, string> = {};

  if (supported.includes(inbound)) {
    body = { ...body, model: c.model };
    let hideUsageChunk = false;
    if (inbound === 'chat' && body.stream && !c.provider.quirks?.noStreamUsage && !body.stream_options?.include_usage) {
      body.stream_options = { ...body.stream_options, include_usage: true };
      hideUsageChunk = true;
    }
    if (inbound === 'anthropic') {
      for (const h of ['anthropic-version', 'anthropic-beta']) {
        if (clientHeaders[h]) headers[h] = String(clientHeaders[h]);
      }
      // Reasoning produced by another provider earlier in the conversation has no Anthropic signature.
      const unsigned = (b: any) => b.type === 'thinking' && !b.signature;
      if (body.messages?.some((m: any) => Array.isArray(m.content) && m.content.some(unsigned))) {
        body.messages = body.messages.map((m: any) => (Array.isArray(m.content) ? { ...m, content: m.content.filter((b: any) => !unsigned(b)) } : m));
        adaptations.push('unsigned reasoning text not sent to Anthropic');
      }
    }
    return { body, path: PATHS[inbound], protocol: inbound, headers, adaptations, hideUsageChunk };
  }

  const target: Protocol = c.provider.type === 'anthropic' ? 'anthropic' : 'chat';
  const ir = clientCodecs[inbound].parseRequest(body, adaptations);
  for (const message of ir.messages) {
    for (const part of message.parts) {
      if (part.type === 'tool_call' && !part.extra) part.extra = options.toolExtras.get(part.id);
    }
  }
  const request = { ...ir, model: c.model };
  const built = target === 'anthropic'
    ? anthropic.buildRequest(request, { maxOutput: c.info.maxOutput }, adaptations)
    : chat.buildRequest(request, c.provider.quirks ?? {}, adaptations);
  adaptations.unshift(`translated ${inbound} to ${target}`);
  return { body: built, path: PATHS[target], protocol: target, headers, ir, adaptations, hideUsageChunk: false };
}
