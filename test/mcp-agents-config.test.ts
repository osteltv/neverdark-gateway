// MCP server and client, the stdio bridge, agent wiring and config migration.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { unwire, wire } from '../src/core/agents/wire.ts';
import { defaultConfig, validateConfig } from '../src/core/config/schema.ts';
import { ConfigStore, migrate } from '../src/core/config/store.ts';
import { mockProvider } from './fixtures/mock-provider.ts';
import { runtime, testGateway } from './helpers.ts';

const echo = fileURLToPath(new URL('./fixtures/mcp-echo.ts', import.meta.url));
let provider: Awaited<ReturnType<typeof mockProvider>>;
let t: Awaited<ReturnType<typeof testGateway>>;
const agentHome = mkdtempSync(join(tmpdir(), 'nd-agents-'));

before(async () => {
  process.env.NEVERDARK_AGENT_HOME = agentHome;
  provider = await mockProvider(() => ({ text: 'model answer' }));
  t = await testGateway((c) => {
    c.providers.p = { type: 'openai', baseUrl: provider.url, local: true };
    c.mcp.servers.ext = { transport: 'stdio', command: process.execPath, args: [echo], env: { FIXTURE_PREFIX: 'secret:prefix' }, requireApproval: ['remove'] };
    c.mcp.servers.broken = { transport: 'stdio', command: '/does/not/exist' };
  });
  t.gw.vault.set('prefix', 'from-vault:');
});
after(async () => {
  await t.close();
  provider.close();
});

