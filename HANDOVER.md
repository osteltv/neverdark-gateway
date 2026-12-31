# Neverdark Gateway — Handover

Read this first, and check it against the repository before continuing.

## Current state (2026-12-31)

- **Objective:** local-first AI gateway and Windows desktop app (product mandate from the owner). Two standing rules:
  1. **No mock logos or mock data** in the product: show only real state, "Unknown" for unknown values, designed empty states, no dead controls, official logos (with recorded source) or plain text, no Neverdark logo until the owner supplies one, test doubles only in tests, and a build check that keeps fixtures out of production.
  2. **Keep this file current** after every meaningful step.
- **Branch:** `initialize-development-environment` (from `main` at `7afc891`, which held only `README.md`). Do not push to `main` without the owner's approval.
- **Latest commit:** see `git log -1`; the platform commits this branch.
- **Process note:** this file was added after the first core sources were written, because the handover rule arrived mid-session.

### Completed (written, NOT yet type-checked or tested)
- Protocol codecs: `src/core/protocols/` (Chat Completions, Responses, Anthropic Messages, SSE).
- Config (versioned, validated, migration hook), encrypted vault, redaction, SQLite storage, provider presets and discovery, routing with circuit breaker, inference pipeline, MCP client hub and MCP server.

### In progress
- Audit of the new code against the no-mock-data rule.

### Next steps
1. HTTP server and admin API, agent wiring, CLI.
2. Tests (mock providers under `test/` only), then real checks: Ollama with a small local model, real Claude Code and Codex CLIs.
3. Desktop UI (React), Electron shell, Windows installer, build check for fixtures, docs.

### Blocked / needed from the owner
- **"Jael":** no public product, docs or config format could be found (searched web, npm, PyPI, GitHub). Need the vendor link or install command and where its config lives.
- **Neverdark logo:** not supplied; the app uses the text name.
- **Cloud provider verification:** needs the owner's API keys (and any usage costs need approval).
- **Windows installation testing:** no Windows machine in the development sandbox.

## Verified
Nothing yet. No code has been run.

## Research facts that shape the design (2026-12-31)
- Claude Desktop: local MCP is stdio only (`claude_desktop_config.json`); MSIX installs may read a virtualised path under `%LOCALAPPDATA%` (anthropics/claude-code#26073). Models can use a gateway via "third-party inference" mode, loopback HTTP allowed, `POST /v1/messages` required (claude.com/docs/third-party/claude-desktop/gateway).
- Claude Code: `ANTHROPIC_BASE_URL` (no `/v1`) and `ANTHROPIC_AUTH_TOKEN`, in env or `~/.claude/settings.json`.
- Grok Build: `~/.grok/config.toml`, `[model.<name>]` with `base_url`, `api_backend`, `env_key`/`api_key`; `[mcp_servers.<name>]` (docs.grok.com/build/settings).
- Antigravity: MCP in `~/.gemini/config/mcp_config.json` (`serverUrl` or `command`). No custom OpenAI/Anthropic model endpoint, so MCP only.

## Key decisions
- **TypeScript on Node 22** (erasable syntax, runs without a build in development), `node:sqlite` (no native modules, so Windows packaging needs no compiler), Electron for the desktop shell, official MCP SDK.
- **Same-protocol requests are forwarded unchanged**; translation happens only across protocols, rejects what it cannot represent and reports what it adapts (`x-neverdark-adaptations`).
- **A `provider/model` request is never substituted.** Fallback applies only to user-defined routes.
- **Unknown price is never zero.** USD budgets block unpriced cloud models unless explicitly allowed.
- **No built-in price table:** prices come from provider listings or user settings.
- **Zero content retention** by default.

## Layout
`src/core` gateway, `src/cli` CLI, `src/desktop` Electron, `ui` React app, `test` tests, `scripts` build, `docs` documentation.

## Run, build, test
Needs Node ≥ 22.18. `npm ci`, `npm run typecheck`, `npm test`, `npm run build`.
In the development sandbox there is no host Node; use a `node:22` container with the repository mounted.
