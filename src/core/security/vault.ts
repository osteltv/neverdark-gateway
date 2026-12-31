// Encrypted secret storage. AES-256-GCM with a master key that is protected by
// Windows DPAPI (current user) or, elsewhere, an owner-only key file.
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomic } from '../config/store.ts';

function dpapi(mode: 'Protect' | 'Unprotect', base64: string): string {
  const script =
    'Add-Type -AssemblyName System.Security;' +
    '$in=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());' +
    `[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::${mode}($in,$null,'CurrentUser'))`;
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: base64,
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
}

export class Vault {
  #file: string;
  #key: Buffer;
  protection: 'dpapi' | 'key-file' | 'environment';

  constructor(dir: string) {
    this.#file = join(dir, 'secrets.json');
    const keyFile = join(dir, 'master.key');
    if (process.env.NEVERDARK_MASTER_KEY) {
      this.#key = Buffer.from(process.env.NEVERDARK_MASTER_KEY, 'base64');
      this.protection = 'environment';
    } else {
      const windows = process.platform === 'win32';
      this.protection = windows ? 'dpapi' : 'key-file';
      if (!existsSync(keyFile)) {
        const key = randomBytes(32).toString('base64');
        writeAtomic(keyFile, windows ? dpapi('Protect', key) : key);
      }
      const stored = readFileSync(keyFile, 'utf8').trim();
      this.#key = Buffer.from(windows ? dpapi('Unprotect', stored) : stored, 'base64');
    }
    if (this.#key.length !== 32) throw new Error('master key must be 32 bytes (base64)');
  }

  #read(): Record<string, { iv: string; tag: string; data: string }> {
    return existsSync(this.#file) ? JSON.parse(readFileSync(this.#file, 'utf8')) : {};
  }

  set(name: string, value: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    cipher.setAAD(Buffer.from(name));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const all = this.#read();
    all[name] = { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
    writeAtomic(this.#file, JSON.stringify(all));
  }

  get(name: string): string | undefined {
    const e = this.#read()[name];
    if (!e) return undefined;
    const decipher = createDecipheriv('aes-256-gcm', this.#key, Buffer.from(e.iv, 'base64'));
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(Buffer.from(e.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(e.data, 'base64')), decipher.final()]).toString('utf8');
  }

  delete(name: string) {
    const all = this.#read();
    delete all[name];
    writeAtomic(this.#file, JSON.stringify(all));
  }

  names(): string[] {
    return Object.keys(this.#read());
  }

  /** Resolves a config reference: `env:VAR` or a vault secret name. */
  resolve(ref: string | undefined): string | undefined {
    if (!ref) return undefined;
    return ref.startsWith('env:') ? process.env[ref.slice(4)] : this.get(ref);
  }
}
