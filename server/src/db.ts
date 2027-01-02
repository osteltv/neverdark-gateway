import { migrateBudgets } from './budgetMigration.ts';
import Database from 'better-sqlite3';
import { config } from './env.ts';

export const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const initialSchema = `
CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  base_url TEXT NOT NULL,
  api_key_enc TEXT,
  api_key_hint TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  headers_enc TEXT,
  notes TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  context_window INTEGER,
  input_price REAL NOT NULL DEFAULT 0,
  output_price REAL NOT NULL DEFAULT 0,
  -- 0 means no price has been configured for this model, so its usage cannot be
  -- costed. It is not the same thing as a model that genuinely costs nothing.
  priced INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  UNIQUE(provider_id, model_id)
);

CREATE TABLE IF NOT EXISTS routes (
  id TEXT PRIMARY KEY,
  alias TEXT NOT NULL UNIQUE,
  strategy TEXT NOT NULL DEFAULT 'priority',
  targets TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  description TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  budget_usd REAL NOT NULL DEFAULT 0,
  spend_usd REAL NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  request_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS key_rate_windows (
  key_id TEXT PRIMARY KEY REFERENCES api_keys(id) ON DELETE CASCADE,
  minute INTEGER NOT NULL,
  hits INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  key_id TEXT,
  key_name TEXT,
  -- The client the authenticated key is bound to. Attribution comes from the key,
  -- never from anything the caller can set.
  client_id TEXT,
  alias TEXT,
  strategy TEXT,
  provider_id TEXT,
  provider_name TEXT,
  model TEXT,
  endpoint TEXT NOT NULL,
  status TEXT NOT NULL,
  http_status INTEGER,
  error TEXT,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  -- 1 when the model had no configured price, so cost_usd is unknown, not zero.
  unpriced INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  ttft_ms INTEGER,
  stream INTEGER NOT NULL DEFAULT 0,
  attempts TEXT,
  client TEXT
);
CREATE INDEX IF NOT EXISTS idx_requests_ts ON requests(ts DESC);
CREATE INDEX IF NOT EXISTS idx_requests_model ON requests(model);

-- Clients the operator registered themselves. The built-in presets live in code
-- (clients/registry.ts) and are optional templates; this table is what makes an
-- arbitrary application a first-class client with its own key, budget and usage.
CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_servers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  headers_enc TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'unchecked',
  last_error TEXT,
  tools TEXT,
  checked_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_holds (
  key_id TEXT PRIMARY KEY REFERENCES api_keys(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  amount REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

db.transaction(() => {
  // Older installations may have no preference. Keep their implicit opt-out.
  const fresh = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1").get();
  db.exec(initialSchema);
  if (fresh) db.prepare("INSERT INTO settings(key, value) VALUES ('updateAutoCheck', '1')").run();
}).immediate();

/**
 * Additive migrations for databases created by an earlier version. Each one is
 * guarded by a column check so startup stays idempotent.
 */
function addColumnIfMissing(table: string, column: string, definition: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (columns.some((entry) => entry.name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

// Optional free-text label saying which client a key was issued to (for example
// "ci-runner" or "my-editor"), so usage and budgets can be read per client
// instead of guessed from a user-agent string. The gateway attaches no meaning
// to the value.
addColumnIfMissing('api_keys', 'client', 'TEXT');

// Whether a model's prices were actually configured. Rows created before this
// column existed keep the default and are treated as priced, so an operator can
// confirm them; only a model the gateway could not price at discovery is marked.
addColumnIfMissing('models', 'chat_features', "TEXT");
addColumnIfMissing('models', 'discovered_features', "TEXT NOT NULL DEFAULT '[]'");
addColumnIfMissing('models', 'auto_blocked', "INTEGER NOT NULL DEFAULT 0");
addColumnIfMissing('models', 'endpoints', "TEXT NOT NULL DEFAULT '[]'");
addColumnIfMissing('models', 'priced', 'INTEGER NOT NULL DEFAULT 1');

// Marks a request whose model had no configured price, so its cost is unknown
// rather than a fabricated $0.
addColumnIfMissing('requests', 'usage_reported', 'INTEGER');
addColumnIfMissing('requests', 'unpriced', 'INTEGER NOT NULL DEFAULT 0');

// Result of the last explicit connection test, so "is this provider reachable?"
// is answered by evidence that survives a restart instead of by a guess. NULL
// means the provider has never been tested.
addColumnIfMissing('providers', 'last_test_at', 'INTEGER');
addColumnIfMissing('providers', 'last_test_ok', 'INTEGER');
addColumnIfMissing('providers', 'last_test_error', 'TEXT');

// The client each request is attributed to, copied from the authenticated key so
// a client's usage survives rotating or revoking that key. Rows written before
// this column existed keep NULL and are attributed through their key instead.
addColumnIfMissing('requests', 'client_id', 'TEXT');
migrateBudgets(db);

db.exec('CREATE INDEX IF NOT EXISTS idx_requests_client ON requests(client_id)');

export function nowMs(): number {
  return Date.now();
}

export function id(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

export function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
