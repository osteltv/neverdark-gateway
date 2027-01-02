// Private distribution only. Unconfigured installations must make no external request.
import { MAX_MANIFEST_BYTES, parseManifestDocument, UpdateError } from './manifest.ts';


export { MAX_MANIFEST_BYTES };

export interface FeedResolution {
  url: string;
  /** True for a loopback or plain-HTTP feed, which is never production. */
  testFeed: boolean;
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

/** Resolves the feed to use, refusing a test feed that was not opted into. */
export function resolveFeedUrl(env: NodeJS.ProcessEnv = process.env): FeedResolution {
  const configured = (env.NDG_UPDATE_FEED_URL ?? '').trim();
  if (!configured) throw new UpdateError('feed_invalid', 'Configure NDG_UPDATE_FEED_URL for private updates.');

  let parsed: URL;
  try {
    parsed = new URL(configured);
  } catch {
    throw new UpdateError('feed_invalid', 'NDG_UPDATE_FEED_URL is not a valid URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new UpdateError('feed_invalid', 'The update feed must be served over http or https.');
  }
  if (parsed.username || parsed.password || parsed.hash || (env.NDG_UPDATE_FEED_TOKEN && parsed.protocol !== 'https:'))
    throw new UpdateError('feed_invalid', 'Use a private HTTPS feed without embedded credentials.');
  const testFeed = parsed.protocol === 'http:' || isLoopbackHost(parsed.hostname);
  if (testFeed && env.NDG_UPDATE_ALLOW_TEST_FEED !== '1') {
    throw new UpdateError(
      'feed_invalid',
      'A local or plain-HTTP update feed is only used when NDG_UPDATE_ALLOW_TEST_FEED=1 is set.',
    );
  }
  return { url: parsed.toString(), testFeed };
}

export interface FetchManifestOptions {
  url: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

/**
 * Downloads and parses the manifest document. This does not decide whether to
 * trust it — signature verification and the compatibility assessment happen in
 * the manager, in that order.
 */
export async function fetchUpdateManifest(options: FetchManifestOptions): Promise<Record<string, unknown>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? MAX_MANIFEST_BYTES;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(options.url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { accept: 'application/json', 'user-agent': 'neverdark-gateway-updater' },
    });
  } catch (error) {
    throw new UpdateError(
      'feed_unreachable',
      controller.signal.aborted
        ? 'The update server did not answer in time.'
        : `The update server could not be reached: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new UpdateError(
      'feed_http_error',
      response.status === 404
        ? 'No update feed was found. Nothing has been published for this product yet.'
        : `The update server answered ${response.status}.`,
    );
  }

  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new UpdateError('feed_too_large', 'The update manifest is larger than this build accepts.');
  }

  let text = '';
  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new UpdateError('feed_too_large', 'The update manifest is larger than this build accepts.');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } else {
    text = await response.text();
  }

  return parseManifestDocument(text);
}
// Scoped to a single configured HTTPS origin. Never forward credentials on redirect.
export function privateUpdateFetch(env: NodeJS.ProcessEnv, transport: typeof fetch = fetch): typeof fetch {
  const feed = resolveFeedUrl(env);
  const token = env.NDG_UPDATE_FEED_TOKEN?.trim();
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.username || url.password || url.hash ||
        (url.protocol !== 'https:' && !feed.testFeed) ||
        (token && (url.protocol !== 'https:' || url.origin !== new URL(feed.url).origin))) {
      throw new UpdateError('feed_invalid', 'Update destination is not permitted.');
    }
    const headers = new Headers(init?.headers);
    headers.set('Cache-Control', 'no-store');
    if (token) headers.set('Authorization', 'Bearer ' + token);
    return transport(input, { ...init, headers, redirect: 'error' });
  };
}
