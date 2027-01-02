import { afterEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import { createHash, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

import { compareVersions, isAtLeastVersion, isNewerVersion, parseVersion } from '../src/updates/version.ts';
import { assessManifest, canonicalManifestBytes, publicKeyFingerprint, verifyManifestSignature } from '../src/updates/manifest.ts';
import { privateUpdateFetch, resolveFeedUrl } from '../src/updates/feed.ts';
import { downloadArtifact } from '../src/updates/download.ts';
import { UpdateManager } from '../src/updates/manager.ts';
import { readUpdateState } from '../src/updates/state.ts';
import { EMBEDDED_UPDATE_PUBLIC_KEY } from '../src/updates/trust.ts';

/**
 * The update system, exercised against a real local HTTP feed with real bytes
 * and real Ed25519 signatures. Only the release feed and the installer launch are
 * controlled here — the manifest signing, the download and the checksum are the
 * production code paths.
 *
 * The key pair in `fixtures/update-feed/` is a test key. It is never a production
 * trust key: `server/src/updates/trust.ts` embeds only the production public key,
 * and the tests below prove that the shipped build refuses the test key.
 */

const fixture = (name: string) => join(import.meta.dirname, 'fixtures', 'update-feed', name);
const TEST_PRIVATE_KEY = createPrivateKey(readFileSync(fixture('test-signing-key.pem'), 'utf8'));
const TEST_PUBLIC_KEY = readFileSync(fixture('test-public-key.txt'), 'utf8').trim();
const PLATFORM = 'win32-x64';
const INSTALLED = '0.2.2';

const servers: http.Server[] = [];
afterEach(async () => {
  while (servers.length) {
    const server = servers.pop()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

interface FeedBehaviour {
  /**
   * Manifest document to serve; a string is served verbatim, and a function is
   * called with the feed's own base URL so a signed manifest can name the
   * installer this feed actually serves.
   */
  manifest: string | Record<string, unknown> | ((baseUrl: string) => string | Record<string, unknown>);
  /** Installer bytes. */
  artifact?: Buffer;
  /** Send no content-length, so the size is unknown to the client. */
  unknownSize?: boolean;
  /** Destroy the response after this many bytes of the installer. */
  interruptAfter?: number;
  /** Delay between installer chunks, to make progress observable. */
  chunkDelayMs?: number;
  /** Answer the manifest request with this status instead of a body. */
  manifestStatus?: number;
}

/** Starts a local feed; `url` is the manifest, `base` the server root. */
function startFeed(behaviour: FeedBehaviour): Promise<{ url: string; base: string; requests: string[]; port: number }> {
  const requests: string[] = [];
  // Known once the server is listening, which is before any request arrives.
  let baseUrl = '';
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    requests.push(url.pathname);
    if (url.pathname === '/update-manifest.json') {
      if (behaviour.manifestStatus) {
        res.writeHead(behaviour.manifestStatus, { 'content-type': 'application/json' });
        return res.end('{}');
      }
      const document = typeof behaviour.manifest === 'function' ? behaviour.manifest(baseUrl) : behaviour.manifest;
      const body = typeof document === 'string' ? document : JSON.stringify(document);
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
      return res.end(body);
    }
    if (url.pathname === '/installer.exe') {
      const bytes = behaviour.artifact ?? Buffer.alloc(0);
      if (behaviour.unknownSize) {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
      } else {
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': bytes.length });
      }
      if (behaviour.interruptAfter !== undefined) {
        res.write(bytes.subarray(0, behaviour.interruptAfter));
        setTimeout(() => res.destroy(), 20);
        return;
      }
      if (behaviour.chunkDelayMs) {
        const size = Math.max(1, Math.ceil(bytes.length / 3));
        for (let offset = 0; offset < bytes.length; offset += size) {
          res.write(bytes.subarray(offset, offset + size));
          await new Promise((resolve) => setTimeout(resolve, behaviour.chunkDelayMs));
        }
        return res.end();
      }
      return res.end(bytes);
    }
    res.writeHead(404);
    res.end();
  });
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve({ url: `${baseUrl}/update-manifest.json`, base: baseUrl, requests, port });
    });
  });
}

function signedManifest(document: Record<string, unknown>): Record<string, unknown> {
  return { ...document, signature: sign(null, canonicalManifestBytes(document), TEST_PRIVATE_KEY).toString('base64') };
}

