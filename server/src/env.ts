import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

const dataDir = resolve(process.env.NDG_DATA_DIR ?? './data');
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true, mode: 0o700 });

/**
 * The master key encrypts provider credentials at rest. It is either supplied by
 * the operator through NDG_MASTER_KEY (base64, 32 bytes) or generated once and
 * stored next to the database with owner-only permissions.
 */
function loadMasterKey(): Buffer {
  const fromEnv = process.env.NDG_MASTER_KEY;
  if (fromEnv && fromEnv.trim()) {
    const key = Buffer.from(fromEnv.trim(), 'base64');
    if (key.length !== 32) throw new Error('NDG_MASTER_KEY must be 32 bytes encoded as base64');
    return key;
  }
  const keyPath = resolve(dataDir, 'master.key');
  if (existsSync(keyPath)) {
    const key = Buffer.from(readFileSync(keyPath, 'utf8').trim(), 'base64');
    if (key.length !== 32) throw new Error(`Corrupt master key at ${keyPath}`);
    return key;
  }
  const key = randomBytes(32);
  writeFileSync(keyPath, key.toString('base64'), { mode: 0o600 });
  return key;
}

export const config = {
  dataDir,
  dbPath: process.env.NDG_DB_PATH ?? resolve(dataDir, 'neverdark.db'),
  masterKey: loadMasterKey(),
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? '0.0.0.0',
  upstreamTimeoutMs: Number(process.env.NDG_UPSTREAM_TIMEOUT_MS ?? 120_000),
  adminOrigin: process.env.NDG_ADMIN_ORIGIN ?? 'http://localhost:3000',
  // Overridable so a packaged build can serve the UI from its own layout.
  webDist: process.env.NDG_WEB_DIST ? resolve(process.env.NDG_WEB_DIST) : resolve(import.meta.dirname, '../../web/dist'),
  version: '0.2.1',
};
