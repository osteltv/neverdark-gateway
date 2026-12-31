import { randomBytes } from 'node:crypto';
import { homeDir } from './config/paths.ts';
import { ConfigStore } from './config/store.ts';
import { McpHub } from './mcp/hub.ts';
import { Health } from './routing/health.ts';
import { modelInfo } from './routing/router.ts';
import { Vault } from './security/vault.ts';
import { Db, type Token } from './storage/db.ts';
import { VERSION } from './version.ts';

export { VERSION };
const ADMIN_SECRET = 'gateway/admin-token';

/** Everything the server, CLI and desktop app share. */
export class Gateway {
  dir: string;
  config: ConfigStore;
  vault: Vault;
  db: Db;
  health: Health;
  mcp: McpHub;
  toolExtras = new Map<string, unknown>();
  /** Set once the server is listening. */
  url = '';
  /** The address actually bound, which an environment or CLI override can change. */
  boundHost = '';
  started = Date.now();
  #internal = new Map<string, Token>();

  constructor(dir = homeDir()) {
    this.dir = dir;
    this.config = new ConfigStore(dir);
    this.vault = new Vault(dir);
    this.db = new Db(dir);
    this.health = new Health(() => this.config.get().breaker);
    this.mcp = new McpHub(this.config, this.vault, this.db);
  }

  /** The local administrator token, created on first use and kept in the vault. */
  adminToken(): string {
    let token = this.vault.get(ADMIN_SECRET);
    if (!token || !this.db.findToken(token)) {
      this.db.revokeToken('admin');
      token = this.db.createToken('admin', ['admin', 'inference', 'mcp']);
      this.vault.set(ADMIN_SECRET, token);
    }
    return token;
  }

  /** A process-local credential that carries the caller's identity and limits to a loopback call. */
  internalToken(token: Token): string {
    const secret = `ndi_${randomBytes(24).toString('base64url')}`;
    this.#internal.set(secret, token);
    setTimeout(() => this.#internal.delete(secret), 10_000).unref();
    return secret;
  }

  authenticate(secret: string): Token | undefined {
    return this.#internal.get(secret) ?? this.db.findToken(secret);
  }

  rememberToolExtra(id: string, extra: unknown) {
    this.toolExtras.set(id, extra);
    if (this.toolExtras.size > 5000) this.toolExtras.delete(this.toolExtras.keys().next().value!);
  }

  modelList() {
    const config = this.config.get();
    const models = new Map<string, any>();
    const add = (id: string, extra: object) => models.set(id, { id, ...extra });
    for (const [name, r] of Object.entries(config.routes)) add(name, { kind: 'route', targets: r.targets, strategy: r.strategy ?? 'priority' });
    const refs = [
      ...this.db.discovered().map((d) => `${d.provider}/${d.model}`),
      ...Object.keys(config.models),
      ...Object.values(config.routes).flatMap((r) => r.targets),
    ];
    for (const ref of refs) {
      const provider = config.providers[ref.split('/')[0]];
      if (provider && provider.enabled !== false) add(ref, { kind: 'model', local: !!provider.local, ...modelInfo(config, this.db, ref) });
    }
    return [...models.values()];
  }

  status() {
    const config = this.config.get();
    return {
      version: VERSION,
      url: this.url,
      uptimeSeconds: Math.round((Date.now() - this.started) / 1000),
      dataDir: this.dir,
      secretProtection: this.vault.protection,
      configVersion: config.version,
      configError: this.config.lastError,
      privacyMode: config.privacy.mode,
      contentLogging: config.logging.content,
      providers: Object.entries(config.providers).map(([id, p]) => ({
        id, type: p.type, baseUrl: p.baseUrl, local: !!p.local, enabled: p.enabled !== false,
        credential: !p.keyRef ? 'none' : this.vault.resolve(p.keyRef) ? 'stored' : 'missing',
      })),
      health: this.health.snapshot(),
      mcpServers: this.mcp.status(),
      pendingApprovals: this.mcp.approvals().length,
    };
  }

  async close() {
    await this.mcp.close();
    this.db.close();
  }
}