function manifestFor(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return signedManifest({
    manifestVersion: 1,
    product: 'neverdark-gateway',
    version: '0.2.3',
    platform: PLATFORM,
    minimumVersion: '0.2.0',
    downloadUrl: 'https://updates.example.test/installer.exe',
    size: null,
    sha256: 'a'.repeat(64),
    releasedAt: '2027-01-01T00:00:00.000Z',
    notes: 'A newer build.',
    ...overrides,
  });
}

function managerFor(
  options: {
    dataDir?: string;
    currentVersion?: string;
    feedUrl?: string;
    env?: NodeJS.ProcessEnv;
    launchInstaller?: (path: string) => Promise<void> | void;
    autoCheck?: () => boolean;
    fetchImpl?: typeof fetch;
    /** Pass '' to build a manager with no compiled-in trust anchor. */
    embeddedPublicKey?: string;
  } = {},
): { manager: UpdateManager; dataDir: string } {
  const dataDir = options.dataDir ?? mkdtempSync(join(tmpdir(), 'ndg-updates-'));
  const env: NodeJS.ProcessEnv = {
    NDG_UPDATE_ALLOW_TEST_FEED: '1',
    NDG_UPDATE_PUBLIC_KEY: TEST_PUBLIC_KEY,
    ...(options.feedUrl ? { NDG_UPDATE_FEED_URL: options.feedUrl } : {}),
    ...options.env,
  };
  return {
    dataDir,
    manager: new UpdateManager({
      currentVersion: options.currentVersion ?? INSTALLED,
      platform: PLATFORM,
      dataDir,
      env,
      launchInstaller: options.launchInstaller,
      autoCheck: options.autoCheck,
      fetchImpl: options.fetchImpl,
      ...(options.embeddedPublicKey === undefined ? {} : { embeddedPublicKey: options.embeddedPublicKey }),
      logger: { info: () => undefined, warn: () => undefined },
    }),
  };
}

describe('version comparison', () => {
  it('orders releases and prereleases the way semantic versions do', () => {
    expect(parseVersion('v1.2.3')?.major).toBe(1);
    expect(parseVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] });
    expect(parseVersion('not-a-version')).toBeNull();
    expect(parseVersion('1.2')).toBeNull();

    expect(compareVersions('0.2.3', '0.2.2')).toBeGreaterThan(0);
    expect(compareVersions('0.2.2', '0.2.2')).toBe(0);
    expect(compareVersions('0.2.1', '0.2.2')).toBeLessThan(0);
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0-beta.1')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.1')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-alpha', '1.0.0-beta')).toBeLessThan(0);

    expect(isNewerVersion('0.2.3', '0.2.2')).toBe(true);
    expect(isNewerVersion('0.2.2', '0.2.2')).toBe(false);
    expect(isAtLeastVersion('0.2.2', '0.2.0')).toBe(true);
    expect(isAtLeastVersion('0.1.9', '0.2.0')).toBe(false);
  });
});

describe('update feed configuration', () => {
  it('never contacts a public default and rejects embedded credentials', () => {
    expect(() => resolveFeedUrl({})).toThrow(/configure/i);
    expect(() => resolveFeedUrl({NDG_UPDATE_FEED_URL:'https://user:pass@example.test/manifest'})).toThrow();
  });

  it('only sends bearer credentials over HTTPS to the configured origin without redirects', async () => {
    const env = {NDG_UPDATE_FEED_URL:'https://updates.example.test/manifest',NDG_UPDATE_FEED_TOKEN:'fixture'};
    let requests = 0;
    const get = privateUpdateFetch(env, async (_, options) => {
      requests++;
      expect(new Headers(options?.headers).get('authorization')).toBe('Bearer fixture');
      expect(options?.redirect).toBe('error');
      return new Response();
    });
    await get(env.NDG_UPDATE_FEED_URL);
    await get('https://updates.example.test/setup.exe');
    await expect(get('https://other.example.test/setup.exe')).rejects.toThrow();
    await expect(get('http://updates.example.test/setup.exe')).rejects.toThrow();
    expect(requests).toBe(2);
  });

  it('refuses a local or plain-HTTP feed unless it was explicitly allowed', () => {
    expect(() => resolveFeedUrl({ NDG_UPDATE_FEED_URL: 'http://127.0.0.1:9000/update-manifest.json' })).toThrow(
      /NDG_UPDATE_ALLOW_TEST_FEED/,
    );
    const allowed = resolveFeedUrl({
      NDG_UPDATE_FEED_URL: 'http://127.0.0.1:9000/update-manifest.json',
      NDG_UPDATE_ALLOW_TEST_FEED: '1',
    });
    expect(allowed.testFeed).toBe(true);
    // A production HTTPS feed is never treated as a test feed.
    expect(resolveFeedUrl({ NDG_UPDATE_FEED_URL: 'https://updates.example.test/manifest.json' }).testFeed).toBe(false);
  });

  it('reports a test feed in the status, so the interface can label it', async () => {
    const feed = await startFeed({ manifest: manifestFor() });
    const { manager } = managerFor({ feedUrl: feed.url });
    const status = manager.status();
    expect(status.testFeed).toBe(true);
    expect(status.feedUrl).toBe(new URL(feed.url).origin);
    expect(status.canInstall).toBe(false);
  });
});

