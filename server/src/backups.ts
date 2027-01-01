import { randomUUID, createHmac } from 'node:crypto';
import { createReadStream, lstatSync, renameSync, chmodSync, writeFileSync, readFileSync, rmSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { db, getSetting, setSetting } from './db.ts';
import { config } from './env.ts';

// Snapshots stay private and are authenticated with this installation's master key.
export interface BackupEntry {
  name: string;
  bytes: number;
  createdAt: number;
}

const NAME_PATTERN = /^neverdark-[0-9A-Za-z-]+\.db$/;

export function backupDirectory(): string {
  return resolve(config.dataDir, 'backups');
}

export async function createBackup(kind: 'manual' | 'scheduled' | 'recovery' = 'manual'): Promise<BackupEntry> {
  const directory = backupDirectory();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = ['neverdark', kind, stamp, randomUUID()].join('-') + '.db';
  const target = resolve(directory, name);
  const partial = target + '.partial';
  try {
    await db.backup(partial);
    chmodSync(partial, 0o600);
    writeFileSync(target + '.mac', await fingerprint(partial, name), { mode: 0o600, flag: 'wx' });
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, { force: true });
    rmSync(target + '.mac', { force: true });
    throw error;
  }
  const stats = statSync(target);
  return { name, bytes: stats.size, createdAt: stats.mtimeMs };
}

export function listBackups(): BackupEntry[] {
  const directory = backupDirectory();
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => backupPath(name) !== null)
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
  return existsSync(path) && lstatSync(path).isFile() ? path : null;
}

export function deleteBackup(name: string): boolean {
  const path = backupPath(name);
  if (!path) return false;
  unlinkSync(path);
  rmSync(path + '.mac', { force: true });
  return true;
}

export function databaseSize(): { bytes: number; walBytes: number } {
  const size = (path: string) => (existsSync(path) ? statSync(path).size : 0);
  return { bytes: size(config.dbPath), walBytes: size(`${config.dbPath}-wal`) };
}

async function fingerprint(path: string, name: string) {
  const mac = createHmac('sha256', config.masterKey).update('ndg-backup-v1:' + name + ':');
  for await (const chunk of createReadStream(path)) mac.update(chunk);
  return mac.digest('hex');
}

let running = false;
export async function scheduleTick(now = Date.now()) {
  const hours = Number(getSetting('backupIntervalHours'));
  if (running || ![6, 24, 168].includes(hours)) return;
  if (now - Number(getSetting('lastScheduledBackup')) < hours * 3600000) return;
  running = true;
  try {
    await createBackup('scheduled');
    setSetting('lastScheduledBackup', String(now));
    setSetting('scheduledBackupError', '');
    const scheduled = listBackups().filter(item => item.name.startsWith('neverdark-scheduled-'));
    for (const item of scheduled.slice(7)) {
      if (item.name !== getSetting('pendingRestore')) deleteBackup(item.name);
    }
  } catch {
    setSetting('scheduledBackupError', 'Backup or cleanup failed. Check disk space and permissions.');
  } finally {
    running = false;
  }
}

export async function validatedBackup(name: string) {
  const path = backupPath(name);
  if (!path || !existsSync(path + '.mac') || !lstatSync(path + '.mac').isFile() ||
      readFileSync(path + '.mac', 'utf8') !== await fingerprint(path, name)) throw new Error('Backup authentication failed');
  return path;
}

// Called only at process startup before accepting requests. Restore into the
// existing schema in one transaction. Never resurrect revoked keys or sessions.
export async function applyPendingRestore() {
  const name = getSetting('pendingRestore');
  if (!name) return;
  setSetting('pendingRestore', '');
  setSetting('restoreStatus', 'Restore interrupted before completion. No change applied.');
  try {
    const path = await validatedBackup(name);
    const recovery = await createBackup('recovery');
    db.prepare('ATTACH DATABASE ? AS snapshot').run(path);
    try {
      db.transaction(() => {
        if (db.pragma('snapshot.integrity_check', { simple: true }) !== 'ok' ||
            (db.pragma('snapshot.foreign_key_check') as unknown[]).length) throw new Error('Invalid snapshot');
        const tables = ['providers', 'models', 'routes', 'clients', 'mcp_servers', 'requests', 'settings'];
        for (const table of [...tables].reverse()) db.exec('DELETE FROM main.' + table);
        for (const table of tables) {
          const columns = (schema: string) => db.prepare('PRAGMA ' + schema + '.table_info(' + table + ')').all()
            .map((row: any) => row.name).join(',');
          if (columns('main') !== columns('snapshot')) throw new Error('Incompatible snapshot');
          db.exec('INSERT INTO main.' + table + ' SELECT * FROM snapshot.' + table);
        }
        db.exec('DELETE FROM sessions');
        setSetting('pendingRestore', '');
        setSetting('restoreStatus', 'Restored ' + name + '. Recovery copy: ' + recovery.name);
      }).immediate();
    } finally {
      db.exec('DETACH DATABASE snapshot');
    }
  } catch {
    setSetting('restoreStatus', 'Restore failed. Check backup authenticity, schema compatibility and disk space.');
  }
}
