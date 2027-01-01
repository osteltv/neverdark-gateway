/**
 * The update manifest: what a feed is allowed to claim, and how it is proven.
 *
 * A manifest is a JSON document describing one release: the version, the
 * platform it is built for, where the installer lives and its SHA-256. None of
 * that is trusted until the detached Ed25519 signature over the document's
 * canonical bytes verifies against the public key built into the application.
 *
 * Canonicalisation is a single documented rule — keys sorted, `signature`
 * removed, compact JSON, UTF-8 — implemented here once and used by both the
 * signer (`scripts/update-sign.mjs`) and this verifier. A signature over a
 * re-serialised document is how "signed" manifests end up unverifiable, so the
 * exact bytes are defined in one place.
 */

import { createHash, createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto';
import { compareVersions, isAtLeastVersion, isValidVersion } from './version.ts';

/** The only product this application will update itself from. */
export const UPDATE_PRODUCT = 'neverdark-gateway';
/** Manifest schema this build understands. */
export const MANIFEST_VERSION = 1;
/** Largest manifest document this build will read. */
export const MAX_MANIFEST_BYTES = 64 * 1024;

export interface UpdateManifest {
  manifestVersion: number;
  product: string;
  version: string;
  /** `${process.platform}-${process.arch}` of the build, e.g. `win32-x64`. */
  platform: string;
  /** Oldest installed version this update may be applied over. */
  minimumVersion: string;
  downloadUrl: string;
  /** Installer size in bytes, or null when the publisher did not state it. */
  size: number | null;
  /** Lowercase hex SHA-256 of the installer. */
  sha256: string;
  releasedAt: string | null;
  notes: string | null;
  /** Base64 Ed25519 signature over the canonical bytes of the fields above. */
  signature: string;
}

export type UpdateErrorCode =
  | 'feed_invalid'
  | 'feed_unreachable'
  | 'feed_http_error'
  | 'feed_too_large'
  | 'feed_invalid_json'
  | 'manifest_invalid'
  | 'manifest_unsupported'
  | 'manifest_wrong_product'
  | 'signature_missing'
  | 'signature_invalid'
  | 'trust_key_missing'
  | 'trust_key_invalid'
  | 'unsupported_platform'
  | 'incompatible_version'
  | 'download_failed'
  | 'download_cancelled'
  | 'size_mismatch'
  | 'checksum_mismatch'
  | 'artifact_missing'
  | 'installer_unavailable'
  | 'installer_launch_failed';

export class UpdateError extends Error {
  code: UpdateErrorCode;

  constructor(code: UpdateErrorCode, message: string) {
    super(message);
    this.name = 'UpdateError';
    this.code = code;
  }
}

/** DER prefix that turns a raw 32-byte Ed25519 public key into SPKI. */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/**
 * Accepts either a PEM public key or the base64 form of the raw 32-byte key
 * (what `scripts/update-keygen.mjs` prints, and what fits on one line in a build
 * variable). Anything else is rejected rather than guessed at.
 */
export function loadPublicKey(text: string): KeyObject {
  const trimmed = (text ?? '').trim();
  if (!trimmed) throw new UpdateError('trust_key_missing', 'No update signing key is configured.');
  try {
    if (trimmed.includes('-----BEGIN')) {
      const key = createPublicKey(trimmed);
      if (key.asymmetricKeyType !== 'ed25519') {
        throw new UpdateError('trust_key_invalid', 'The update signing key is not an Ed25519 key.');
      }
      return key;
    }
    const raw = Buffer.from(trimmed, 'base64');
    if (raw.length !== 32) throw new Error('not 32 bytes');
    return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    throw new UpdateError('trust_key_invalid', 'The update signing key is not a valid Ed25519 public key.');
  }
}

/** A short, stable fingerprint of a public key, safe to show in the UI. */
export function publicKeyFingerprint(text: string): string | null {
  try {
    const key = loadPublicKey(text);
    const der = key.export({ format: 'der', type: 'spki' }) as Buffer;
    const digest = createHash('sha256').update(der).digest('hex');
    return digest.slice(0, 16);
  } catch {
    return null;
  }
}

/** Parses a manifest document's text, rejecting anything that is not a JSON object. */
export function parseManifestDocument(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new UpdateError('feed_invalid_json', 'The update manifest is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UpdateError('manifest_invalid', 'The update manifest is not a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (key === 'signature') continue;
      if (source[key] === undefined) continue;
      result[key] = canonicalValue(source[key]);
    }
    return result;
  }
  return value;
}

/** The exact bytes a manifest signature covers. */
export function canonicalManifestBytes(manifest: Record<string, unknown>): Buffer {
  return Buffer.from(JSON.stringify(canonicalValue(manifest)), 'utf8');
}

/**
 * Verifies the manifest's Ed25519 signature. Returns a result instead of
 * throwing so callers can report the exact reason to the operator.
 */