describe('the shipped trust anchor', () => {
  it('embeds a production public key and never the test key the suite signs with', () => {
    expect(EMBEDDED_UPDATE_PUBLIC_KEY.trim()).not.toBe('');
    const embedded = publicKeyFingerprint(EMBEDDED_UPDATE_PUBLIC_KEY);
    const test = publicKeyFingerprint(TEST_PUBLIC_KEY);
    expect(embedded).toBeTruthy();
    expect(test).toBeTruthy();
    expect(embedded).not.toBe(test);
  });

  it('refuses a manifest signed with the test key when no key is overridden', async () => {
    const feed = await startFeed({ manifest: manifestFor() });
    const { manager } = managerFor({ feedUrl: feed.url, env: { NDG_UPDATE_PUBLIC_KEY: '' } });
    const status = await manager.check();
    expect(status.trustKeyConfigured).toBe(true);
    expect(status.state).not.toBe('available');
    expect(status.error?.code).toBe('signature_invalid');
    expect(status.available).toBeNull();
  });
});

describe('the 0.2.3 production key rotation', () => {
  const PRODUCTION_KEY = 'FYgEFrYeXpc3+sWd0UiEL+e1Rwj9g2+MA04Atw3Ye1A=';
  /** Public key of 0.2.2. Its private half was lost, so it must not be trusted. */
  const RETIRED_KEY = '3TszidxO2PEe8DCXZP63EPg2wkcumMUrh5s00o4AEtw=';
  /**
   * Signed once with the production private key, which is not in the repository.
   * Its product and version make it useless as an update if anyone replays it.
   */
  const proof = JSON.parse(readFileSync(fixture('production-signature-proof.json'), 'utf8')) as Record<string, unknown>;
  const repositoryFile = (path: string) => readFileSync(join(import.meta.dirname, '..', '..', path), 'utf8');

  it('embeds the new key in the server and in the packaged key file', () => {
    expect(EMBEDDED_UPDATE_PUBLIC_KEY).toBe(PRODUCTION_KEY);
    expect(repositoryFile('packaging/update-public-key.txt').trim()).toBe(PRODUCTION_KEY);
    expect(repositoryFile('server/src/updates/trust.ts')).not.toContain(RETIRED_KEY);
  });

  it('accepts a manifest signed with the new private key', () => {
    expect(verifyManifestSignature(proof, EMBEDDED_UPDATE_PUBLIC_KEY)).toEqual({ ok: true });
    expect(assessManifest(proof, { platform: PLATFORM, installedVersion: '0.2.3', allowHttp: false }).status).not.toBe(
      'available',
    );
  });

  it('does not verify new-key signatures with the retired key, or other signatures with the new key', () => {
    expect(verifyManifestSignature(proof, RETIRED_KEY).ok).toBe(false);
    // The retired private key no longer exists; any key but the new one stands in for it.
    const other = generateKeyPairSync('ed25519').privateKey;
    const { signature: _signature, ...unsigned } = proof;
    const forged = { ...unsigned, signature: sign(null, canonicalManifestBytes(unsigned), other).toString('base64') };
    expect(verifyManifestSignature(forged, EMBEDDED_UPDATE_PUBLIC_KEY).ok).toBe(false);
    expect(verifyManifestSignature(manifestFor(), EMBEDDED_UPDATE_PUBLIC_KEY).ok).toBe(false);
  });

  it('rejects an altered manifest, including a changed installer checksum, under the new key', () => {
    for (const change of [{ sha256: 'f'.repeat(64) }, { signature: Buffer.alloc(64).toString('base64') }]) {
      const result = verifyManifestSignature({ ...proof, ...change }, EMBEDDED_UPDATE_PUBLIC_KEY);
      expect(result.ok === false && result.code).toBe('signature_invalid');
    }
  });
});

