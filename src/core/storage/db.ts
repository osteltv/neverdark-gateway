import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = [
  `CREATE TABLE requests(
     id TEXT PRIMARY KEY, ts INTEGER NOT NULL, token TEXT, agent TEXT, protocol TEXT, requested_model TEXT,
     provider TEXT, model TEXT, status TEXT NOT NULL, http_status INTEGER, error TEXT, stream INTEGER,
     input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER,
     cost_usd REAL, cost_source TEXT, latency_ms INTEGER, ttft_ms INTEGER, retries INTEGER, attempts TEXT,
     tool_calls INTEGER, adaptations TEXT);
   CREATE INDEX requests_ts ON requests(ts);
   CREATE TABLE content(request_id TEXT PRIMARY KEY, ts INTEGER, request TEXT, response TEXT);
   CREATE TABLE audit(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, actor TEXT, action TEXT, detail TEXT);
   CREATE TABLE tokens(
     id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, hash TEXT UNIQUE NOT NULL, scopes TEXT NOT NULL,
     rpm INTEGER, models TEXT, privacy TEXT, created INTEGER, last_used INTEGER, revoked INTEGER);
   CREATE TABLE discovered(provider TEXT, model TEXT, meta TEXT, ts INTEGER, PRIMARY KEY(provider, model));`,
];

export type Scope = 'inference' | 'mcp' | 'admin';
export type Token = {
  id: string;
  name: string;
  scopes: Scope[];
  rpm?: number;
  models?: string[];
  privacy?: 'local-only';
  created: number;
  lastUsed?: number;
  revoked?: number;
};

