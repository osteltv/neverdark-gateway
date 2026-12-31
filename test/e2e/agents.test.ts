// REAL agent binaries (Claude Code, Codex) driving a full tool cycle through the gateway.
// The MODEL is the scripted fixture, so this verifies agent <-> gateway compatibility only.
// Skipped when a binary is not on PATH. Runs with throwaway agent config directories.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { wire } from '../../src/core/agents/wire.ts';
import { mockProvider, type Seen } from '../fixtures/mock-provider.ts';
import { runtime, testGateway } from '../helpers.ts';

const installed = (bin: string) => {
  try {
    execFileSync(bin, ['--version'], { stdio: 'ignore' });
    return false;
  } catch {
    return `${bin} is not installed`;
  }
};
const run = promisify(execFile);

/** First turn: ask the agent to run a shell command. After its result comes back: finish. */
function script(makeTool: (tools: any[]) => { name: string; args: unknown }) {
  return (seen: Seen) => {
    const messages: any[] = seen.body.messages;
    if (messages.some((m) => m.role === 'tool')) return { text: 'FINISHED' };
    if (!seen.body.tools?.length) return { text: 'ok' };
    return { tool: makeTool(seen.body.tools) };
  };
}

async function setup(agent: string, reply: ReturnType<typeof script>) {
  const home = mkdtempSync(join(tmpdir(), 'nd-agent-home-'));
  const work = mkdtempSync(join(tmpdir(), 'nd-agent-work-'));
  process.env.NEVERDARK_AGENT_HOME = home;
  process.env.CLAUDE_CONFIG_DIR = join(home, '.claude');
  process.env.CODEX_HOME = join(home, '.codex');
  const provider = await mockProvider(reply);
  const t = await testGateway((c) => void (c.providers.fixture = { type: 'openai', baseUrl: provider.url, local: true }));
  wire(t.gw, agent, runtime, { model: 'fixture/fixture-model' });
  const env = { ...process.env, HOME: home, DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  const close = async () => {
    await t.close();
    provider.close();
  };
  return { t, provider, work, env, close };
}

async function assertCycle(s: Awaited<ReturnType<typeof setup>>, marker: string) {
  assert.ok(existsSync(join(s.work, marker)), 'the agent executed the tool itself');
  assert.equal(readFileSync(join(s.work, marker), 'utf8').trim(), 'neverdark');
  const withResult = s.provider.seen.find((r) => r.body.messages.some((m: any) => m.role === 'tool'))!;
  assert.ok(withResult, 'the tool result reached the provider');
  const call = withResult.body.messages.find((m: any) => m.tool_calls).tool_calls[0];
  const result = withResult.body.messages.find((m: any) => m.role === 'tool');
  assert.equal(result.tool_call_id, call.id);
}

test('Claude Code: tool call, local execution, result, continuation', { skip: installed('claude'), timeout: 120_000 }, async () => {
  const s = await setup('claude-code', script(() => ({ name: 'Bash', args: { command: 'echo neverdark > claude.txt', description: 'write marker' } })));
  try {
    const child = run('claude', ['-p', 'Create the marker file', '--allowedTools', 'Bash', '--output-format', 'json'], { cwd: s.work, env: s.env, timeout: 100_000 });
    child.child.stdin!.end();
    const { stdout } = await child;
    assert.match(JSON.parse(stdout).result, /FINISHED/);
    await assertCycle(s, 'claude.txt');
    const log = s.t.gw.db.requests(10).find((r) => r.status === 'ok')!;
    assert.deepEqual([log.agent, log.protocol, log.provider, log.model], ['claude-code', 'anthropic', 'fixture', 'fixture-model']);
  } finally {
    await s.close();
  }
});

test('Codex: tool call, local execution, result, continuation', { skip: installed('codex'), timeout: 120_000 }, async () => {
  const s = await setup('codex', script((tools) => {
    const names = tools.map((x) => x.function.name);
    const command = 'echo neverdark > codex.txt';
    if (names.includes('exec_command')) return { name: 'exec_command', args: { cmd: command } };
    if (names.includes('shell_command')) return { name: 'shell_command', args: { command } };
    return { name: 'shell', args: { command: ['bash', '-lc', command] } };
  }));
  try {
    const child = run('codex', ['exec', '--profile', 'neverdark', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', 'Create the marker file'], { cwd: s.work, env: s.env, timeout: 100_000 });
    child.child.stdin!.end();
    const { stdout } = await child;
    assert.match(stdout, /FINISHED/);
    await assertCycle(s, 'codex.txt');
    const log = s.t.gw.db.requests(10).find((r) => r.status === 'ok')!;
    assert.deepEqual([log.agent, log.protocol, log.model], ['codex', 'responses', 'fixture-model']);
  } finally {
    await s.close();
  }
});
