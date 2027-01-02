/**
 * The update state machine.
 *
 * One object owns the whole flow so the UI can never show a state that did not
 * happen: `check` fetches the manifest and verifies its signature *before* any
 * of its metadata is believed, `download` streams real bytes and verifies the
 * checksum before the file is kept, and `install` launches only the artifact
 * this object itself downloaded and verified.
 *
 * Nothing downloads or installs without an explicit call, and the network and
 * the installer launch are injected, so every branch is exercised by tests
 * without a release feed or a Windows machine.
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { downloadArtifact, type DownloadProgress } from './download.ts';
import { fetchUpdateManifest, resolveFeedUrl, privateUpdateFetch } from './feed.ts';
import {
  assessManifest,
  loadPublicKey,
  publicKeyFingerprint,
  UpdateError,
  verifyManifestSignature,
  type UpdateManifest,
} from './manifest.ts';
import { readUpdateState, writeUpdateState, type PersistedUpdateState } from './state.ts';
import { EMBEDDED_UPDATE_PUBLIC_KEY, resolveTrustKey } from './trust.ts';
import { compareVersions } from './version.ts';

/** Every state the interface can show. */
export type UpdateState =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'verifying'
  | 'preparing'
  | 'installing'
  | 'restarting'
  | 'updated'
  | 'failed'
  | 'unavailable'
  | 'not-configured';

export interface UpdateStatus {
  installedVersion: string;
  platform: string;
  feedUrl: string;
  testFeed: boolean;
  trustKeyConfigured: boolean;
  trustKeyFingerprint: string | null;
  /** True only where an installer can be launched, i.e. the desktop application. */
  canInstall: boolean;
  autoCheck: boolean;
  state: UpdateState;
  /** What the last accepted manifest said, once a newer version is known. */
  available: {
    version: string;
    notes: string | null;
    size: number | null;
    sha256: string;
    releasedAt: string | null;
    downloadUrl: string;
    minimumVersion: string;
  } | null;
  progress: DownloadProgress | null;
  error: { code: string; message: string } | null;
  lastCheckedAt: number | null;
  /** The last update this installation confirmed after restarting. */
  confirmed: { version: string; at: number } | null;
  downloadPath: string | null;
}

export interface UpdateManagerOptions {
  currentVersion: string;
  platform: string;
  dataDir: string;
  env?: NodeJS.ProcessEnv;
  /**
   * Overrides the trust anchor compiled into the build. Only the tests use it,
   * to prove that a build with no key trusts nothing; the shipped default is
   * `EMBEDDED_UPDATE_PUBLIC_KEY`.
   */
  embeddedPublicKey?: string;
  fetchImpl?: typeof fetch;
  /** Launches the verified installer. Absent outside the desktop application. */
  launchInstaller?: (installerPath: string) => Promise<void> | void;
  now?: () => number;
  /** Read at the moment it matters, so a settings change needs no restart. */
  autoCheck?: () => boolean;
  logger?: { info: (message: string) => void; warn: (message: string) => void };
}

const EMPTY_PROGRESS: DownloadProgress | null = null;

export class UpdateManager {
  private readonly currentVersion: string;
  private readonly platform: string;
  private readonly dataDir: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly embeddedPublicKey: string;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly launchInstaller: ((installerPath: string) => Promise<void> | void) | undefined;
  private readonly now: () => number;
  private readonly autoCheck: () => boolean;
  private readonly logger: { info: (message: string) => void; warn: (message: string) => void };

  private readonly stateFile: string;
  /** The last update this process confirmed when it started. */
  private confirmedNow: { version: string; at: number } | null = null;

  private state: UpdateState = 'idle';
  private manifest: UpdateManifest | null = null;
  private progress: DownloadProgress | null = EMPTY_PROGRESS;
  private error: { code: string; message: string } | null = null;
  private downloadPath: string | null = null;
  private controller: AbortController | null = null;
  private busy = false;
  private persisted: PersistedUpdateState;