export type RequestLog = {
  id: string;
  ts: number;
  token?: string;
  agent?: string;
  protocol: string;
  requested_model?: string;
  provider?: string;
  model?: string;
  status: 'ok' | 'error' | 'cancelled' | 'blocked';
  http_status?: number;
  error?: string;
  stream?: boolean;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  cost_usd?: number;
  cost_source?: 'estimated' | 'provider-reported' | 'local' | 'unknown';
  latency_ms?: number;
  ttft_ms?: number;
  retries?: number;
  attempts?: string;
  tool_calls?: number;
  adaptations?: string;
};

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export class Db {
  sql: DatabaseSync;

  constructor(dir: string) {
    this.sql = new DatabaseSync(join(dir, 'gateway.db'));
    this.sql.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    let version = (this.sql.prepare('PRAGMA user_version').get() as any).user_version as number;
    if (version > SCHEMA.length) throw new Error('database was created by a newer gateway version; upgrade the gateway');
    for (; version < SCHEMA.length; version++) {
      this.sql.exec(`BEGIN; ${SCHEMA[version]}; PRAGMA user_version=${version + 1}; COMMIT;`);
    }
  }

  insertRequest(r: RequestLog) {
    const keys = Object.keys(r).filter((k) => (r as any)[k] !== undefined);
    const values = keys.map((k) => (typeof (r as any)[k] === 'boolean' ? Number((r as any)[k]) : (r as any)[k]));
    this.sql.prepare(`INSERT INTO requests(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`).run(...values);
  }

  requests(limit = 100, before = Number.MAX_SAFE_INTEGER): RequestLog[] {
    return this.sql.prepare('SELECT * FROM requests WHERE ts < ? ORDER BY ts DESC LIMIT ?').all(before, limit) as any;
  }

  saveContent(id: string, request: unknown, response: unknown) {
    this.sql.prepare('INSERT INTO content VALUES(?,?,?,?)').run(id, Date.now(), JSON.stringify(request), JSON.stringify(response));
  }

  content(id: string) {
    return this.sql.prepare('SELECT request, response FROM content WHERE request_id=?').get(id) as { request: string; response: string } | undefined;
  }

  prune(retentionDays: number, keepContent: boolean) {
    const before = Date.now() - retentionDays * 86_400_000;
    this.sql.prepare('DELETE FROM requests WHERE ts < ?').run(before);
    this.sql.prepare('DELETE FROM content WHERE ts < ?').run(keepContent ? before : Number.MAX_SAFE_INTEGER);
  }

  spend(sinceTs: number, scope: string): { usd: number; tokens: number } {
    const [kind, value] = scope.split(/:(.*)/s);
    const filter = kind === 'token' ? 'AND token = ?' : kind === 'provider' ? 'AND provider = ?' : '';
    const row = this.sql
      .prepare(
        `SELECT COALESCE(SUM(cost_usd),0) usd, COALESCE(SUM(COALESCE(input_tokens,0)+COALESCE(output_tokens,0)),0) tokens
         FROM requests WHERE ts >= ? ${filter}`,
      )
      .get(...(filter ? [sinceTs, value] : [sinceTs])) as any;
    return row;
  }

  usage(days: number) {
    const since = Date.now() - days * 86_400_000;
    // Token and cost sums stay NULL (shown as "Unknown") when nothing was reported.
    const columns = `COUNT(*) requests, SUM(status='error') errors, SUM(input_tokens) input_tokens,
      SUM(output_tokens) output_tokens, SUM(cost_usd) cost_usd,
      SUM(cost_source='unknown') unknown_cost, COALESCE(SUM(retries),0) retries, COALESCE(SUM(tool_calls),0) tool_calls,
      CAST(AVG(latency_ms) AS INTEGER) latency_ms, CAST(AVG(ttft_ms) AS INTEGER) ttft_ms`;
    const group = (expr: string) =>
      this.sql.prepare(`SELECT ${expr} key, ${columns} FROM requests WHERE ts >= ? GROUP BY key ORDER BY requests DESC`).all(since);
    return {
      totals: this.sql.prepare(`SELECT ${columns} FROM requests WHERE ts >= ?`).get(since),
      byDay: this.sql
        .prepare(`SELECT date(ts/1000,'unixepoch','localtime') key, ${columns} FROM requests WHERE ts >= ? GROUP BY key ORDER BY key`)
        .all(since),
      byModel: group("COALESCE(provider||'/'||model, 'not routed')"),
      byAgent: group("COALESCE(agent, 'unknown')"),
    };
  }

  audit(actor: string, action: string, detail = '') {
    this.sql.prepare('INSERT INTO audit(ts,actor,action,detail) VALUES(?,?,?,?)').run(Date.now(), actor, action, detail);
  }

  auditLog(limit = 200) {
    return this.sql.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT ?').all(limit);
  }

  createToken(name: string, scopes: Scope[], options: { rpm?: number; models?: string[]; privacy?: 'local-only' } = {}) {
    const secret = `nd_${randomBytes(24).toString('base64url')}`;
    this.sql.prepare('DELETE FROM tokens WHERE name = ? AND revoked IS NOT NULL').run(name);
    this.sql
      .prepare('INSERT INTO tokens(id,name,hash,scopes,rpm,models,privacy,created) VALUES(?,?,?,?,?,?,?,?)')
      .run(randomUUID(), name, hash(secret), JSON.stringify(scopes), options.rpm ?? null,
        options.models?.length ? JSON.stringify(options.models) : null, options.privacy ?? null, Date.now());
    return secret;
  }

  #toToken(row: any): Token {
    return {
      id: row.id, name: row.name, scopes: JSON.parse(row.scopes), rpm: row.rpm ?? undefined,
      models: row.models ? JSON.parse(row.models) : undefined, privacy: row.privacy ?? undefined,
      created: row.created, lastUsed: row.last_used ?? undefined, revoked: row.revoked ?? undefined,
    };
  }

  findToken(secret: string): Token | undefined {
    const row = this.sql.prepare('SELECT * FROM tokens WHERE hash = ? AND revoked IS NULL').get(hash(secret)) as any;
    if (!row) return undefined;
    this.sql.prepare('UPDATE tokens SET last_used = ? WHERE id = ?').run(Date.now(), row.id);
    return this.#toToken(row);
  }

  tokens(): Token[] {
    return this.sql.prepare('SELECT * FROM tokens ORDER BY created').all().map((r) => this.#toToken(r));
  }

  revokeToken(name: string): boolean {
    // The hash stays for audit, the name is freed so an agent can be wired again.
    return this.sql.prepare('UPDATE tokens SET revoked = ? WHERE name = ? AND revoked IS NULL').run(Date.now(), name).changes > 0;
  }

  setDiscovered(provider: string, models: { id: string; meta: object }[]) {
    this.sql.exec('BEGIN');
    this.sql.prepare('DELETE FROM discovered WHERE provider = ?').run(provider);
    const insert = this.sql.prepare('INSERT OR REPLACE INTO discovered VALUES(?,?,?,?)');
    for (const m of models) insert.run(provider, m.id, JSON.stringify(m.meta), Date.now());
    this.sql.exec('COMMIT');
  }

  discovered(): { provider: string; model: string; meta: any; ts: number }[] {
    return this.sql.prepare('SELECT * FROM discovered ORDER BY provider, model').all().map((r: any) => ({ ...r, meta: JSON.parse(r.meta) }));
  }

  close() {
    this.sql.close();
  }
}
