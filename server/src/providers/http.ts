export class UpstreamError extends Error {
  status: number;
  retryable: boolean;
  constructor(message: string, status = 502, retryable = true) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.retryable = retryable;
  }
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

// Never copy arbitrary upstream bodies into the client, request history or logs.
export async function upstreamFailure(response: Response): Promise<UpstreamError> {
  await response.body?.cancel().catch(() => {});
  const status = response.ok ? 502 : response.status;
  const reason = status === 401 || status === 403 ? 'Check provider credentials and model access.'
    : status === 404 ? 'Provider endpoint or model was not found.'
    : status === 429 ? 'Provider rate limit or quota reached.'
    : status >= 500 ? 'Provider unavailable. Check provider status before retrying.'
    : 'The provider rejected the request. Check its format and model.';
  return new UpstreamError('HTTP ' + status + ': ' + reason, status, isRetryableStatus(status));
}

export function reportedUsage(input: unknown, output: unknown, total?: unknown) {
  const valid = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  if (!valid(input) || !valid(output)) return undefined;
  return { prompt_tokens: input, completion_tokens: output, total_tokens: valid(total) ? total : input + output };
}

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

/** Yield the `data:` payloads of a server-sent-events body. */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const rawEvent = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        for (const line of rawEvent.split('\n')) {
          const trimmed = line.trim();
          if (trimmed.startsWith('data:')) yield trimmed.slice(5).trim();
        }
        boundary = buffer.indexOf('\n\n');
      }
    }
    const tail = buffer.trim();
    if (tail.startsWith('data:')) yield tail.slice(5).trim();
  } finally {
    reader.releaseLock();
  }
}

export function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part && typeof part.text === 'string' ? part.text : ''))
      .join('');
  }
  return '';
}

export function withTimeout(signal: AbortSignal, ms: number): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error(`Upstream timed out after ${ms}ms`)), ms);
  return {
    signal: controller.signal,
    cancel: () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    },
  };
}
