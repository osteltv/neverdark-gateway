/**
 * The update trust anchor.
 *
 * Only a public key lives in the application; the private half never enters this
 * repository, the installer or the build output. It is the owner's offline
 * signing key, created with `npm run update:keygen` and stored away from the
 * project (see HANDOVER.md §12).
 *
 * Where the public key comes from, in order:
 *
 *   1. `NDG_UPDATE_PUBLIC_KEY` — the key itself, PEM or base64 of the raw
 *      32-byte key. Used by the update tests and by a developer checking a feed
 *      without rebuilding.
 *   2. `NDG_UPDATE_PUBLIC_KEY_FILE` — a file containing it. The desktop
 *      application passes the path of the copy staged into its payload.
 *   3. `EMBEDDED_UPDATE_PUBLIC_KEY` below — filled in by the owner from the
 *      output of the key generator, so a plain `npm start` build is trusted too.
 *
 * With none of the three present the update check reports `not-configured` and
 * refuses to trust any manifest. It never falls back to an unsigned manifest or
 * to a key shipped for testing.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The production verification key, rotated in 0.2.3 because the private half of
 * the 0.2.2 key was lost. Installations up to 0.2.2 do not trust this key and
 * need one manual install (HANDOVER.md §12.8). Keep it identical to
 * `packaging/update-public-key.txt`; a test fails when they differ.
 */
export const EMBEDDED_UPDATE_PUBLIC_KEY = 'FYgEFrYeXpc3+sWd0UiEL+e1Rwj9g2+MA04Atw3Ye1A=';

export interface TrustKeySource {
  key: string;
  source: 'environment' | 'file' | 'embedded';
}

function readKeyFile(path: string): string | null {
  try {
    if (!existsSync(path)) return null;
    const text = readFileSync(path, 'utf8').trim();
    return text || null;
  } catch {
    return null;
  }
}

/**
 * Resolves the key this process should trust, with where it came from so the
 * diagnostics screen can explain an update that cannot be verified.
 */
export function resolveTrustKey(
  env: NodeJS.ProcessEnv = process.env,
  embeddedKey: string = EMBEDDED_UPDATE_PUBLIC_KEY,
): TrustKeySource | null {
  const inline = (env.NDG_UPDATE_PUBLIC_KEY ?? '').trim();
  if (inline) return { key: inline, source: 'environment' };

  const file = (env.NDG_UPDATE_PUBLIC_KEY_FILE ?? '').trim();
  if (file) {
    const key = readKeyFile(resolve(file));
    if (key) return { key, source: 'file' };
  }

  // A key staged next to a bundled server, so a packaged build needs no
  // environment at all if the file was shipped beside it.
  const staged = readKeyFile(resolve(import.meta.dirname, '../../update-public-key.txt'));
  if (staged) return { key: staged, source: 'file' };

  const embedded = embeddedKey.trim();
  if (embedded) return { key: embedded, source: 'embedded' };

  return null;
}
