// Applies and reverts agent connection profiles. Every touched file is backed up
// first, only our own entries are changed, and previous values are restored on unwire.
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeAtomic } from '../config/store.ts';
import type { Gateway } from '../gateway.ts';
import { modelInfo } from '../routing/router.ts';
import { type Connect, type FileEdit, profile } from './profiles.ts';

export type Runtime = { command: string; cliPath: string; env?: Record<string, string> };

type Record_ = { model?: string; url: string; command: string; wiredAt: number; files: string[]; created: string[] };
type State = Record<string, Record_>;

const START = '# >>> neverdark-gateway (managed, do not edit)';
const END = '# <<< neverdark-gateway';

const stateFile = (gw: Gateway) => join(gw.dir, 'wiring.json');
export const wiringState = (gw: Gateway): State => (existsSync(stateFile(gw)) ? JSON.parse(readFileSync(stateFile(gw), 'utf8')) : {});
const saveState = (gw: Gateway, s: State) => writeAtomic(stateFile(gw), JSON.stringify(s, null, 2));

/** Written by a running server, so other processes find it even when started with --port. */
export const urlFile = (gw: Gateway) => join(gw.dir, 'gateway.url');

export function gatewayUrl(gw: Gateway): string {
  const { host, port, tls } = gw.config.get().server;
  return gw.url || readText(urlFile(gw)) || `${tls ? 'https' : 'http'}://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`;
}

export const agentSecret = (id: string) => `agent-token/${id}`;

function readText(path: string) {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

function parseJson(path: string): any {
  const text = readText(path).replace(/^\uFEFF/, '');
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch (e) {
    throw Object.assign(new Error(`${path} is not valid JSON; left untouched (${(e as Error).message})`), { status: 409 });
  }
}

export function stripBlock(text: string): string {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start < 0 || end < 0) return text;
  return (text.slice(0, start).trimEnd() + '\n' + text.slice(end + END.length).replace(/^\r?\n/, '')).replace(/^\n+/, '');
}