  constructor(options: UpdateManagerOptions) {
    this.currentVersion = options.currentVersion;
    this.platform = options.platform;
    this.dataDir = options.dataDir;
    this.env = options.env ?? process.env;
    this.embeddedPublicKey = options.embeddedPublicKey ?? EMBEDDED_UPDATE_PUBLIC_KEY;
    this.fetchImpl = options.fetchImpl;
    this.launchInstaller = options.launchInstaller;
    this.now = options.now ?? (() => Date.now());
    this.autoCheck = options.autoCheck ?? (() => false);
    this.logger = options.logger ?? { info: () => undefined, warn: () => undefined };
    this.stateFile = join(this.dataDir, 'updates', 'state.json');
    this.persisted = readUpdateState(this.stateFile);
  }

  /**
   * Runs once at startup: a pending installation that is now the running
   * version is a confirmed update, and one that is not is a failed one. This is
   * the only place a version confirmation is decided.
   */
  reconcileOnStart(): UpdateStatus {
    const pending = this.persisted.pendingInstall;
    if (pending) {
      if (compareVersions(this.currentVersion, pending.version) >= 0) {
        const confirmed = { version: this.currentVersion, at: this.now() };
        this.persisted = { ...this.persisted, pendingInstall: null, available: null, confirmed };
        this.confirmedNow = confirmed;
        this.state = 'updated';
        this.logger.info(`update confirmed: now running ${this.currentVersion}`);
        void rm(pending.path, { force: true }).catch(() => undefined);
      } else {
        this.persisted = { ...this.persisted, pendingInstall: null };
        this.state = 'failed';
        this.error = {
          code: 'install_interrupted',
          message: `The update to ${pending.version} did not complete; this installation is still on ${this.currentVersion}. Nothing was replaced. Try again.`,
        };
        this.logger.warn(`update to ${pending.version} did not take; still on ${this.currentVersion}`);
      }
      writeUpdateState(this.stateFile, this.persisted);
    } else if (this.persisted.available) {
      // A restart during a download keeps the offer, but never the claim that a
      // verified artifact is on disk.
      this.manifest = this.persisted.available;
      this.state = compareVersions(this.manifest.version, this.currentVersion) > 0 ? 'available' : 'idle';
    }
    return this.status();
  }

  status(): UpdateStatus {
    const trust = this.safeTrustKey();
    const feed = this.safeFeed();
    return {
      installedVersion: this.currentVersion,
      platform: this.platform,
      feedUrl: feed ? new URL(feed.url).origin : '',
      testFeed: feed ? feed.testFeed : false,
      trustKeyConfigured: trust !== null,
      trustKeyFingerprint: trust ? publicKeyFingerprint(trust) : null,
      canInstall: Boolean(this.launchInstaller),
      autoCheck: this.autoCheck(),
      state: this.state,
      available: this.manifest
        ? {
            version: this.manifest.version,
            notes: this.manifest.notes,
            size: this.manifest.size,
            sha256: this.manifest.sha256,
            releasedAt: this.manifest.releasedAt,
            downloadUrl: new URL(this.manifest.downloadUrl).origin,
            minimumVersion: this.manifest.minimumVersion,
          }
        : null,
      progress: this.progress,
      error: this.error,
      lastCheckedAt: this.persisted.lastCheckedAt,
      confirmed: this.confirmedNow ?? this.persisted.confirmed,
      downloadPath: this.downloadPath,
    };
  }

  private safeTrustKey(): string | null {
    try {
      const resolved = resolveTrustKey(this.env, this.embeddedPublicKey);
      if (!resolved) return null;
      loadPublicKey(resolved.key);
      return resolved.key;
    } catch {
      return null;
    }
  }

  private safeFeed(): { url: string; testFeed: boolean } | null {
    try {
      return resolveFeedUrl(this.env);
    } catch {
      return null;
    }
  }

  private fail(code: string, message: string, state: UpdateState = 'failed'): UpdateStatus {
    this.state = state;
    this.error = { code, message };
    this.progress = null;
    this.logger.warn(`update ${state}: ${message}`);
    return this.status();
  }

