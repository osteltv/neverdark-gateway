// How each agent is connected. `evidence` states what has actually been checked;
// update it (and docs/agents.md) only when a new check has been run.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type Connect = {
  url: string;
  token: string;
  /** Model or route the agent should use; absent means MCP only. */
  model?: string;
  contextWindow?: number;
  bridge: { command: string; args: string[]; env: Record<string, string> };
};

export type FileEdit =
  /** Sets values at key paths, keeping the rest of the JSON document. */
  | { kind: 'json'; path: string; set: { keys: string[]; value: unknown }[] }
  /** Keeps a marked block of TOML tables at the end of the file. */
  | { kind: 'toml-block'; path: string; block: string; tables: string[] };

export type Profile = {
  id: string;
  name: string;
  priority: boolean;
  /** Protocol used for model traffic, or null when the agent only connects over MCP. */
  protocol: 'anthropic' | 'responses' | 'chat' | null;
  evidence: string;
  notes: string[];
  edits?: (c: Connect) => FileEdit[];
  manual?: (c: { url: string }) => string[];
};

const home = () => process.env.NEVERDARK_AGENT_HOME ?? homedir();
const toml = (v: string) => JSON.stringify(v);
const bearer = (c: Connect) => ({ Authorization: `Bearer ${c.token}` });
const mcpServer = (value: unknown) => [{ keys: ['mcpServers', 'neverdark'], value }];

/** The Windows Store (MSIX) build may read a virtualised copy of the config. */
function claudeDesktopPaths(): string[] {
  const file = 'claude_desktop_config.json';
  if (process.platform === 'darwin') return [join(home(), 'Library', 'Application Support', 'Claude', file)];
  if (process.platform !== 'win32') return [join(home(), '.config', 'Claude', file)];
  const roaming = process.env.APPDATA ?? join(home(), 'AppData', 'Roaming');
  const local = process.env.LOCALAPPDATA ?? join(home(), 'AppData', 'Local');
  const inside = (base: string, rest: string[], filter: RegExp) =>
    existsSync(base) ? readdirSync(base).filter((n) => filter.test(n)).map((n) => join(base, n, ...rest)) : [];
  const virtualised = [
    ...inside(join(local, 'Packages'), ['LocalCache', 'Roaming', 'Claude', file], /^(Claude_|AnthropicPBC\.Claude_)/),
    ...inside(join(local, 'Claude-Data'), [file], /Claude/),
  ].filter(existsSync);
  return [join(roaming, 'Claude', file), ...virtualised];
}

