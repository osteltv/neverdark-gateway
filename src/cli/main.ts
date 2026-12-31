#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { type Runtime, gatewayUrl, refreshWiring, unwire, wire } from '../core/agents/wire.ts';
import { PROFILES } from '../core/agents/profiles.ts';
import { migrate, writeAtomic } from '../core/config/store.ts';
import { validateConfig } from '../core/config/schema.ts';
import { homeDir } from '../core/config/paths.ts';
import { diagnose } from '../core/doctor.ts';
import { Gateway } from '../core/gateway.ts';
import { PRESETS } from '../core/providers/presets.ts';
import { addProvider, discover, removeProvider, setProviderKey } from '../core/server/admin.ts';
import { startServer } from '../core/server/http.ts';
import { VERSION } from '../core/version.ts';
import { mcpStdio } from './bridge.ts';

const HELP = `Neverdark Gateway ${VERSION}

  gateway init                          create config and admin token
  gateway start [--detach] [--port n]   run the gateway
  gateway stop | status | doctor
  gateway dashboard                     print a one-time link to the app UI
  gateway logs [-n 30]
  gateway provider presets|list
  gateway provider add <preset> [--id x] [--base-url url] [--key-env VAR]
  gateway provider set-key <id>         read a key from stdin
  gateway provider test <id>            call the provider and refresh its models
  gateway provider remove <id>
  gateway models
  gateway route set <name> <provider/model>... [--strategy priority|cheapest|fastest|round-robin]
  gateway agents
  gateway wire <agent> [--model m] [--dry-run]
  gateway unwire <agent>
  gateway token create <name> [--scope inference,mcp,admin] [--rpm n] | list | revoke <name>
  gateway token admin                   print the local admin token
  gateway config validate [file] | path | show
  gateway mcp-stdio [--agent id]        stdio bridge used by MCP clients
`;

const self = fileURLToPath(import.meta.url);
const runtime: Runtime = {
  command: process.execPath,
  cliPath: self,
  env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : undefined,
};
/** `ui/` sits next to the bundled CLI; from source it is the Vite output. */
const uiDir = [join(dirname(self), 'ui'), join(dirname(self), '../../dist/ui')].find(existsSync);

async function readSecret(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) {
    let all = '';
    for await (const chunk of process.stdin) all += chunk;
    return all.trim();
  }
  process.stderr.write(prompt);
  const rl = createInterface({ input: process.stdin, terminal: true, output: undefined });
  const value = await rl.question('');
  rl.close();
  process.stderr.write('\n');
  return value.trim();
}

const table = (rows: Record<string, unknown>[], empty: string) => (rows.length ? console.table(rows) : console.log(empty));
const unknown = (v: unknown) => v ?? 'unknown';