  /**
   * Checks the feed. Never downloads and never installs: an update becomes an
   * offer, and the operator decides whether to act on it.
   */
  async check(): Promise<UpdateStatus> {
    if (this.busy) return this.status();
    this.busy = true;
    this.state = 'checking';
    this.error = null;
    this.progress = null;
    this.downloadPath = null;

    try {
      const trust = this.safeTrustKey();
      if (!trust) {
        this.persisted = { ...this.persisted, lastCheckedAt: this.now() };
        writeUpdateState(this.stateFile, this.persisted);
        return this.fail(
          'trust_key_missing',
          'This build has no update signing key, so it cannot verify an update. Updates stay disabled until one is configured.',
          'not-configured',
        );
      }

      if (!this.env.NDG_UPDATE_FEED_URL?.trim())
        return this.fail('feed_invalid', 'Private update feed not configured.', 'not-configured');
      let feed: { url: string; testFeed: boolean };
      try {
        feed = resolveFeedUrl(this.env);
      } catch (error) {
        return this.fail(error instanceof UpdateError ? error.code : 'feed_invalid', error instanceof Error ? error.message : 'The update feed is not configured correctly.');
      }

      let document: Record<string, unknown>;
      try {
        document = await fetchUpdateManifest({ url: feed.url, fetchImpl: privateUpdateFetch(this.env, this.fetchImpl) });
      } catch (error) {
        const code = error instanceof UpdateError ? error.code : 'feed_unreachable';
        const message = error instanceof Error ? error.message : 'The update server could not be reached.';
        this.persisted = { ...this.persisted, lastCheckedAt: this.now() };
        writeUpdateState(this.stateFile, this.persisted);
        // An absent or unreachable feed is not a broken installation.
        const unreachable = code === 'feed_unreachable' || code === 'feed_http_error';
        return this.fail(code, message, unreachable ? 'unavailable' : 'failed');
      }

      // The signature is checked before a single field of the manifest is used.
      const signature = verifyManifestSignature(document, trust);
      if (!signature.ok) return this.fail(signature.code, signature.message);

      const assessment = assessManifest(document, {
        platform: this.platform,
        installedVersion: this.currentVersion,
        allowHttp: feed.testFeed,
      });

      this.persisted = { ...this.persisted, lastCheckedAt: this.now() };

      if (assessment.status === 'rejected') {
        writeUpdateState(this.stateFile, this.persisted);
        return this.fail(assessment.code, assessment.message);
      }
      if (assessment.status === 'up-to-date') {
        this.manifest = null;
        this.persisted = { ...this.persisted, available: null };
        writeUpdateState(this.stateFile, this.persisted);
        this.state = 'up-to-date';
        this.error = null;
        return this.status();
      }

      this.manifest = assessment.manifest;
      this.persisted = { ...this.persisted, available: assessment.manifest };
      writeUpdateState(this.stateFile, this.persisted);
      this.state = 'available';
      this.error = null;
      return this.status();
    } finally {
      this.busy = false;
    }
  }

  /** Downloads the offered installer. Only reachable from an explicit action. */
  async download(): Promise<UpdateStatus> {
    if (this.busy) return this.status();
    const manifest = this.manifest;
    if (!manifest) {
      return this.fail('manifest_invalid', 'There is no verified update to download. Check for updates first.');
    }
    if (this.state !== 'available') {
      return this.fail('manifest_invalid', 'There is no update waiting to be downloaded.');
    }

    this.busy = true;
    this.state = 'downloading';
    this.error = null;
    this.progress = { receivedBytes: 0, totalBytes: manifest.size, percent: manifest.size ? 0 : null, bytesPerSecond: null, elapsedMs: 0 };
    this.controller = new AbortController();

    const destination = join(this.dataDir, 'updates', `Neverdark-Gateway-Setup-${manifest.version}.exe`);
    try {
      const result = await downloadArtifact({
        url: manifest.downloadUrl,
        destination,
        expectedSha256: manifest.sha256,
        expectedSize: manifest.size,
        fetchImpl: privateUpdateFetch(this.env, this.fetchImpl),
        signal: this.controller.signal,
        now: this.now,
        onProgress: (progress) => {
          this.progress = progress;
        },
      });

      this.state = 'verifying';
      const verified = await this.verifyFile(result.path, manifest.sha256);
      if (!verified.ok) return this.fail('checksum_mismatch', verified.message);

      this.downloadPath = result.path;
      this.progress = {
        receivedBytes: result.bytes,
        totalBytes: manifest.size ?? result.bytes,
        percent: 100,
        bytesPerSecond: this.progress?.bytesPerSecond ?? null,
        elapsedMs: this.progress?.elapsedMs ?? 0,
      };
      this.state = 'downloaded';
      this.error = null;
      this.logger.info(`update ${manifest.version} downloaded and verified (${result.bytes} bytes)`);
      return this.status();
    } catch (error) {
      const code = error instanceof UpdateError ? error.code : 'download_failed';
      const message = error instanceof Error ? error.message : 'The download failed.';
      if (code === 'download_cancelled') {
        // A cancelled download leaves the offer intact so it can be retried.
        this.state = 'available';
        this.error = { code, message };
        this.progress = null;
        this.downloadPath = null;
        return this.status();
      }
      await rm(destination, { force: true }).catch(() => undefined);
      this.downloadPath = null;
      return this.fail(code, message);
    } finally {
      this.busy = false;
      this.controller = null;
    }
  }

