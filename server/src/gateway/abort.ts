import type { FastifyReply } from 'fastify';

/**
 * Abort upstream work when the caller goes away. We watch the response stream,
 * not the request stream: a request's 'close' fires as soon as its body has been
 * read, which would cancel every request before the upstream is even called.
 */
export function clientAbort(reply: FastifyReply): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onClose = () => {
    if (!reply.raw.writableFinished) controller.abort(new Error('client disconnected'));
  };
  reply.raw.on('close', onClose);
  return { signal: controller.signal, cleanup: () => reply.raw.off('close', onClose) };
}