function render(edit: FileEdit, previous: Record<string, unknown>): string {
  if (edit.kind === 'toml-block') {
    const rest = stripBlock(readText(edit.path)).trimEnd();
    for (const table of edit.tables) {
      if (rest.split('\n').some((l) => l.trim() === `[${table}]`)) {
        throw Object.assign(new Error(`${edit.path} already defines [${table}]; remove it first`), { status: 409 });
      }
    }
    // A file of top-level keys must not end up inside one of the user's tables.
    const block = `${START}\n${edit.block}\n${END}\n`;
    if (!edit.tables.length && rest) {
      throw Object.assign(new Error(`${edit.path} exists with other content; left untouched`), { status: 409 });
    }
    return rest ? `${rest}\n\n${block}` : block;
  }
  const doc = parseJson(edit.path);
  for (const { keys, value } of edit.set) {
    let at = doc;
    for (const k of keys.slice(0, -1)) at = at[k] ??= {};
    const id = `${edit.path}\n${keys.join('\n')}`;
    if (!(id in previous)) previous[id] = at[keys.at(-1)!] ?? null;
    at[keys.at(-1)!] = value;
  }
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export type WireResult = { agent: string; applied: boolean; files: { path: string; preview: string }[]; notes: string[]; manual?: string[] };

export function wire(gw: Gateway, id: string, runtime: Runtime, options: { model?: string; dryRun?: boolean } = {}): WireResult {
  const p = profile(id);
  const url = gatewayUrl(gw);
  if (!p.edits) return { agent: id, applied: false, files: [], notes: p.notes, manual: p.manual!({ url }) };
  const state = wiringState(gw);
  const config = gw.config.get();
  const model = p.protocol ? (options.model ?? state[id]?.model) : undefined;
  if (options.model && !p.protocol) throw Object.assign(new Error(`${p.name} connects over MCP only; it takes no model`), { status: 400 });
  if (model && !config.routes[model] && !config.providers[model.split('/')[0]]) {
    throw Object.assign(new Error(`"${model}" is not a route or provider/model`), { status: 400 });
  }
  const notes = [...p.notes];
  if (p.protocol && !model) notes.unshift('No model chosen, so only the MCP connection is set up. Choose a model or route to send this agent\'s model traffic through the gateway.');

  const tokenName = `agent:${id}`;
  let token = gw.vault.get(agentSecret(id));
  if (!token || !gw.db.findToken(token)) {
    token = options.dryRun ? '<token created on connect>' : (gw.db.revokeToken(tokenName), gw.db.createToken(tokenName, ['inference', 'mcp']));
  }
  const connect: Connect = {
    url,
    token,
    model,
    contextWindow: model && config.providers[model.split('/')[0]] ? modelInfo(config, gw.db, model).contextWindow : undefined,
    bridge: {
      command: runtime.command,
      args: [runtime.cliPath, 'mcp-stdio', '--agent', id],
      env: { ...runtime.env, NEVERDARK_HOME: gw.dir },
    },
  };
  const previous: Record<string, unknown> = JSON.parse(gw.vault.get(`agent-previous/${id}`) ?? '{}');
  const outputs = p.edits(connect).map((edit) => ({ path: edit.path, text: render(edit, previous) }));
  const hide = (text: string) => text.replaceAll(token!, 'nd_…');
  const result = { agent: id, applied: !options.dryRun, files: outputs.map((o) => ({ path: o.path, preview: hide(o.text) })), notes };
  if (options.dryRun) return result;

  gw.vault.set(agentSecret(id), token);
  gw.vault.set(`agent-previous/${id}`, JSON.stringify(previous));
  const created = new Set(state[id]?.created);
  for (const o of outputs) {
    if (existsSync(o.path)) copyFileSync(o.path, `${o.path}.neverdark-backup`);
    else {
      created.add(o.path);
      mkdirSync(dirname(o.path), { recursive: true });
    }
    writeAtomic(o.path, o.text);
  }
  state[id] = { model, url, command: runtime.command + ' ' + runtime.cliPath, wiredAt: Date.now(), files: outputs.map((o) => o.path), created: [...created] };
  saveState(gw, state);
  gw.db.audit('local', 'agent.wired', id);
  return result;
}

export function unwire(gw: Gateway, id: string): string[] {
  const state = wiringState(gw);
  const record = state[id];
  if (!record) throw Object.assign(new Error(`${id} is not connected`), { status: 404 });
  const previous: Record<string, unknown> = JSON.parse(gw.vault.get(`agent-previous/${id}`) ?? '{}');
  for (const path of record.files) {
    if (!existsSync(path)) continue;
    copyFileSync(path, `${path}.neverdark-backup`);
    let text = readText(path);
    if (path.endsWith('.toml')) text = stripBlock(text);
    else {
      const doc = parseJson(path);
      for (const [key, value] of Object.entries(previous)) {
        const [file, ...keys] = key.split('\n');
        if (file !== path) continue;
        let at = doc;
        for (const k of keys.slice(0, -1)) at = at?.[k] ?? {};
        if (value === null) delete at[keys.at(-1)!];
        else at[keys.at(-1)!] = value;
      }
      text = `${JSON.stringify(doc, null, 2)}\n`;
    }
    if (record.created.includes(path) && ['', '{}', '{"env":{}}', '{"mcpServers":{}}'].includes(text.replace(/\s/g, ''))) unlinkSync(path);
    else writeAtomic(path, text);
  }
  delete state[id];
  saveState(gw, state);
  gw.db.revokeToken(`agent:${id}`);
  gw.vault.delete(agentSecret(id));
  gw.vault.delete(`agent-previous/${id}`);
  gw.db.audit('local', 'agent.unwired', id);
  return record.files;
}

/** After an upgrade or an address change, rewrite connections that point at the old location. */
export function refreshWiring(gw: Gateway, runtime: Runtime): string[] {
  const refreshed: string[] = [];
  for (const [id, record] of Object.entries(wiringState(gw))) {
    if (record.url === gatewayUrl(gw) && record.command === `${runtime.command} ${runtime.cliPath}`) continue;
    try {
      wire(gw, id, runtime);
      refreshed.push(id);
    } catch (e) {
      gw.db.audit('local', 'agent.refresh_failed', `${id}: ${(e as Error).message}`);
    }
  }
  return refreshed;
}
