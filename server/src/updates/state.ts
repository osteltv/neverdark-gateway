/**
 * The small amount of update state that must survive a restart.
 *
 * `pendingInstall` is written before the installer is launched, which is what
 * makes the version confirmation after a restart real rather than a claim: if
 * the process comes back on the target version, the update happened; if it comes
 * back on the old version, the update did not take and the operator is told so.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { UpdateManifest } from './manifest.ts';

export interface PendingInstall {
  version: string;
  sha256: string;
  path: string;
  startedAt: number;
}

export interface PersistedUpdateState {
  lastCheckedAt: number | null;
  /** The manifest the last successful check accepted, so a restart keeps it. */
  available: UpdateManifest | null;
  pendingInstall: PendingInstall | null;
  /** The last update this installation confirmed after restarting. */
  confirmed: { version: string; at: number } | null;
}

const EMPTY: PersistedUpdateState = { lastCheckedAt: null, available: null, pendingInstall: null, confirmed: null };

export function readUpdateState(file: string): PersistedUpdateState {
  try {
    if (!existsSync(file)) return { ...EMPTY };
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<PersistedUpdateState>;
    return {
      lastCheckedAt: typeof parsed.lastCheckedAt === 'number' ? parsed.lastCheckedAt : null,
      available: parsed.available && typeof parsed.available === 'object' ? (parsed.available as UpdateManifest) : null,
      pendingInstall: parsed.pendingInstall && typeof parsed.pendingInstall === 'object' ? (parsed.pendingInstall as PendingInstall) : null,
      confirmed: parsed.confirmed && typeof parsed.confirmed === 'object' ? (parsed.confirmed as { version: string; at: number }) : null,
    };
  } catch {
    // A truncated or hand-edited file must never stop the gateway from starting.
    return { ...EMPTY };
  }
}

export function writeUpdateState(file: string, state: PersistedUpdateState): void {
  const temporary = `${file}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
    renameSync(temporary, file);
  } catch {
    try {
      rmSync(temporary, { force: true });
    } catch {
      /* nothing to clean up */
    }
  }
}
