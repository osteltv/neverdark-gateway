/**
 * What the update system reports to the interface.
 *
 * These mirror `server/src/updates/manager.ts` exactly: the interface never
 * derives a stage, a percentage or a version the gateway did not report, because
 * an update screen that invents progress is worse than no update screen.
 */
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

export interface UpdateProgress {
  receivedBytes: number;
  /** Bytes expected, or null when no total is known. */
  totalBytes: number | null;
  /** 0–100 from real bytes, or null when no total is known. */
  percent: number | null;
  /** Bytes per second measured from the transfer, or null before it starts. */
  bytesPerSecond: number | null;
  elapsedMs: number;
}

export interface UpdateStatus {
  installedVersion: string;
  platform: string;
  feedUrl: string;
  /** True for the local test feed, which is never the production feed. */
  testFeed: boolean;
  trustKeyConfigured: boolean;
  trustKeyFingerprint: string | null;
  /** True only inside the desktop application, where an installer can be run. */
  canInstall: boolean;
  autoCheck: boolean;
  state: UpdateState;
  available: {
    version: string;
    notes: string | null;
    size: number | null;
    sha256: string;
    releasedAt: string | null;
    downloadUrl: string;
    minimumVersion: string;
  } | null;
  progress: UpdateProgress | null;
  error: { code: string; message: string } | null;
  lastCheckedAt: number | null;
  confirmed: { version: string; at: number } | null;
  downloadPath: string | null;
}

/** An incomplete offer must never produce an actionable notification. */
export function displayStatus(status: UpdateStatus): UpdateStatus {
  const offer = status.available;
  if (!offer && !['available', 'downloaded'].includes(status.state)) return status;
  if (offer && typeof offer.version === 'string' && offer.version.trim() &&
      typeof offer.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(offer.sha256)) return status;
  return { ...status, state: 'failed', error: null, available: null, canInstall: false };
}