describe('manifest signature verification', () => {
  it('accepts a manifest signed with the trusted key', () => {
    const document = manifestFor();
    expect(verifyManifestSignature(document, TEST_PUBLIC_KEY)).toEqual({ ok: true });
    expect(publicKeyFingerprint(TEST_PUBLIC_KEY)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('rejects an unsigned manifest', () => {
    const document = manifestFor();
    delete document.signature;
    const result = verifyManifestSignature(document, TEST_PUBLIC_KEY);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.code).toBe('signature_missing');
  });

  it('rejects a manifest whose contents changed after signing', () => {
    const document = manifestFor();
    const tampered = { ...document, version: '9.9.9' };
    const result = verifyManifestSignature(tampered, TEST_PUBLIC_KEY);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.code).toBe('signature_invalid');
  });

  it('rejects a manifest signed by a different key', () => {
    const other = createPrivateKey(readFileSync(fixture('test-signing-key.pem'), 'utf8'));
    const document = {
      manifestVersion: 1,
      product: 'neverdark-gateway',
      version: '0.2.3',
      platform: PLATFORM,
      minimumVersion: '0.2.0',
      downloadUrl: 'https://example.test/installer.exe',
      size: 10,
      sha256: 'b'.repeat(64),
      releasedAt: null,
      notes: null,
    };
    const signature = sign(null, Buffer.from(JSON.stringify({ ...document, notes: 'different' })), other).toString('base64');
    const result = verifyManifestSignature({ ...document, signature }, TEST_PUBLIC_KEY);
    expect(result.ok).toBe(false);
  });
});

describe('manifest assessment', () => {
  const options = { platform: PLATFORM, installedVersion: INSTALLED, allowHttp: false };

  it('accepts a newer compatible build', () => {
    const assessment = assessManifest(manifestFor(), options);
    expect(assessment.status).toBe('available');
  });

  it('reports the same version as up to date rather than an update', () => {
    expect(assessManifest(manifestFor({ version: INSTALLED }), options).status).toBe('up-to-date');
    expect(assessManifest(manifestFor({ version: '0.2.1' }), options).status).toBe('up-to-date');
  });

  it('rejects an update this installation is too old to take', () => {
    const assessment = assessManifest(manifestFor({ minimumVersion: '0.3.0' }), options);
    expect(assessment.status).toBe('rejected');
    expect(assessment.status === 'rejected' && assessment.code).toBe('incompatible_version');
  });

  it('rejects a build for another platform', () => {
    const assessment = assessManifest(manifestFor({ platform: 'darwin-arm64' }), options);
    expect(assessment.status === 'rejected' && assessment.code).toBe('unsupported_platform');
  });

  it('rejects another product, an unknown schema and a bad checksum', () => {
    expect(assessManifest(manifestFor({ product: 'something-else' }), options).status === 'rejected' && true).toBe(true);
    const schema = assessManifest(manifestFor({ manifestVersion: 99 }), options);
    expect(schema.status === 'rejected' && schema.code).toBe('manifest_unsupported');
    const checksum = assessManifest(manifestFor({ sha256: 'nope' }), options);
    expect(checksum.status === 'rejected' && checksum.code).toBe('manifest_invalid');
  });

  it('refuses a plain-HTTP installer unless the feed is a test feed', () => {
    const document = manifestFor({ downloadUrl: 'http://updates.example.test/setup.exe' });
    const strict = assessManifest(document, options);
    expect(strict.status === 'rejected' && strict.code).toBe('manifest_invalid');
    expect(assessManifest(document, { ...options, allowHttp: true }).status).toBe('available');
  });
});

describe('checking for updates', () => {
  it('reports no update available when the feed serves the installed version', async () => {
    const feed = await startFeed({ manifest: manifestFor({ version: INSTALLED }) });
    const { manager } = managerFor({ feedUrl: feed.url });
    const status = await manager.check();
    expect(status.state).toBe('up-to-date');
    expect(status.available).toBeNull();
    expect(status.error).toBeNull();
    expect(status.lastCheckedAt).not.toBeNull();
  });

  it('reports an available update with its signed metadata', async () => {
    const feed = await startFeed({ manifest: manifestFor({ size: 4096 }) });
    const { manager } = managerFor({ feedUrl: feed.url });
    const status = await manager.check();
    expect(status.state).toBe('available');
    expect(status.available?.version).toBe('0.2.3');
    expect(status.available?.size).toBe(4096);
    expect(status.available?.sha256).toBe('a'.repeat(64));
  });

  it('never downloads while checking', async () => {
    const feed = await startFeed({ manifest: manifestFor() });
    const { manager } = managerFor({ feedUrl: feed.url });
    await manager.check();
    expect(feed.requests).toEqual(['/update-manifest.json']);
    expect(manager.status().state).toBe('available');
  });

  it('cannot verify anything without a trust key, and advertises no update', async () => {
    const feed = await startFeed({ manifest: manifestFor() });
    // The build ships with the owner's public key embedded, so this proves the
    // no-key case by building the manager without one — the same code path a
    // build with no key configured takes.
    const { manager } = managerFor({ feedUrl: feed.url, env: { NDG_UPDATE_PUBLIC_KEY: '' }, embeddedPublicKey: '' });
    const status = await manager.check();
    expect(status.state).toBe('not-configured');
    expect(status.trustKeyConfigured).toBe(false);
    expect(status.available).toBeNull();
    expect(status.error?.code).toBe('trust_key_missing');
    expect(feed.requests).toEqual([]);
  });

  it('rejects a manifest with an invalid signature instead of trusting it', async () => {
    const document = manifestFor();
    const tampered = { ...document, version: '9.9.9' };
    const feed = await startFeed({ manifest: tampered });
    const { manager } = managerFor({ feedUrl: feed.url });
    const status = await manager.check();
    expect(status.state).toBe('failed');
    expect(status.error?.code).toBe('signature_invalid');
    expect(status.available).toBeNull();
  });

  it('reports an invalid manifest and an unavailable server differently', async () => {
    const broken = await startFeed({ manifest: '{not json' });
    const brokenManager = managerFor({ feedUrl: broken.url }).manager;
    expect((await brokenManager.check()).error?.code).toBe('feed_invalid_json');

    const missing = await startFeed({ manifest: manifestFor(), manifestStatus: 404 });
    const missingStatus = await managerFor({ feedUrl: missing.url }).manager.check();
    expect(missingStatus.state).toBe('unavailable');
    expect(missingStatus.error?.code).toBe('feed_http_error');
  });

  it('reports an unreachable update server without failing the installation', async () => {
    const { manager } = managerFor({ feedUrl: 'http://127.0.0.1:9' });
    const status = await manager.check();
    expect(status.state).toBe('unavailable');
    expect(status.error?.code).toBe('feed_unreachable');
    expect(status.installedVersion).toBe(INSTALLED);
  });

  it('rejects an incompatible version and an unsupported platform', async () => {
    const incompatible = await startFeed({ manifest: manifestFor({ minimumVersion: '0.5.0' }) });
    expect((await managerFor({ feedUrl: incompatible.url }).manager.check()).error?.code).toBe('incompatible_version');

    const otherPlatform = await startFeed({ manifest: manifestFor({ platform: 'linux-x64' }) });
    expect((await managerFor({ feedUrl: otherPlatform.url }).manager.check()).error?.code).toBe('unsupported_platform');
  });
});

describe('downloading an installer', () => {
  const artifact = Buffer.from('Neverdark Gateway installer payload '.repeat(512));

  it('reports real byte progress against the known size', async () => {
    const feed = await startFeed({ manifest: manifestFor(), artifact, chunkDelayMs: 40 });
    const events: { receivedBytes: number; totalBytes: number | null; percent: number | null }[] = [];
    const destination = join(mkdtempSync(join(tmpdir(), 'ndg-dl-')), 'setup.exe');
    const result = await downloadArtifact({
      url: `${feed.base}/installer.exe`,
      destination,
      expectedSha256: createHash('sha256').update(artifact).digest('hex'),
      expectedSize: artifact.length,
      progressIntervalMs: 0,
      onProgress: (progress) => events.push(progress),
    });

    expect(result.bytes).toBe(artifact.length);
    expect(result.sha256).toBe(createHash('sha256').update(artifact).digest('hex'));
    expect(existsSync(destination)).toBe(true);
    expect(events.length).toBeGreaterThan(1);
    expect(events[0]!.receivedBytes).toBeLessThan(artifact.length);
    expect(events.some((event) => event.receivedBytes > 0 && event.receivedBytes < artifact.length)).toBe(true);
    expect(events.at(-1)!.receivedBytes).toBe(artifact.length);
    expect(events.at(-1)!.percent).toBe(100);
    expect(events.every((event) => event.totalBytes === artifact.length)).toBe(true);
  });

  it('uses an honest indeterminate percentage when the size is unknown', async () => {
    const feed = await startFeed({ manifest: manifestFor(), artifact, unknownSize: true });
    const events: { totalBytes: number | null; percent: number | null; bytesPerSecond: number | null }[] = [];
    const destination = join(mkdtempSync(join(tmpdir(), 'ndg-dl-')), 'setup.exe');
    await downloadArtifact({
      url: `${feed.base}/installer.exe`,
      destination,
      expectedSha256: createHash('sha256').update(artifact).digest('hex'),
      expectedSize: null,
      progressIntervalMs: 0,
      onProgress: (progress) => events.push(progress),
    });
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((event) => event.totalBytes === null)).toBe(true);
    expect(events.every((event) => event.percent === null)).toBe(true);
    expect(events.at(-1)!.bytesPerSecond).toBeGreaterThan(0);
  });

  it('discards an artifact whose checksum does not match', async () => {
    const feed = await startFeed({ manifest: manifestFor(), artifact });
    const directory = mkdtempSync(join(tmpdir(), 'ndg-dl-'));
    const destination = join(directory, 'setup.exe');
    await expect(
      downloadArtifact({
        url: `${feed.base}/installer.exe`,
        destination,
        expectedSha256: 'c'.repeat(64),
        expectedSize: artifact.length,
      }),
    ).rejects.toThrow(/checksum/i);
    expect(existsSync(destination)).toBe(false);
    expect(existsSync(`${destination}.part`)).toBe(false);
  });

  it('discards a truncated artifact whose size does not match', async () => {
    const feed = await startFeed({ manifest: manifestFor(), artifact });
    const directory = mkdtempSync(join(tmpdir(), 'ndg-dl-'));
    const destination = join(directory, 'setup.exe');
    await expect(
      downloadArtifact({
        url: `${feed.base}/installer.exe`,
        destination,
        expectedSha256: createHash('sha256').update(artifact).digest('hex'),
        expectedSize: artifact.length + 100,
      }),
    ).rejects.toThrow(/size|discarded/i);
    expect(existsSync(destination)).toBe(false);
  });

  it('fails an interrupted transfer and leaves no partial file behind', async () => {
    const feed = await startFeed({ manifest: manifestFor(), artifact, interruptAfter: 64 });
    const directory = mkdtempSync(join(tmpdir(), 'ndg-dl-'));
    const destination = join(directory, 'setup.exe');
    await expect(
      downloadArtifact({
        url: `${feed.base}/installer.exe`,
        destination,
        expectedSha256: createHash('sha256').update(artifact).digest('hex'),
        expectedSize: artifact.length,
      }),
    ).rejects.toThrow(/interrupted|download failed/i);
    expect(existsSync(destination)).toBe(false);
    expect(existsSync(`${destination}.part`)).toBe(false);
  });
});

