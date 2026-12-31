# Neverdark Gateway — Handover

Read this first, and check it against the repository before continuing.

## Current state (2026-12-31)

MVP 0.1.0 is built and passes its tests on Linux. It is **not** production-ready: nothing has run on real Windows and no cloud provider has been called.

- **Objective:** local-first AI gateway and Windows desktop app. Standing rules from the owner:
  1. No mock logos or mock data: show only real state ("Unknown" otherwise), designed empty states, no dead controls, official logos with recorded source or plain text, no Neverdark logo until supplied, test doubles only in tests, build check against fixtures.
  2. Keep this file current after every meaningful step.
  3. No pushes to `main`, releases, paid services or production changes without approval.
- **Branch:** `initialize-development-environment` (from `main` at `7afc891`, which held only `README.md`). Latest commit: `git log -1` (the platform commits this branch).

### Completed
Gateway core, admin API, CLI, stdio bridge, agent wiring, React UI, Electron shell, build verification, Windows installer build, docs (`docs/`). Verification results: [docs/testing.md](docs/testing.md). Feature status: [docs/requirements.md](docs/requirements.md).

### Console reinvention (2026-12-31, later session)
The UI was replaced, not restyled: the ten flat card pages are gone. What exists now is documented in [docs/console.md](docs/console.md).
- **Structure:** nine workspaces in three groups (Operate: Control, Topology, Traffic, Routes · Connect: Fleet, Agents, Tools · Govern: Policy, System), real path routing with SPA fallback, a command palette (`Ctrl/⌘ K`) built from live state, a signal bar with the newest request, and an attention queue derived only from real gateway state.
- **New capability:** `GET /api/resolve` (in `src/core/server/admin.ts`) runs the real `plan()` and returns ordered candidates plus every rejection reason; the Routes page exposes it as "Resolve a model name". It contacts no provider.
- **Design system:** ink surfaces, hairline borders, one ember accent; Inter and JetBrains Mono vendored under `ui/public/fonts` (SIL OFL 1.1, licenses included) so the desktop app needs no network. Primitives in `ui/src/ui/kit.tsx`, icons inline SVG, no brand marks.
- **Verified in the running app** (Linux sandbox, real Ollama provider): every workspace renders with real state; a route was created through the form and resolved by the resolver; a real chat completion was served through the gateway and appears in Traffic with its usage; the request inspector, node inspector, palette (open/filter/Escape) and mobile layout (no page overflow, table scrolls in its panel) were exercised. Console errors: none. `npm test` 29/29, core and UI typecheck clean.
- **Known gaps:** no cloud provider has been called; Windows has not run this build; the palette actions are the only keyboard shortcuts so far; the console still has no charts beyond the 7-day sparkline.

### Broken or not working
- Silent install of the setup exe timed out under Wine (cause unknown; the unpacked app works there). Needs a real Windows test.
- Node prints an "SQLite is experimental" warning on CLI commands.

### Next steps
1. Windows: install/upgrade/uninstall, DPAPI, Claude Desktop inside the real app.
2. Cloud providers with the owner's keys; then real agents against real models.
3. Grok Build and Antigravity live tests.
4. Official provider/agent logos after a terms review.
5. Start-with-Windows and tray, auto-update, OpenTelemetry, MCP resources/prompts and OAuth.

### Needed from the owner
- **Jael:** no public product, docs or config format found (web, npm, PyPI, GitHub). Vendor link or install command and config location.
- **Neverdark logo / app icon.**
- **API keys** for cloud providers (usage costs need approval); optionally a code-signing certificate (paid).
- A Windows machine test, or approval for CI with a Windows runner.

## Mock-data audit (2026-12-31)
Found and fixed in code written this session (the repository had no code before):
- `src/core/storage/db.ts` usage totals returned 0 tokens/cost with no data → now `null` ("Unknown").
- `src/core/routing/health.ts` listed never-contacted models as healthy → omitted.
- `src/core/protocols/chat.ts`, `responses.ts` reported zero usage when a provider sent none → omitted.
- `src/core/providers/presets.ts` "custom" preset had an invented URL → empty, user must enter it.
Known limit: the Anthropic response shape requires numeric usage, so missing counts appear as 0 to Anthropic clients (the gateway log still records them as unknown).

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
`src/core` gateway, `src/cli` CLI, `src/desktop` Electron, `ui` React console (`ui/src/shell` frame, `ui/src/pages` workspaces, `ui/src/ui` primitives, `ui/src/lib` formatting and the shared store), `test` tests, `scripts` build, `docs` documentation. The console's structure and design tokens are described in [docs/console.md](docs/console.md).

The served UI is a static build (`dist/ui`); after editing `ui/` run `npm run build:ui` — the gateway serves the new files on the next request, no restart needed. The core (`dist/cli.js`) is a bundle: after editing `src/` run `npm run build:core` and restart the server.

## Run, build, test
Needs Node ≥ 22.18. `npm ci`, `npm run typecheck`, `npm test`, `npm run test:e2e`, `npm run build`, `npm run dist:win`.
UI type check: `npx tsc --noEmit --ignoreConfig --jsx react-jsx --module esnext --moduleResolution bundler --allowImportingTsExtensions --strict --noImplicitAny false --skipLibCheck --target es2023 --lib es2023,dom,dom.iterable --types vite/client ui/src/main.tsx`

### Development sandbox
No host Node. Containers used (recreate if gone):
```
docker run -d --name ndev -v /app:/app -v nd_modules:/app/node_modules -w /app -p 3000:3000 node:22 sleep infinity
docker network create ndnet; docker network connect ndnet ndev
docker run -d --name ndollama --network ndnet -v nd_ollama:/root/.ollama ollama/ollama
docker exec -d -e NEVERDARK_HOME=/tmp/preview -e NEVERDARK_HOST=0.0.0.0 -e NEVERDARK_ALLOWED_HOSTS=".$BASE44_SANDBOX_HOST_DOMAIN,3000-$BASE44_PUBLIC_HOST_SUFFIX" ndev node /app/dist/cli.js start --port 3000
docker exec -e NEVERDARK_HOME=/tmp/preview ndev node /app/dist/cli.js dashboard   # sign-in code
```
Windows installer: run `npm run build`, then `npx electron-builder --win --x64 --publish never` in `electronuserland/builder:wine`.
The two `NEVERDARK_*` overrides exist only for the sandbox preview; unset, the gateway listens on loopback with loopback hosts only. No Base44 environment configuration has been saved (no setup tool was available in this session).
