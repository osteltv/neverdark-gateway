import { db, id, nowMs } from '../db.ts';
import { listClientDefinitions } from './registry.ts';

/**
 * Registrations for clients the operator named themselves.
 *
 * The presets in `registry.ts` are convenience templates, not a compatibility
 * whitelist: any application that can send an authenticated request is a client,
 * so a registration here is all it takes. A registration carries no credentials
 * of its own — the key bound to it (`api_keys.client`) does, and that binding is
 * the only thing the gateway uses to attribute traffic.
 */
export interface CustomClient {
  id: string;
  name: string;
  createdAt: number;
}

interface ClientRow {
  id: string;
  name: string;
  created_at: number;
}

const NAME_MIN = 2;
const NAME_MAX = 60;
const ID_MAX = 48;

/**
 * Letters, digits, spaces and a few separators. No path separators, quotes,
 * angle brackets or control characters, so a name can never be read as anything
 * other than a label.
 */
const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ._&+()'-]*$/u;

/** A URL-safe id derived from the name, so the client can be addressed by it. */
export function slugifyClientName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, ID_MAX)
    .replace(/-+$/g, '');
}

function presetIds(): string[] {
  return listClientDefinitions('http://localhost').map((client) => client.id);
}

export function isPresetClient(clientId: string): boolean {
  return presetIds().includes(clientId);
}

/**
 * Validate a name the operator typed. Returns the cleaned name and the id it
 * will be stored under, or the first reason it cannot be used.
 */
export function validateClientName(raw: unknown): { name: string; clientId: string; error: string | null } {
  const name = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length < NAME_MIN) {
    return { name, clientId: '', error: `Give the client a name of at least ${NAME_MIN} characters.` };
  }
  if (name.length > NAME_MAX) {
    return { name, clientId: '', error: `Keep the client name under ${NAME_MAX} characters.` };
  }
  if (!NAME_PATTERN.test(name)) {
    return { name, clientId: '', error: "Use letters, digits, spaces and . _ & + ( ) ' - only." };
  }
  // A name with no Latin letters or digits still gets an id; it is just not
  // derived from the name.
  const clientId = slugifyClientName(name) || id('client');
  if (isPresetClient(clientId)) {
    return {
      name,
      clientId,
      error: `"${name}" is a preset client. Pick another name, or provision the preset from its own card.`,
    };
  }
  return { name, clientId, error: null };
}

function toCustom(row: ClientRow): CustomClient {
  return { id: row.id, name: row.name, createdAt: row.created_at };
}

export function listCustomClients(): CustomClient[] {
  const rows = db.prepare('SELECT * FROM clients ORDER BY created_at ASC').all() as ClientRow[];
  return rows.map(toCustom);
}

export function findCustomClient(clientId: string): CustomClient | undefined {
  const row = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId) as ClientRow | undefined;
  return row ? toCustom(row) : undefined;
}

export function findCustomClientByName(name: string): CustomClient | undefined {
  const row = db.prepare('SELECT * FROM clients WHERE name = ? COLLATE NOCASE').get(name) as ClientRow | undefined;
  return row ? toCustom(row) : undefined;
}

export function createCustomClient(clientId: string, name: string): CustomClient {
  db.prepare('INSERT INTO clients (id, name, created_at) VALUES (?, ?, ?)').run(clientId, name, nowMs());
  return { id: clientId, name, createdAt: nowMs() };
}

/**
 * Register a client and issue its first key in one transaction.
 *
 * A registration with no key is a client the operator cannot use and, if the
 * key request failed, one they may not even notice: the two writes either both
 * land or neither does.
 */
export function createCustomClientWithKey(
  clientId: string,
  name: string,
  key: { hash: string; prefix: string; budgetUsd: number },
): CustomClient {
  const createdAt = nowMs();
  const write = db.transaction(() => {
    db.prepare('INSERT INTO clients (id, name, created_at) VALUES (?, ?, ?)').run(clientId, name, createdAt);
    db.prepare(
      'INSERT INTO api_keys (id, name, key_hash, key_prefix, budget_usd, spend_usd, enabled, created_at, request_count, client) VALUES (?, ?, ?, ?, ?, 0, 1, ?, 0, ?)',
    ).run(id('key'), `${name} key`, key.hash, key.prefix, key.budgetUsd, createdAt, clientId);
  });
  write();
  return { id: clientId, name, createdAt };
}

export function deleteCustomClient(clientId: string): boolean {
  const result = db.prepare('DELETE FROM clients WHERE id = ?').run(clientId);
  return result.changes > 0;
}

/** Every client id the gateway knows: the presets plus the operator's own. */
export function isKnownClient(clientId: string): boolean {
  return isPresetClient(clientId) || Boolean(findCustomClient(clientId));
}

export function clientIds(): string[] {
  return [...presetIds(), ...listCustomClients().map((client) => client.id)];
}

/** The name to show for a client id, falling back to the id itself. */
export function clientDisplayName(clientId: string | null): string | null {
  if (!clientId) return null;
  const existing = findCustomClient(clientId);
  if (existing) return existing.name;
  const preset = listClientDefinitions('http://localhost').find((client) => client.id === clientId);
  if (preset) return preset.name;
  return clientId;
}

/** A lookup table for rendering request rows without a query per row. */
export function clientNameIndex(): Map<string, string> {
  const index = new Map<string, string>();
  for (const preset of listClientDefinitions('http://localhost')) index.set(preset.id, preset.name);
  for (const client of listCustomClients()) index.set(client.id, client.name);
  return index;
}

/**
 * Make keys written before client registrations existed visible.
 *
 * A key whose `client` names a preset is normalised to that preset's id, so it
 * lands on the preset card. Any other value becomes a registration of its own,
 * keeping the exact value it was stored with. Nothing is re-keyed, renamed or
 * deleted, so every existing key keeps working.
 */
export function reconcileClientRegistrations(): void {
  const presets = presetIds();
  const rows = db.prepare("SELECT DISTINCT client FROM api_keys WHERE client IS NOT NULL AND TRIM(client) <> ''").all() as {
    client: string;
  }[];
  for (const row of rows) {
    const raw = row.client.trim();
    if (presets.includes(raw)) continue;
    const lowered = raw.toLowerCase();
    if (presets.includes(lowered)) {
      db.prepare('UPDATE api_keys SET client = ? WHERE client = ?').run(lowered, row.client);
      continue;
    }
    if (findCustomClient(raw) || findCustomClientByName(raw)) continue;
    db.prepare('INSERT OR IGNORE INTO clients (id, name, created_at) VALUES (?, ?, ?)').run(raw, raw, nowMs());
  }
}
