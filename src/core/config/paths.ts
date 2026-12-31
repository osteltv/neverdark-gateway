import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Persistent user data. Never inside the install directory, so upgrades and uninstalls keep it. */
export function homeDir(): string {
  const dir =
    process.env.NEVERDARK_HOME ??
    (process.platform === 'win32' && process.env.APPDATA ? join(process.env.APPDATA, 'NeverdarkGateway') : join(homedir(), '.neverdark'));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