export const PROFILES: Profile[] = [
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    priority: true,
    protocol: null,
    evidence: 'MCP stdio bridge exercised with the official MCP SDK client. Not tested inside Claude Desktop itself.',
    notes: [
      'Quit Claude Desktop completely and reopen it after connecting.',
      'To also run its models through the gateway: Help > Troubleshooting > Enable Developer Mode, then Developer > Configure Third-Party Inference > Gateway. Enter the gateway URL without /v1 (use 127.0.0.1) and a token created on the Agents screen.',
    ],
    edits: (c) => claudeDesktopPaths().map((path) => ({ kind: 'json', path, set: mcpServer(c.bridge) })),
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    priority: true,
    protocol: 'anthropic',
    evidence: 'Tool-call cycle passed with Claude Code 2.1.358 on Linux, using a scripted test model. Not yet tested with a real model or on Windows.',
    notes: ['Start a new Claude Code session after connecting.'],
    edits: (c) => [
      ...(c.model
        ? [{
            kind: 'json' as const,
            path: join(process.env.CLAUDE_CONFIG_DIR ?? join(home(), '.claude'), 'settings.json'),
            set: [
              { keys: ['env', 'ANTHROPIC_BASE_URL'], value: c.url },
              { keys: ['env', 'ANTHROPIC_AUTH_TOKEN'], value: c.token },
              ...['ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL']
                .map((k) => ({ keys: ['env', k], value: c.model })),
            ],
          }]
        : []),
      {
        kind: 'json',
        path: process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : join(home(), '.claude.json'),
        set: mcpServer({ type: 'http', url: `${c.url}/mcp`, headers: bearer(c) }),
      },
    ],
  },
  {
    id: 'codex',
    name: 'OpenAI Codex',
    priority: true,
    protocol: 'responses',
    evidence: 'Tool-call cycle passed with Codex CLI 0.180.0 on Linux, using a scripted test model. Not yet tested with a real model or on Windows.',
    notes: ['Run `codex --profile neverdark`. Your default Codex model is left unchanged.'],
    edits: (c) => {
      const dir = process.env.CODEX_HOME ?? join(home(), '.codex');
      const tables = [
        ...(c.model
          ? [`[model_providers.neverdark]\nname = "Neverdark Gateway"\nbase_url = ${toml(`${c.url}/v1`)}\nwire_api = "responses"\nexperimental_bearer_token = ${toml(c.token)}`]
          : []),
        `[mcp_servers.neverdark]\nurl = ${toml(`${c.url}/mcp`)}\nhttp_headers = { Authorization = ${toml(`Bearer ${c.token}`)} }`,
      ];
      return [
        { kind: 'toml-block', path: join(dir, 'config.toml'), block: tables.join('\n\n'), tables: ['model_providers.neverdark', 'mcp_servers.neverdark'] },
        ...(c.model
          ? [{ kind: 'toml-block' as const, path: join(dir, 'neverdark.config.toml'), block: `model = ${toml(c.model)}\nmodel_provider = "neverdark"\nweb_search = "disabled"`, tables: [] }]
          : []),
      ];
    },
  },
  {
    id: 'grok-build',
    name: 'Grok Build',
    priority: true,
    protocol: 'chat',
    evidence: 'Config written from xAI documentation. Not tested with the Grok Build CLI.',
    notes: ['Pick the "Neverdark Gateway" model in Grok Build.'],
    edits: (c) => [{
      kind: 'toml-block',
      path: join(process.env.GROK_HOME ?? join(home(), '.grok'), 'config.toml'),
      block: [
        c.model
          ? `[model.neverdark]\nmodel = ${toml(c.model)}\nname = "Neverdark Gateway"\nbase_url = ${toml(`${c.url}/v1`)}\napi_backend = "chat_completions"\napi_key = ${toml(c.token)}${c.contextWindow ? `\ncontext_window = ${c.contextWindow}` : ''}`
          : '',
        `[mcp_servers.neverdark]\nurl = ${toml(`${c.url}/mcp`)}\nheaders = { Authorization = ${toml(`Bearer ${c.token}`)} }`,
      ].filter(Boolean).join('\n\n'),
      tables: ['model.neverdark', 'mcp_servers.neverdark'],
    }],
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    priority: true,
    protocol: null,
    evidence: 'Config written from Google documentation. Not tested in Antigravity.',
    notes: ['MCP only: Antigravity does not support a custom OpenAI or Anthropic model endpoint.'],
    edits: (c) => [{ kind: 'json', path: join(home(), '.gemini', 'config', 'mcp_config.json'), set: mcpServer({ serverUrl: `${c.url}/mcp`, headers: bearer(c) }) }],
  },
  {
    id: 'jael',
    name: 'Jael',
    priority: true,
    protocol: null,
    evidence: 'No public documentation for Jael could be found, so nothing is verified.',
    notes: ['Automatic setup needs Jael\'s documentation or config format.'],
    manual: ({ url }) => [
      'If Jael accepts an OpenAI-compatible endpoint, use base URL ' + `${url}/v1`,
      'If it accepts an Anthropic-compatible endpoint, use base URL ' + url,
      'If it is an MCP client, use ' + `${url}/mcp` + ' (Streamable HTTP) with header "Authorization: Bearer <token>".',
    ],
  },
  {
    id: 'cursor', name: 'Cursor', priority: false, protocol: null,
    evidence: 'MCP config from documentation; not tested.', notes: [],
    edits: (c) => [{ kind: 'json', path: join(home(), '.cursor', 'mcp.json'), set: mcpServer({ url: `${c.url}/mcp`, headers: bearer(c) }) }],
  },
  {
    id: 'windsurf', name: 'Windsurf', priority: false, protocol: null,
    evidence: 'MCP config from documentation; not tested.', notes: [],
    edits: (c) => [{ kind: 'json', path: join(home(), '.codeium', 'windsurf', 'mcp_config.json'), set: mcpServer({ serverUrl: `${c.url}/mcp`, headers: bearer(c) }) }],
  },
  {
    id: 'gemini-cli', name: 'Gemini CLI', priority: false, protocol: null,
    evidence: 'MCP config from documentation; not tested.', notes: [],
    edits: (c) => [{ kind: 'json', path: join(home(), '.gemini', 'settings.json'), set: mcpServer({ httpUrl: `${c.url}/mcp`, headers: bearer(c) }) }],
  },
  ...(['GitHub Copilot', 'OpenCode', 'Cline', 'Roo Code', 'Continue', 'Aider'] as const).map((name): Profile => ({
    id: name.toLowerCase().replace(/ /g, '-'),
    name,
    priority: false,
    protocol: null,
    evidence: 'Manual setup only; not tested.',
    notes: [],
    manual: ({ url }) => [
      `OpenAI-compatible base URL: ${url}/v1`,
      `MCP (Streamable HTTP): ${url}/mcp`,
      'Authenticate both with a gateway token as a Bearer token.',
    ],
  })),
];

export function profile(id: string): Profile {
  const p = PROFILES.find((x) => x.id === id);
  if (!p) throw Object.assign(new Error(`unknown agent "${id}". Known: ${PROFILES.map((x) => x.id).join(', ')}`), { status: 404 });
  return p;
}