  /** Cancels a running download. The partial file is removed by the downloader. */
  cancel(): UpdateStatus {
    if (this.state !== 'downloading' || !this.controller) return this.status();
    this.controller.abort();
    return this.status();
  }

  /**
   * Hands the verified installer to the desktop application, which closes itself
   * so the files can be replaced and lets the installer show its own progress.
   */
  async install(): Promise<UpdateStatus> {
    if (this.busy) return this.status();
    const manifest = this.manifest;
    if (!manifest || !this.downloadPath) {
      return this.fail('artifact_missing', 'No verified installer is on disk. Download it first.');
    }
    if (this.state !== 'downloaded') {
      return this.fail('artifact_missing', 'The installer is not ready to install.');
    }
    if (!this.launchInstaller) {
      return this.fail(
        'installer_unavailable',
        'Installing from inside the interface needs the Neverdark Gateway desktop application. This gateway was started from a terminal or a browser.',
      );
    }

    this.busy = true;
    this.state = 'preparing';
    this.error = null;
    try {
      // Verified again immediately before launch: what runs is what was signed.
      const verified = await this.verifyFile(this.downloadPath, manifest.sha256);
      if (!verified.ok) return this.fail('checksum_mismatch', verified.message);

      this.persisted = {
        ...this.persisted,
        pendingInstall: { version: manifest.version, sha256: manifest.sha256, path: this.downloadPath, startedAt: this.now() },
      };
      writeUpdateState(this.stateFile, this.persisted);

      this.state = 'installing';
      await this.launchInstaller(this.downloadPath);
      this.state = 'restarting';
      this.logger.info(`installer for ${manifest.version} launched; the application will close`);
      return this.status();
    } catch (error) {
      this.persisted = { ...this.persisted, pendingInstall: null };
      writeUpdateState(this.stateFile, this.persisted);
      const code = error instanceof UpdateError ? error.code : 'installer_launch_failed';
      return this.fail(
        code,
        `The installer could not be started: ${error instanceof Error ? error.message : String(error)}. The current installation is unchanged.`,
      );
    } finally {
      this.busy = false;
    }
  }

  /** True when automatic checking is enabled and a check is due. */
  autoCheckDue(intervalMs = 24 * 60 * 60 * 1000): boolean {
    if (!this.autoCheck()) return false;
    if (this.busy) return false;
    const last = this.persisted.lastCheckedAt;
    return last === null || this.now() - last >= intervalMs;
  }

  /** The automatic path, which is the same check as the manual one. */
  async autoCheckTick(intervalMs?: number): Promise<UpdateStatus> {
    if (!this.autoCheckDue(intervalMs)) return this.status();
    return this.check();
  }

  private async verifyFile(path: string, expectedSha256: string): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      const info = await stat(path);
      if (!info.isFile() || info.size === 0) return { ok: false, message: 'The downloaded installer is missing or empty.' };
    } catch {
      return { ok: false, message: 'The downloaded installer is missing.' };
    }
    const digest = await new Promise<string>((resolve, reject) => {
      const hash = createHash('sha256');
      const stream = createReadStream(path);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.once('error', reject);
      stream.once('end', () => resolve(hash.digest('hex')));
    }).catch(() => '');
    if (digest !== expectedSha256.toLowerCase()) {
      return { ok: false, message: 'The installer on disk no longer matches the checksum in the signed manifest. It will not be installed.' };
    }
    return { ok: true };
  }
}