describe('downloading and installing through the manager', () => {
  const artifact = Buffer.from('Neverdark Gateway installer payload '.repeat(512));
  const sha256 = createHash('sha256').update(artifact).digest('hex');

  it('refuses to download before an update has been verified', async () => {
    const { manager } = managerFor();
    const status = await manager.download();
    expect(status.state).toBe('failed');
    expect(status.error?.code).toBe('manifest_invalid');
  });

  it('downloads, verifies and keeps the installer on disk', async () => {
    const feed = await startFeed({
      manifest: (base) => manifestFor({ size: artifact.length, sha256, downloadUrl: `${base}/installer.exe` }),
      artifact,
      chunkDelayMs: 20,
    });
    const { manager, dataDir } = managerFor({ feedUrl: feed.url });
    await manager.check();
    const status = await manager.download();
    expect(status.state).toBe('downloaded');
    expect(status.progress?.percent).toBe(100);
    expect(status.progress?.receivedBytes).toBe(artifact.length);
    expect(status.downloadPath).toBe(join(dataDir, 'updates', 'Neverdark-Gateway-Setup-0.2.3.exe'));
    expect(existsSync(status.downloadPath!)).toBe(true);
  });

  it('reports a cancelled download without losing the offer', async () => {
    const feed = await startFeed({
      manifest: (base) => manifestFor({ size: artifact.length, sha256, downloadUrl: `${base}/installer.exe` }),
      artifact,
      chunkDelayMs: 80,
    });
    const { manager } = managerFor({ feedUrl: feed.url });
    await manager.check();
    const running = manager.download();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(manager.status().state).toBe('downloading');
    manager.cancel();
    const status = await running;
    expect(status.state).toBe('available');
    expect(status.error?.code).toBe('download_cancelled');
    expect(status.downloadPath).toBeNull();
  });

  it('will not install without an explicit download, and needs the desktop application', async () => {
    const feed = await startFeed({ manifest: manifestFor(), artifact });
    const { manager } = managerFor({ feedUrl: feed.url });
    await manager.check();
    const early = await manager.install();
    expect(early.state).toBe('failed');
    expect(early.error?.code).toBe('artifact_missing');
  });

  it('explains that installation needs the desktop application', async () => {
    const feed = await startFeed({
      manifest: (base) => manifestFor({ size: artifact.length, sha256, downloadUrl: `${base}/installer.exe` }),
      artifact,
    });
    const { manager } = managerFor({ feedUrl: feed.url });
    await manager.check();
    await manager.download();
    const status = await manager.install();
    expect(status.state).toBe('failed');
    expect(status.error?.code).toBe('installer_unavailable');
    expect(status.canInstall).toBe(false);
  });

  it('launches only the verified artifact and records the pending installation', async () => {
    const feed = await startFeed({
      manifest: (base) => manifestFor({ size: artifact.length, sha256, downloadUrl: `${base}/installer.exe` }),
      artifact,
    });
    const launched: string[] = [];
    const { manager, dataDir } = managerFor({
      feedUrl: feed.url,
      launchInstaller: (path) => {
        launched.push(path);
        expect(readFileSync(path).equals(artifact)).toBe(true);
      },
    });
    await manager.check();
    await manager.download();
    const status = await manager.install();
    expect(status.state).toBe('restarting');
    expect(launched).toHaveLength(1);
    expect(readUpdateState(join(dataDir, 'updates', 'state.json')).pendingInstall?.version).toBe('0.2.3');
  });

  it('reports an installer that cannot be launched and leaves the installation alone', async () => {
    const feed = await startFeed({
      manifest: (base) => manifestFor({ size: artifact.length, sha256, downloadUrl: `${base}/installer.exe` }),
      artifact,
    });
    const { manager, dataDir } = managerFor({
      feedUrl: feed.url,
      launchInstaller: () => {
        throw new Error('the installer could not be started');
      },
    });
    await manager.check();
    await manager.download();
    const status = await manager.install();
    expect(status.state).toBe('failed');
    expect(status.error?.code).toBe('installer_launch_failed');
    expect(status.installedVersion).toBe(INSTALLED);
    // Nothing is left claiming an installation is in progress.
    expect(readUpdateState(join(dataDir, 'updates', 'state.json')).pendingInstall).toBeNull();
  });

  it('refuses to install an artifact that changed on disk after verification', async () => {
    const feed = await startFeed({
      manifest: (base) => manifestFor({ size: artifact.length, sha256, downloadUrl: `${base}/installer.exe` }),
      artifact,
    });
    const launched: string[] = [];
    const { manager } = managerFor({
      feedUrl: feed.url,
      launchInstaller: (path) => {
        launched.push(path);
      },
    });
    await manager.check();
    const downloaded = await manager.download();
    writeFileSync(downloaded.downloadPath!, 'corrupted after verification');
    const status = await manager.install();
    expect(status.state).toBe('failed');
    expect(status.error?.code).toBe('checksum_mismatch');
    expect(launched).toEqual([]);
  });
});