async function httpClient() {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${t.server.url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${t.token}` } } }));
  return client;
}
const textOf = (r: any) => r.content[0].text as string;

test('tools/list and tools/call over Streamable HTTP, including a connected stdio server', async () => {
  const client = await httpClient();
  const names = (await client.listTools()).tools.map((x) => x.name);
  assert.ok(['gateway_status', 'list_models', 'usage_summary', 'ask_model', 'ext__echo', 'ext__remove'].every((n) => names.includes(n)), names.join());
  assert.equal(textOf(await client.callTool({ name: 'ext__echo', arguments: { text: 'hi' } })), 'from-vault:hi');
  assert.match(textOf(await client.callTool({ name: 'ask_model', arguments: { model: 'p/m', prompt: 'q' } })), /model answer\n\n\[served by p\/m\]/);
  assert.ok(t.gw.mcp.status().find((s) => s.name === 'broken')!.error);
  await client.close();
});

test('sensitive tools wait for approval and denied tools are blocked', async () => {
  const client = await httpClient();
  const decide = async (approve: boolean) => {
    const call = client.callTool({ name: 'ext__remove', arguments: {} });
    while (!t.gw.mcp.approvals().length) await new Promise((r) => setTimeout(r, 20));
    await t.post(`/api/approvals/${t.gw.mcp.approvals()[0].id}`, { approve });
    return call;
  };
  assert.equal(((await decide(false)) as any).isError, true);
  assert.equal(textOf(await decide(true)), 'removed');
  t.gw.config.update((c) => void (c.tools.deny = ['ext__echo']));
  assert.equal(((await client.callTool({ name: 'ext__echo', arguments: { text: 'x' } })) as any).isError, true);
  assert.ok(!(await client.listTools()).tools.some((x) => x.name === 'ext__echo'));
  t.gw.config.update((c) => void (c.tools.deny = []));
  await client.close();
});

test('Claude Desktop wiring: the written stdio command really serves MCP, and unwire restores', async () => {
  const file = join(agentHome, '.config', 'Claude', 'claude_desktop_config.json');
  mkdirSync(join(agentHome, '.config', 'Claude'), { recursive: true });
  writeFileSync(file, JSON.stringify({ mcpServers: { other: { command: 'x' } }, keep: true }));
  wire(t.gw, 'claude-desktop', runtime);
  const written = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(written.keep && written.mcpServers.other);
  const entry = written.mcpServers.neverdark;
  assert.ok(!readFileSync(file, 'utf8').includes('nd_'), 'no token in the agent config');

  const client = new Client({ name: 'desktop-sim', version: '1' });
  await client.connect(new StdioClientTransport({ command: entry.command, args: entry.args, env: { ...entry.env, PATH: process.env.PATH! } }));
  assert.ok((await client.listTools()).tools.some((x) => x.name === 'ext__echo'));
  assert.equal(textOf(await client.callTool({ name: 'ext__echo', arguments: { text: 'via stdio' } })), 'from-vault:via stdio');
  await client.close();

  unwire(t.gw, 'claude-desktop');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { mcpServers: { other: { command: 'x' } }, keep: true });
  assert.ok(!t.gw.db.tokens().some((x) => x.name === 'agent:claude-desktop' && !x.revoked));
});

test('TOML and JSON wiring keeps user settings and restores previous values', () => {
  const codex = join(agentHome, '.codex', 'config.toml');
  mkdirSync(join(agentHome, '.codex'), { recursive: true });
  writeFileSync(codex, 'model = "mine"\n\n[tui]\ntheme = "dark"\n');
  wire(t.gw, 'codex', runtime, { model: 'p/m' });
  wire(t.gw, 'codex', runtime, { model: 'p/m' });
  const text = readFileSync(codex, 'utf8');
  assert.equal(text.match(/\[model_providers\.neverdark\]/g)!.length, 1);
  assert.match(text, /^model = "mine"/);
  unwire(t.gw, 'codex');
  assert.equal(readFileSync(codex, 'utf8').trim(), 'model = "mine"\n\n[tui]\ntheme = "dark"');
  assert.ok(!existsSync(join(agentHome, '.codex', 'neverdark.config.toml')));

  const settings = join(agentHome, '.claude', 'settings.json');
  mkdirSync(join(agentHome, '.claude'), { recursive: true });
  writeFileSync(settings, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://mine.example' } }));
  const preview = wire(t.gw, 'claude-code', runtime, { model: 'p/m', dryRun: true });
  assert.equal(preview.applied, false);
  assert.match(readFileSync(settings, 'utf8'), /mine\.example/);
  wire(t.gw, 'claude-code', runtime, { model: 'p/m' });
  unwire(t.gw, 'claude-code');
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')), { env: { ANTHROPIC_BASE_URL: 'https://mine.example' } });
});

test('invalid JSON in an agent config is left untouched', () => {
  const file = join(agentHome, '.cursor', 'mcp.json');
  mkdirSync(join(agentHome, '.cursor'), { recursive: true });
  writeFileSync(file, '{ broken');
  assert.throws(() => wire(t.gw, 'cursor', runtime), /not valid JSON/);
  assert.equal(readFileSync(file, 'utf8'), '{ broken');
});

test('config validation, migration and recovery from a bad edit', () => {
  assert.deepEqual(validateConfig(defaultConfig()), []);
  const bad: any = defaultConfig();
  bad.providers.x = { type: 'openai', baseUrl: 'nope', apiKey: 'k' };
  bad.routes.r = { targets: ['missing/m'] };
  assert.equal(validateConfig(bad).length, 3);

  const { config, notes } = migrate({ version: 1, old: 'a' }, [{ from: 1, note: 'renamed old', apply: ({ old, ...c }) => ({ ...c, renamed: old }) }], 2);
  assert.deepEqual([config.version, config.renamed, notes], [2, 'a', ['renamed old']]);
  assert.throws(() => migrate({ version: 99 }), /newer/);

  const dir = mkdtempSync(join(tmpdir(), 'nd-cfg-'));
  const store = new ConfigStore(dir);
  writeFileSync(store.file, '{ not json');
  assert.equal(store.get().version, 1);
  assert.ok(store.lastError);
});

test('usage totals are unknown, not zero, when nothing was reported', async () => {
  const empty = await testGateway();
  const totals: any = empty.gw.db.usage(7).totals;
  assert.deepEqual([totals.requests, totals.cost_usd, totals.input_tokens], [0, null, null]);
  assert.deepEqual(empty.gw.status().health, []);
  await empty.close();
});