async function reachable(gw: Gateway) {
  return fetch(`${gatewayUrl(gw)}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
}

async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      detach: { type: 'boolean' }, port: { type: 'string' }, host: { type: 'string' }, n: { type: 'string', short: 'n' },
      id: { type: 'string' }, 'base-url': { type: 'string' }, 'key-env': { type: 'string' }, local: { type: 'boolean' },
      model: { type: 'string' }, 'dry-run': { type: 'boolean' }, agent: { type: 'string' }, scope: { type: 'string' },
      rpm: { type: 'string' }, strategy: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
    },
  });
  const [command, sub, ...rest] = positionals;
  if (values.version) return console.log(VERSION);
  if (!command || values.help || command === 'help') return console.log(HELP);

  // Validation must work on a broken config, so it runs before the gateway loads it.
  if (command === 'config' && sub === 'validate') {
    const file = rest[0] ?? join(homeDir(), 'config.json');
    const { config, notes } = migrate(JSON.parse(readFileSync(file, 'utf8')));
    const errors = validateConfig(config);
    if (errors.length) {
      console.error(errors.join('\n'));
      process.exitCode = 1;
    } else console.log(`${file} is valid${notes.length ? ` after migration: ${notes.join('; ')}` : ''}`);
    return;
  }

  const gw = new Gateway();
  const pidFile = join(gw.dir, 'gateway.pid');

  switch (command) {
    case 'mcp-stdio':
      return mcpStdio(gw, values.agent);
    case 'init':
      gw.adminToken();
      console.log(`Ready. Config: ${gw.config.file}\nNext: gateway provider add <preset>, then gateway start`);
      return gw.close();
    case 'start': {
      if (values.detach) {
        const log = openSync(join(gw.dir, 'gateway.log'), 'a');
        const args = [...process.execArgv, self, 'start', ...(values.port ? ['--port', values.port] : []), ...(values.host ? ['--host', values.host] : [])];
        spawn(process.execPath, args, { detached: true, stdio: ['ignore', log, log], env: process.env }).unref();
        for (let i = 0; i < 50 && !(await reachable(gw)); i++) await new Promise((r) => setTimeout(r, 100));
        console.log((await reachable(gw)) ? `Running at ${gatewayUrl(gw)}` : `Did not start; see ${join(gw.dir, 'gateway.log')}`);
        return gw.close();
      }
      gw.adminToken();
      const server = await startServer(gw, { runtime, uiDir, port: values.port ? Number(values.port) : undefined, host: values.host });
      const refreshed = refreshWiring(gw, runtime);
      writeAtomic(pidFile, String(process.pid));
      console.log(`Neverdark Gateway ${VERSION} listening on ${server.url}${refreshed.length ? `\nRefreshed agent connections: ${refreshed.join(', ')}` : ''}`);
      const stop = async () => {
        await server.close();
        await gw.close();
        if (existsSync(pidFile)) unlinkSync(pidFile);
        process.exit(0);
      };
      process.once('SIGINT', stop).once('SIGTERM', stop);
      return;
    }
    case 'stop':
      // Only signal the recorded process if a gateway is really answering.
      if (!existsSync(pidFile) || !(await reachable(gw))) console.log('Gateway is not running');
      else {
        process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGTERM');
        console.log('Stopping');
      }
      return gw.close();
    case 'status': {
      const up = await reachable(gw);
      const status = up
        ? await fetch(`${gatewayUrl(gw)}/api/status`, { headers: { authorization: `Bearer ${gw.adminToken()}` } }).then((r) => r.json())
        : { running: false, url: gatewayUrl(gw), configVersion: gw.config.get().version };
      console.log(JSON.stringify(status, null, 2));
      process.exitCode = up ? 0 : 1;
      return gw.close();
    }
    case 'dashboard': {
      if (!(await reachable(gw))) console.log('Gateway is not running; start it with: gateway start --detach');
      else {
        const r = await fetch(`${gatewayUrl(gw)}/api/login-code`, { method: 'POST', headers: { authorization: `Bearer ${gw.adminToken()}` } });
        const { code } = (await r.json()) as { code: string };
        console.log(`Open within 5 minutes (works once):\n${gatewayUrl(gw)}/#code=${code}`);
      }
      return gw.close();
    }
    case 'doctor': {
      const checks = await diagnose(gw, runtime);
      checks.push({ name: 'Gateway process', ...((await reachable(gw)) ? { status: 'ok', detail: `answering at ${gatewayUrl(gw)}` } : { status: 'warning', detail: 'not running' }) } as any);
      for (const c of checks) console.log(`${c.status.padEnd(8)} ${c.name}: ${c.detail}`);
      process.exitCode = checks.some((c) => c.status === 'error') ? 1 : 0;
      return gw.close();
    }
    case 'logs':
      table(
        gw.db.requests(Number(values.n) || 30).reverse().map((r: any) => ({
          time: new Date(r.ts).toLocaleString(), agent: r.agent, requested: r.requested_model, served: r.provider ? `${r.provider}/${r.model}` : '-',
          status: r.status, tokens: `${unknown(r.input_tokens)}/${unknown(r.output_tokens)}`, costUsd: unknown(r.cost_usd), ms: r.latency_ms,
        })),
        'No requests recorded yet.',
      );
      return gw.close();
    case 'provider': {
      if (sub === 'presets') table(Object.entries(PRESETS).map(([id, p]) => ({ preset: id, name: p.label, url: p.baseUrl })), '');
      else if (sub === 'list') table(gw.status().providers, 'No providers. Add one: gateway provider add <preset>');
      else if (sub === 'add') {
        const keyEnv = values['key-env'];
        const id = addProvider(gw, { preset: rest[0], id: values.id, baseUrl: values['base-url'], local: values.local });
        if (keyEnv) gw.config.update((c) => void (c.providers[id].keyRef = `env:${keyEnv}`));
        console.log(`Added ${id}.${PRESETS[rest[0]].needsKey && !keyEnv ? ` Store its key: gateway provider set-key ${id}` : ''}`);
      } else if (sub === 'set-key') {
        setProviderKey(gw, rest[0], await readSecret('API key (hidden): '));
        console.log('Stored.');
      } else if (sub === 'test') {
        const r = await discover(gw, rest[0]);
        console.log(`${rest[0]} answered in ${r.latencyMs} ms with ${r.models} model(s). This checks connectivity and credentials, not completions.`);
      } else if (sub === 'remove') removeProvider(gw, rest[0]);
      else console.log(HELP);
      return gw.close();
    }
    case 'models':
      table(
        gw.modelList().map((m) => ({ model: m.id, kind: m.kind, context: unknown(m.contextWindow), tools: unknown(m.capabilities?.tools), vision: unknown(m.capabilities?.vision) })),
        'No models known. Run: gateway provider test <id>',
      );
      return gw.close();
    case 'route':
      if (sub !== 'set' || rest.length < 2) console.log(HELP);
      else {
        gw.config.update((c) => void (c.routes[rest[0]] = { targets: rest.slice(1), ...(values.strategy ? { strategy: values.strategy as any } : {}) }));
        console.log(`Route "${rest[0]}" saved.`);
      }
      return gw.close();
    case 'agents':
      table(PROFILES.map((p) => ({ id: p.id, name: p.name, setup: p.edits ? 'automatic' : 'manual', evidence: p.evidence })), '');
      return gw.close();
    case 'wire': {
      const result = wire(gw, sub, runtime, { model: values.model, dryRun: values['dry-run'] });
      if (result.manual) console.log(result.manual.join('\n'));
      else for (const f of result.files) console.log(`${result.applied ? 'Updated' : 'Would write'} ${f.path}${result.applied ? '' : `\n${f.preview}`}`);
      for (const note of result.notes) console.log(`Note: ${note}`);
      return gw.close();
    }
    case 'unwire':
      console.log(`Disconnected; restored ${unwire(gw, sub).join(', ')}`);
      return gw.close();
    case 'token': {
      if (sub === 'admin') console.log(gw.adminToken());
      else if (sub === 'list') table(gw.db.tokens().map((t) => ({ name: t.name, scopes: t.scopes.join(','), revoked: !!t.revoked })), 'No tokens.');
      else if (sub === 'revoke') console.log(gw.db.revokeToken(rest[0]) ? 'Revoked.' : 'No such token.');
      else if (sub === 'create' && rest[0]) {
        const scopes = (values.scope ?? 'inference').split(',') as any;
        console.log(gw.db.createToken(rest[0], scopes, { rpm: values.rpm ? Number(values.rpm) : undefined }));
        gw.db.audit('local', 'token.created', rest[0]);
      } else console.log(HELP);
      return gw.close();
    }
    case 'config':
      console.log(sub === 'show' ? JSON.stringify(gw.config.get(), null, 2) : gw.config.file);
      return gw.close();
    default:
      console.error(`unknown command "${command}"\n${HELP}`);
      process.exitCode = 1;
      return gw.close();
  }
}

run().catch((e) => {
  console.error(`error: ${e.message}`);
  process.exitCode = 1;
});
