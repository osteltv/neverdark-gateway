// MCP client side: connects to the external servers in the config and runs their tools
// on request. These are gateway-side tools; an agent's own local tools are never executed here.
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServerConfig } from '../config/schema.ts';
import type { ConfigStore } from '../config/store.ts';
import { redactSecrets, toolAllowed } from '../security/redact.ts';
import type { Vault } from '../security/vault.ts';
import type { Db } from '../storage/db.ts';
import { VERSION } from '../version.ts';

export type Approval = { id: string; server: string; tool: string; args: unknown; requester: string; created: number };
type Connection = { client: Client; signature: string };

export class McpHub {
  #connections = new Map<string, Promise<Connection>>();
  #errors = new Map<string, string>();
  #pending = new Map<string, Approval & { resolve: (ok: boolean) => void }>();
  #config: ConfigStore;
  #vault: Vault;
  #db: Db;
  approvalTimeoutMs = 120_000;

  constructor(config: ConfigStore, vault: Vault, db: Db) {
    this.#config = config;
    this.#vault = vault;
    this.#db = db;
  }

  #secrets(values: Record<string, string> = {}) {
    return Object.fromEntries(
      Object.entries(values).map(([k, v]) => [
        k,
        v.replace(/secret:([A-Za-z0-9_./-]+)/g, (_m, name) => {
          const value = this.#vault.get(name);
          if (!value) throw new Error(`secret "${name}" is not stored`);
          return value;
        }),
      ]),
    );
  }

  async #connect(name: string, s: McpServerConfig): Promise<Client> {
    const client = new Client({ name: 'neverdark-gateway', version: VERSION });
    const requestInit = { headers: this.#secrets(s.headers) };
    const transport =
      s.transport === 'stdio'
        ? new StdioClientTransport({ command: s.command!, args: s.args ?? [], cwd: s.cwd, env: { ...getDefaultEnvironment(), ...this.#secrets(s.env) }, stderr: 'ignore' })
        : s.transport === 'sse'
          ? new SSEClientTransport(new URL(s.url!), { requestInit })
          : new StreamableHTTPClientTransport(new URL(s.url!), { requestInit });
    client.onclose = () => this.#connections.delete(name);
    await client.connect(transport, { timeout: 20_000 });
    return client;
  }

  async #client(name: string): Promise<Client> {
    const s = this.#config.get().mcp.servers[name];
    if (!s || s.enabled === false) throw new Error(`MCP server "${name}" is not enabled`);
    const signature = JSON.stringify(s);
    const existing = await this.#connections.get(name)?.catch(() => undefined);
    if (existing?.signature === signature) return existing.client;
    await existing?.client.close().catch(() => {});
    const connecting = this.#connect(name, s).then((client) => ({ client, signature }));
    this.#connections.set(name, connecting);
    try {
      const { client } = await connecting;
      this.#errors.delete(name);
      return client;
    } catch (e) {
      this.#connections.delete(name);
      this.#errors.set(name, redactSecrets((e as Error).message));
      throw e;
    }
  }

  async #serverTools(name: string) {
    const s = this.#config.get().mcp.servers[name];
    const client = await this.#client(name);
    const tools: any[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor }, { timeout: 20_000 });
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    return tools.filter((t) => toolAllowed(t.name, s) && toolAllowed(`${name}__${t.name}`, this.#config.get().tools));
  }

  /** Tools of all enabled servers, namespaced `server__tool`. A broken server does not hide the others. */
  async listTools(): Promise<any[]> {
    const names = Object.entries(this.#config.get().mcp.servers).filter(([, s]) => s.enabled !== false).map(([n]) => n);
    const lists = await Promise.all(
      names.map((name) =>
        this.#serverTools(name)
          .then((tools) => tools.map((t) => ({ ...t, name: `${name}__${t.name}` })))
          .catch((e) => {
            this.#errors.set(name, redactSecrets(e.message));
            return [];
          }),
      ),
    );
    return lists.flat();
  }

  async callTool(namespaced: string, args: Record<string, unknown>, requester: string, signal?: AbortSignal): Promise<any> {
    const split = namespaced.indexOf('__');
    const server = namespaced.slice(0, split);
    const tool = namespaced.slice(split + 2);
    const s = this.#config.get().mcp.servers[server];
    const fail = (text: string) => ({ content: [{ type: 'text', text }], isError: true });
    if (!s) return fail(`unknown tool "${namespaced}"`);
    if (!toolAllowed(tool, s) || !toolAllowed(namespaced, this.#config.get().tools)) {
      this.#db.audit(requester, 'mcp.tool.denied', namespaced);
      return fail(`tool "${namespaced}" is blocked by policy`);
    }
    const needsApproval = s.requireApproval === true || (Array.isArray(s.requireApproval) && s.requireApproval.includes(tool));
    if (needsApproval && !(await this.#approval(server, tool, args, requester))) {
      this.#db.audit(requester, 'mcp.tool.rejected', namespaced);
      return fail(`"${namespaced}" was not approved in Neverdark Gateway`);
    }
    this.#db.audit(requester, 'mcp.tool.call', namespaced);
    const client = await this.#client(server);
    return client.callTool({ name: tool, arguments: args }, undefined, { signal, timeout: 300_000, resetTimeoutOnProgress: true });
  }

  #approval(server: string, tool: string, args: unknown, requester: string): Promise<boolean> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const done = (ok: boolean) => {
        clearTimeout(timer);
        this.#pending.delete(id);
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), this.approvalTimeoutMs);
      this.#pending.set(id, { id, server, tool, args, requester, created: Date.now(), resolve: done });
    });
  }

  approvals(): Approval[] {
    return [...this.#pending.values()].map(({ resolve: _resolve, ...a }) => a);
  }

  decide(id: string, approve: boolean, actor: string): boolean {
    const p = this.#pending.get(id);
    if (!p) return false;
    this.#db.audit(actor, approve ? 'mcp.approval.granted' : 'mcp.approval.denied', `${p.server}__${p.tool}`);
    p.resolve(approve);
    return true;
  }

  status() {
    return Object.entries(this.#config.get().mcp.servers).map(([name, s]) => ({
      name, transport: s.transport, enabled: s.enabled !== false, connected: this.#connections.has(name), error: this.#errors.get(name),
    }));
  }

  async close() {
    for (const p of this.#pending.values()) p.resolve(false);
    await Promise.all([...this.#connections.values()].map((c) => c.then(({ client }) => client.close()).catch(() => {})));
  }
}
