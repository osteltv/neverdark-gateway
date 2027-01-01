/**
 * Downloads an installer and proves it is the file the signed manifest names.
 *
 * Progress is real: the bytes counted are the bytes the network handed over, the
 * percentage is that count against the size the server declared (or against the
 * signed manifest size when the server does not declare one), and the speed is
 * measured from those same bytes over elapsed time. When no total is known the
 * percentage is null and the interface shows an indeterminate indicator rather
 * than an invented one.
 */

import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { UpdateError } from './manifest.ts';

export interface DownloadProgress {
  receivedBytes: number;
  /** Bytes expected, or null when no total is known. */
  totalBytes: number | null;
  /** 0–100 from real bytes, or null when no total is known. */
  percent: number | null;
  /** Bytes per second measured from the transfer itself, or null before it starts. */
  bytesPerSecond: number | null;
  elapsedMs: number;
}

export interface DownloadOptions {
  url: string;
  /** Where the verified installer is finally placed. */
  destination: string;
  expectedSha256: string;
  /** Size from the signed manifest, used when the server does not declare one. */
  expectedSize?: number | null;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
  /** Minimum time between progress callbacks; 0 reports every chunk. */
  progressIntervalMs?: number;
  now?: () => number;
}

export interface DownloadResult {
  path: string;
  bytes: number;
  sha256: string;
}

export async function downloadArtifact(options: DownloadOptions): Promise<DownloadResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  const interval = options.progressIntervalMs ?? 200;

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) throw new UpdateError('download_cancelled', 'The download was cancelled.');
    options.signal.addEventListener('abort', abort, { once: true });
  }

  await mkdir(dirname(options.destination), { recursive: true });
  const partial = `${options.destination}.part`;
  await rm(partial, { force: true });

  const startedAt = now();
  let response: Response;
  try {
    response = await fetchImpl(options.url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { accept: 'application/octet-stream', 'user-agent': 'neverdark-gateway-updater' },
    });
  } catch (error) {
    options.signal?.removeEventListener('abort', abort);
    throw new UpdateError(
      'download_failed',
      controller.signal.aborted
        ? 'The download was cancelled.'
        : `The installer could not be downloaded: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!response.ok) {
    options.signal?.removeEventListener('abort', abort);
    throw new UpdateError('download_failed', `The installer download answered ${response.status}.`);
  }

  const declared = Number(response.headers.get('content-length') ?? '');
  const totalBytes =
    Number.isFinite(declared) && declared > 0 ? declared : options.expectedSize && options.expectedSize > 0 ? options.expectedSize : null;

  const hash = createHash('sha256');
  const file = createWriteStream(partial);
  const finished = new Promise<void>((resolve, reject) => {
    file.once('finish', resolve);
    file.once('error', reject);
  });

  let receivedBytes = 0;
  let lastEmit = 0;

  const report = (force: boolean) => {
    if (!options.onProgress) return;
    const timestamp = now();
    if (!force && interval > 0 && timestamp - lastEmit < interval) return;
    lastEmit = timestamp;
    const elapsedMs = Math.max(0, timestamp - startedAt);
    options.onProgress({
      receivedBytes,
      totalBytes,
      percent: totalBytes ? Math.min(100, Math.round((receivedBytes / totalBytes) * 1000) / 10) : null,
      bytesPerSecond: elapsedMs > 0 ? Math.round((receivedBytes / elapsedMs) * 1000) : null,
      elapsedMs,
    });
  };

  try {
    if (response.body) {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        receivedBytes += value.byteLength;
        hash.update(value);
        if (!file.write(Buffer.from(value))) {
          await new Promise<void>((resolve) => file.once('drain', resolve));
        }
        report(false);
      }
    } else {
      const buffer = Buffer.from(await response.arrayBuffer());
      receivedBytes = buffer.byteLength;
      hash.update(buffer);
      file.write(buffer);
    }
    report(true);
    file.end();
    await finished;
  } catch (error) {
    file.destroy();
    await rm(partial, { force: true });
    options.signal?.removeEventListener('abort', abort);
    throw new UpdateError(
      'download_cancelled',
      controller.signal.aborted
        ? 'The download was interrupted before it finished.'
        : `The download failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  options.signal?.removeEventListener('abort', abort);

  const digest = hash.digest('hex');
  if (options.expectedSize && receivedBytes !== options.expectedSize) {
    await rm(partial, { force: true });
    throw new UpdateError(
      'size_mismatch',
      `The installer is ${receivedBytes} bytes but the signed manifest states ${options.expectedSize}. It was discarded.`,
    );
  }
  if (digest !== options.expectedSha256.toLowerCase()) {
    await rm(partial, { force: true });
    throw new UpdateError('checksum_mismatch', 'The downloaded installer does not match the checksum in the signed manifest. It was discarded.');
  }

  await rm(options.destination, { force: true });
  await rename(partial, options.destination);
  const written = await stat(options.destination);
  return { path: options.destination, bytes: written.size, sha256: digest };
}
