# Coding agents

`gateway wire <agent> [--model provider/model|route] [--dry-run]`, `gateway unwire <agent>`, or the Agents screen. Files are backed up (`*.neverdark-backup`), only Neverdark entries are changed, and unwire restores previous values. The gateway must be running.

## Verification status (2026-12-31)

| Agent | Models | MCP | What was actually checked |
|---|---|---|---|
| Claude Code | Messages | HTTP | **2.1.358 on Linux**: tool call → local execution → result → continuation. Model side scripted. |
| OpenAI Codex | Responses | HTTP | **CLI 0.180.0 on Linux**: same cycle. Model side scripted. |
| Claude Desktop | manual (below) | stdio | The written command serves `tools/list`/`tools/call` to the MCP SDK client. **Not run inside Claude Desktop.** |
| Grok Build | Chat | HTTP | Config written from docs. Not run. |
| Antigravity | not supported by Antigravity | HTTP | Config written from docs. Not run. |
| Jael | unknown | unknown | **No public documentation found.** Manual endpoints only. |
| Cursor, Windsurf, Gemini CLI | manual | HTTP | Config written from docs. Not run. |
| GitHub Copilot, OpenCode, Cline, Roo Code, Continue, Aider | manual | manual | Not run. |

The gateway never executes an agent's local tools.

## Claude Desktop
`gateway wire claude-desktop`, then quit and reopen. Windows file: `%APPDATA%\Claude\claude_desktop_config.json`; virtualised copies of the Store build are updated too when present.
For models: Help → Troubleshooting → Enable Developer Mode, then Developer → Configure Third-Party Inference → Gateway; base URL `http://127.0.0.1:8787` (no `/v1`), key from `gateway token create claude-desktop-models`. Add aliases for the model names the app requests.

## Claude Code
`gateway wire claude-code --model <target>` sets `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and the model variables in `~/.claude/settings.json`, and an MCP entry in `~/.claude.json`.

## Codex
`gateway wire codex --model <target>`, then `codex --profile neverdark`. Writes a provider and MCP server to `~/.codex/config.toml` and the profile to `neverdark.config.toml`. Hosted tools such as web search are unavailable on non-OpenAI providers.

## Grok Build
`gateway wire grok-build --model <target>` writes `[model.neverdark]` and `[mcp_servers.neverdark]` to `~/.grok/config.toml`.

## Antigravity
`gateway wire antigravity` writes `~/.gemini/config/mcp_config.json`.

## Jael
`gateway wire jael` prints the endpoints. Automatic setup needs Jael's documentation.