export function verifyManifestSignature(
  manifest: Record<string, unknown>,
  publicKeyText: string,
): { ok: true } | { ok: false; code: UpdateErrorCode; message: string } {
  const signature = manifest.signature;
  if (typeof signature !== 'string' || !signature.trim()) {
    return { ok: false, code: 'signature_missing', message: 'The update manifest is not signed.' };
  }
  const signatureBytes = Buffer.from(signature, 'base64');
  if (signatureBytes.length !== 64) {
    return { ok: false, code: 'signature_invalid', message: 'The manifest signature is not a 64-byte Ed25519 signature.' };
  }
  let key: KeyObject;
  try {
    key = loadPublicKey(publicKeyText);
  } catch (error) {
    return {
      ok: false,
      code: 'trust_key_invalid',
      message: error instanceof Error ? error.message : 'The update signing key is not usable.',
    };
  }
  try {
    const valid = verifySignature(null, canonicalManifestBytes(manifest), key, signatureBytes);
    if (!valid) {
      return { ok: false, code: 'signature_invalid', message: 'The update manifest signature does not match its contents.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, code: 'signature_invalid', message: 'The manifest signature could not be verified.' };
  }
}

export type ManifestAssessment =
  | { status: 'available'; manifest: UpdateManifest }
  | { status: 'up-to-date'; manifest: UpdateManifest }
  | { status: 'rejected'; code: UpdateErrorCode; message: string };

/**
 * Checks a parsed manifest against this installation: right product, right
 * platform, a version this build can compare, and a version newer than the one
 * installed. Only the result decides what the UI advertises.
 */
export function assessManifest(
  raw: unknown,
  options: { platform: string; installedVersion: string; allowHttp: boolean },
): ManifestAssessment {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { status: 'rejected', code: 'manifest_invalid', message: 'The update manifest is not a JSON object.' };
  }
  const input = raw as Record<string, unknown>;
  const string = (key: string): string | null => (typeof input[key] === 'string' && input[key].trim() ? (input[key] as string).trim() : null);

  if (Number(input.manifestVersion) !== MANIFEST_VERSION) {
    return {
      status: 'rejected',
      code: 'manifest_unsupported',
      message: `The update manifest format (version ${String(input.manifestVersion)}) is not understood by this build.`,
    };
  }
  const product = string('product');
  if (product !== UPDATE_PRODUCT) {
    return { status: 'rejected', code: 'manifest_wrong_product', message: `The manifest is for "${product ?? 'unknown'}", not ${UPDATE_PRODUCT}.` };
  }

  const version = string('version');
  if (!isValidVersion(version)) {
    return { status: 'rejected', code: 'manifest_invalid', message: 'The manifest does not state a valid version.' };
  }
  const platform = string('platform');
  if (!platform) {
    return { status: 'rejected', code: 'manifest_invalid', message: 'The manifest does not state a platform.' };
  }
  if (platform !== options.platform) {
    return {
      status: 'rejected',
      code: 'unsupported_platform',
      message: `This update is built for ${platform}; this installation is ${options.platform}.`,
    };
  }

  const minimumVersion = string('minimumVersion') ?? '0.0.0';
  if (!isValidVersion(minimumVersion)) {
    return { status: 'rejected', code: 'manifest_invalid', message: 'The manifest states an invalid minimum version.' };
  }
  if (!isAtLeastVersion(options.installedVersion, minimumVersion)) {
    return {
      status: 'rejected',
      code: 'incompatible_version',
      message: `This update requires version ${minimumVersion} or newer; this installation is ${options.installedVersion}. Install it by hand.`,
    };
  }

  const downloadUrl = string('downloadUrl');
  if (!downloadUrl) {
    return { status: 'rejected', code: 'manifest_invalid', message: 'The manifest does not state where the installer is.' };
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(downloadUrl);
  } catch {
    return { status: 'rejected', code: 'manifest_invalid', message: 'The manifest download location is not a valid URL.' };
  }
  const allowedProtocols = options.allowHttp ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(parsedUrl.protocol)) {
    return { status: 'rejected', code: 'manifest_invalid', message: 'The installer must be served over HTTPS.' };
  }

  const sha256 = string('sha256')?.toLowerCase() ?? null;
  if (!sha256 || !/^[0-9a-f]{64}$/.test(sha256)) {
    return { status: 'rejected', code: 'manifest_invalid', message: 'The manifest does not carry a valid SHA-256 checksum.' };
  }

  let size: number | null = null;
  if (input.size !== null && input.size !== undefined) {
    const value = Number(input.size);
    if (!Number.isFinite(value) || value <= 0) {
      return { status: 'rejected', code: 'manifest_invalid', message: 'The manifest states an invalid installer size.' };
    }
    size = Math.floor(value);
  }

  const manifest: UpdateManifest = {
    manifestVersion: MANIFEST_VERSION,
    product: UPDATE_PRODUCT,
    version,
    platform,
    minimumVersion,
    downloadUrl: parsedUrl.toString(),
    size,
    sha256,
    releasedAt: string('releasedAt'),
    notes: string('notes'),
    signature: string('signature') ?? '',
  };

  if (compareVersions(version, options.installedVersion) <= 0) return { status: 'up-to-date', manifest };
  return { status: 'available', manifest };
}
