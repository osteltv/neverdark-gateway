import { copyFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_VERSION, type Config, defaultConfig, validateConfig } from './schema.ts';

export type Migration = { from: number; note: string; apply: (config: any) => any };

/** One entry per schema change; `apply` turns version `from` into `from + 1`. */
export const MIGRATIONS: Migration[] = [];

export function migrate(raw: any, migrations = MIGRATIONS, target = CONFIG_VERSION): { config: any; notes: string[] } {
  let config = raw;
  const notes: string[] = [];
  if (!Number.isInteger(config?.version)) throw new Error('config has no "version" field');
  if (config.version > target) {
    throw new Error(`config version ${config.version} is newer than this gateway supports (${target}); upgrade the gateway`);
  }
  while (config.version < target) {
    const step = migrations.find((m) => m.from === config.version);
    if (!step) throw new Error(`no migration from config version ${config.version}`);
    config = { ...step.apply(structuredClone(config)), version: step.from + 1 };
    notes.push(step.note);
  }
  return { config, notes };
}

export function writeAtomic(file: string, content: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  renameSync(tmp, file);
}

/** File-backed config that picks up edits made by other processes (CLI, editor). */
export class ConfigStore {
  file: string;
  #config!: Config;
  #stamp = '';
  lastError: string | undefined;

  constructor(dir: string) {
    this.file = join(dir, 'config.json');
    if (!existsSync(this.file)) this.save(defaultConfig());
    this.#load();
  }

  #load() {
    const raw = JSON.parse(readFileSync(this.file, 'utf8'));
    const { config, notes } = migrate(raw);
    const merged = { ...defaultConfig(), ...config };
    const errors = validateConfig(merged);
    if (errors.length) throw new Error(`Invalid config ${this.file}:\n  ${errors.join('\n  ')}`);
    if (notes.length) {
      copyFileSync(this.file, `${this.file}.v${raw.version}.bak`);
      writeAtomic(this.file, JSON.stringify(merged, null, 2));
    }
    this.#config = merged;
    this.#stamp = this.#fileStamp();
  }

  #fileStamp() {
    const s = statSync(this.file);
    return `${s.mtimeMs}:${s.size}`;
  }

  get(): Config {
    const stamp = this.#fileStamp();
    if (stamp !== this.#stamp) {
      try {
        this.#load();
        this.lastError = undefined;
      } catch (e) {
        // Keep serving the last valid config and surface the problem in status/doctor.
        this.#stamp = stamp;
        this.lastError = (e as Error).message;
      }
    }
    return this.#config;
  }

  save(config: Config) {
    const errors = validateConfig(config);
    if (errors.length) throw Object.assign(new Error(errors.join('; ')), { status: 400 });
    writeAtomic(this.file, JSON.stringify(config, null, 2));
    this.#config = config;
    this.#stamp = this.#fileStamp();
    this.lastError = undefined;
  }

  update(mutate: (c: Config) => void): Config {
    const next = structuredClone(this.get());
    mutate(next);
    this.save(next);
    return next;
  }
}