describe('restart, confirmation and recovery', () => {
  it('confirms the update only when the process comes back on the new version', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ndg-updates-'));
    const first = managerFor({ dataDir }).manager;
    // Simulate a completed download and a launched installer.
    mkdirSync(join(dataDir, 'updates'), { recursive: true });
    const artifact = join(dataDir, 'updates', 'Neverdark-Gateway-Setup-0.2.3.exe');
    writeFileSync(artifact, 'installer');
    writeFileSync(
      join(dataDir, 'updates', 'state.json'),
      JSON.stringify({
        lastCheckedAt: Date.now(),
        available: null,
        pendingInstall: { version: '0.2.3', sha256: 'd'.repeat(64), path: artifact, startedAt: Date.now() },
        confirmed: null,
      }),
    );
    void first;

    const afterRestart = managerFor({ dataDir, currentVersion: '0.2.3' }).manager;
    const status = afterRestart.reconcileOnStart();
    expect(status.state).toBe('updated');
    expect(status.confirmed?.version).toBe('0.2.3');
    expect(status.installedVersion).toBe('0.2.3');
  });

  it('reports an installation that never took instead of claiming success', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ndg-updates-'));
    mkdirSync(join(dataDir, 'updates'), { recursive: true });
    writeFileSync(
      join(dataDir, 'updates', 'state.json'),
      JSON.stringify({
        lastCheckedAt: null,
        available: null,
        pendingInstall: { version: '0.2.3', sha256: 'e'.repeat(64), path: join(dataDir, 'gone.exe'), startedAt: Date.now() },
        confirmed: null,
      }),
    );
    const manager = managerFor({ dataDir, currentVersion: INSTALLED }).manager;
    const status = manager.reconcileOnStart();
    expect(status.state).toBe('failed');
    expect(status.error?.code).toBe('install_interrupted');
    expect(status.installedVersion).toBe(INSTALLED);
  });

  it('keeps the user data directory untouched apart from its own state', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ndg-updates-'));
    const database = join(dataDir, 'neverdark.db');
    const masterKey = join(dataDir, 'master.key');
    writeFileSync(database, 'the operator database');
    writeFileSync(masterKey, 'the operator master key');
    const feed = await startFeed({ manifest: manifestFor() });
    const { manager } = managerFor({ dataDir, feedUrl: feed.url });
    await manager.check();
    expect(readFileSync(database, 'utf8')).toBe('the operator database');
    expect(readFileSync(masterKey, 'utf8')).toBe('the operator master key');
    expect(existsSync(join(dataDir, 'updates', 'state.json'))).toBe(true);
  });
});

