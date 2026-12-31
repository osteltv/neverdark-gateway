import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { db } from './db.ts';
import { config } from './env.ts';

/**
 * On-demand database backups.
 *
 * A backup is a consistent copy of the SQLite database taken through
 * better-sqlite3's online backup API, written into `<data dir>/backups`. It is a
 * real copy that can be opened by any SQLite client — restoration is a manual,
 * documented step (stop the gateway, replace `neverdark.db`), because replacing a
 * live database from the UI could silently lose writes that happened meanwhile.
 */
export interface BackupEntry {
  name: string;
  bytes: number;
  createdAt: number;
}

const NAME_PATTERN = /^neverdark-[0-9A-Za-z-]+\.db$/;

export function backupDirectory(): string {
  return resolve(config.dataDir, 'backups');
}

export async function createBackup(): Promise<BackupEntry> {
  const directory = backupDirectory();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `neverdark-${stamp}.db`;
  const target = resolve(directory, name);
  await db.backup(target);
  const stats = statSync(target);
  return { name, bytes: stats.size, createdAt: stats.mtimeMs };
}

export function listBackups(): BackupEntry[] {
  const directory = backupDirectory();
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => NAME_PATTERN.test(name))
    .map((name) => {
      const stats = statSync(resolve(directory, name));
      return { name, bytes: stats.size, createdAt: stats.mtimeMs };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** Resolve a backup name to a path, or null when the name is not one of ours. */
export function backupPath(name: string): string | null {
  if (!NAME_PATTERN.test(name)) return null;
  const path = resolve(backupDirectory(), name);
  return existsSync(path) ? path : null;
}

export function deleteBackup(name: string): boolean {
  const path = backupPath(name);
  if (!path) return false;
  unlinkSync(path);
  return true;
}

export function databaseSize(): { bytes: number; walBytes: number } {
  const size = (path: string) => (existsSync(path) ? statSync(path).size : 0);
  return { bytes: size(config.dbPath), walBytes: size(`${config.dbPath}-wal`) };
}