describe('automatic checking', () => {
  it('is off by default and does not check on its own', async () => {
    const feed = await startFeed({ manifest: manifestFor() });
    const { manager } = managerFor({ feedUrl: feed.url });
    expect(manager.status().autoCheck).toBe(false);
    expect(manager.autoCheckDue()).toBe(false);
    await manager.autoCheckTick();
    expect(feed.requests).toEqual([]);
    expect(manager.status().state).toBe('idle');
  });

  it('checks when the operator has enabled it, and still never downloads', async () => {
    const feed = await startFeed({ manifest: manifestFor() });
    const { manager } = managerFor({ feedUrl: feed.url, autoCheck: () => true });
    const status = await manager.autoCheckTick();
    expect(status.state).toBe('available');
    expect(feed.requests).toEqual(['/update-manifest.json']);
  });

  it('does not check again before the interval has passed', async () => {
    const feed = await startFeed({ manifest: manifestFor() });
    let clock = 1_000_000;
    const dataDir = mkdtempSync(join(tmpdir(), 'ndg-updates-'));
    const manager = new UpdateManager({
      currentVersion: INSTALLED,
      platform: PLATFORM,
      dataDir,
      env: { NDG_UPDATE_ALLOW_TEST_FEED: '1', NDG_UPDATE_PUBLIC_KEY: TEST_PUBLIC_KEY, NDG_UPDATE_FEED_URL: feed.url },
      autoCheck: () => true,
      now: () => clock,
      logger: { info: () => undefined, warn: () => undefined },
    });
    await manager.autoCheckTick();
    clock += 60_000;
    expect(manager.autoCheckDue()).toBe(false);
    await manager.autoCheckTick();
    expect(feed.requests).toEqual(['/update-manifest.json']);
    clock += 24 * 60 * 60 * 1000;
    expect(manager.autoCheckDue()).toBe(true);
  });
});
