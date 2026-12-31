# HANDOVER — Neverdark Gateway

**Read this file first. Then continue from the state it records instead of re-auditing the repository.**

This is the permanent continuity record for Neverdark Gateway. It is maintained by every developer who works on the
project, is committed together with the work it describes, and must be updated whenever the state below changes. Every
statement here was observed in this repository or in a running instance; where something could not be verified, the
document says so rather than implying coverage.

**How to use it**

1. Read §2–§5 for the state and §9 for the exact starting point.
2. Check the recorded branch and commit SHA against `git log` and the pull request.
3. Re-verify only what is stale, contradicted by the code, or essential to your task.
4. Update this file as you work — do not save it for the end of your assignment (§10).
5. Never force-push, rewrite shared history, delete branches or discard work without the owner's explicit approval.

---

## 1. Project identity and objectives

**Neverdark Gateway** is a self-hosted, local-first AI control plane. It sits between a user's tools and their model
providers, exposes the API shapes those tools already speak, and decides which provider actually serves each request.

- **Product vision:** one gateway for every provider, model and coding agent — unified routing, failover, cost accounting
  and an audit trail, running on the operator's own machine with no hosted control plane.
- **Users:** developers and operators running coding agents (Jael, Claude Code, Codex CLI, Cursor, Continue, Cline) and
  SDKs against many providers at once.
- **Shape:** single-user, local-first. Node.js 20.11+, Fastify API + SQLite on the server, React 18 + Vite + Tailwind v4
  on the web, both npm workspaces in one repository.

**Non-negotiable requirements** (also enforced in `AGENTS.md`, which governs code changes):

- **No fabricated capability.** Anything not implemented must not appear as a control in the UI or as a claim in the
  README. It belongs under "Scope and limits".
- **Message content is never persisted.** `requests` rows store metadata only.
- **Credentials never leave the server.** Provider keys are AES-256-GCM encrypted and exposed only as a masked hint.
- **Prices are estimates**, labelled as such everywhere they appear.
- **An unknown price is not a zero price.** Unpriced usage is recorded as `unpriced`, never as `$0` (§5.2).
- **The gateway's request path is client-neutral.** No branch, field or wording specific to any named client.

### Relationship with Jael

Jael is a **separate AI coding agent application**, developed independently of this repository and not included in it.
The gateway does not embed, host or reimplement Jael. The relationship is one-directional: Jael (like any client) can route
its model traffic through the gateway instead of holding provider credentials of its own, using the same base URL + gateway
key contract every other client uses.

Jael is flagged `flagship` in the client registry for ordering and emphasis only — it goes through exactly the same
contract as everything else. **Jael's actual integration is unverified** (§3.7): no Jael build has ever been run against
this gateway, so no environment variables, endpoints, credential format or model-routing mechanism are claimed for it.

---

## 2. Repository and Git state

| Item | Value |
| --- | --- |
| Repository | <https://github.com/osteltv/neverdark-gateway/> |
| Authoritative development branch | **`repository-audit`** (this branch) |
| Latest verified application commit | **`761927b`** — `feat(windows): package the gateway as a Windows installer with a full-height resizable sidebar` (application, packaging and the built installer), plus the settings/theme/onboarding phase recorded in §4.6 on top of `84ac8ba`. The commit that carries §4.6 is the one containing this text: `git log -1 -- HANDOVER.md` is authoritative for it, because the document is committed together with the work it describes. |
| Handover commit | **`984f490`** — `docs: rewrite HANDOVER.md as the permanent continuity record`, pushed to `origin/repository-audit` and verified there (`git rev-list --count origin/repository-audit...HEAD` = 0). Later commits, including this phase, sit above it; `git log -1 -- HANDOVER.md` is authoritative for the newest one. |
| `main` | `7afc891` *Add initial Neverdark Gateway App README* — **README only, no application code** |
| Consolidation status | Pull request **#1** (`repository-audit` → `main`) is **open and mergeable**, with no reviews, no review threads and **no CI** (the repository has no GitHub Actions workflows). It has **not been merged**, so `main` still contains no application. |
| Unpushed changes | None at the time of writing; every commit of this phase was pushed to `origin/repository-audit`. |
| Delivery | One artifact exists: the Windows acceptance installer in `releases/windows/`, built from `761927b` (§8). It predates §4.6, so it does **not** contain the settings centre, the light theme or the setup checklist until it is rebuilt. No release or tag was published. |

This document is committed on top of the application commit above, so the SHA of the document commit differs from it;
`git log -1 -- HANDOVER.md` shows the newest handover commit, and the application state it describes is `761927b` plus any
later commits on the branch.

### 2.1 Branch inventory

| Branch | Tip | What it contains |
| --- | --- | --- |
| `main` | `7afc891` | One commit: the README. No application code. |
| `initial-project-setup` | `7470c9d` | The full gateway in four commits: `d0e81ab` gateway with multi-dialect routing, `99cf299` administrator account and password reset, `8380144` Jael agent manifest with agent-scoped keys, `7470c9d` a refactor that replaced the Jael-specific integration with a client-neutral capability descriptor. |
| `initialize-development-environment` | `d3508ec` | An independent implementation forked from the same README commit: `9a3f5b7` gateway protocols, routing, security, storage and MCP; `17f86e7` MVP with CLI, agent wiring, desktop UI, tests and a Windows build; `d3508ec` a dashboard rebuilt around nine workspaces. It shares no code with `initial-project-setup` (4 commits unique to the latter, 3 unique to this one). |
| `repository-audit` | `761927b` + later docs | The development baseline: `main` plus the `initial-project-setup` code (63 files) with the client registry restored, the unpriced-cost defect fixed (§4.3) and the Windows application build added (§4.5, §8). |

### 2.2 Branch strategy (established — do not re-investigate)

- `initial-project-setup` is the baseline because it is the only branch with a complete, tested application (routing,
  adapters, admin API, UI, tests).
- `initialize-development-environment` is kept as an alternative history and was **not** merged: its two implementations
  cannot be reconciled without discarding one, and the `initial-project-setup` line is the one this work continues.
- Development happens on `repository-audit` and reaches `main` through pull request #1. Do not develop directly on `main`.
- **Consequence of the squash:** this branch's first application commit contains the whole application rather than its four
  original commits, so `git log` here does not show the development history. That history is intact on
  `initial-project-setup`; read it there when you need the reasoning behind a file.

---

## 3. Architecture and implementation

### 3.1 Structure

```
server/src              Fastify + TypeScript API (ESM, run through tsx — no server build step)
  index.ts              bootstrap, CORS, static hosting of web/dist, error handling
  env.ts                runtime configuration, master key loading
  db.ts                 SQLite schema + additive migrations
  crypto.ts             AES-256-GCM secrets, scrypt passwords, gateway key generation
  pricing.ts            reference price table, cost estimation
  routing.ts            alias resolution, strategies, circuit breaker, failover
  types.ts              canonical request/response/stream types
  providers/            openai.ts, anthropic.ts, google.ts, http.ts (SSE, errors, timeouts), index.ts (store, presets, sync)
  gateway/              openai.ts, anthropic.ts (ingress dialects), auth.ts (key auth, budgets, logging),
                        abort.ts, capabilities.ts (client-neutral descriptor)
  clients/registry.ts   known clients, verification status, configuration
  admin/                auth, providers, observability, playground, mcp, clients, system
  scripts/admin.ts      operator CLI for the administrator account
  mcp.ts                MCP Streamable HTTP client (initialize + tools/list)
web/src                 React 18 + Vite + Tailwind v4 SPA
  components/           design system (ui.tsx), shell, charts
  pages/                Overview, Playground, Providers, Routes, Requests, Keys, MCP, Clients, Settings
  lib/                  typed API client, formatters, shared types
server/test/            vitest suites (§6)
```

The layering is deliberate: ingress dialects never talk to providers directly, and providers never know about routing.
Adding a provider means implementing one `Adapter` interface (`chat`, `stream`, `listModels`, `probe`); adding an ingress
dialect means translating to and from the canonical types in `server/src/types.ts`.

### 3.2 Public API surface

| Endpoint | Shape |
| --- | --- |
| `POST /v1/chat/completions` | OpenAI Chat Completions (stream + non-stream, tool calls) |
| `POST /v1/messages` | Anthropic Messages (stream + non-stream, tool use) |
| `POST /v1/messages/count_tokens` | Anthropic token estimate |
| `GET /v1/models` | OpenAI model list |
| `GET /v1/gateway/capabilities` | Client-neutral capability descriptor: supported endpoints, models with `priced`, limits, contract version `1` |
| `GET /api/health` | Liveness + version (unauthenticated) |

Admin API (all cookie-session + CSRF protected except where noted): `/api/auth/*` (session, setup, login, logout,
password, `POST /api/auth/sessions/revoke-others`), `/api/presets`, `/api/providers*` (CRUD, test, sync, models),
`/api/models/:id`, `/api/routes*`, `/api/playground/chat`, `/api/keys*` (CRUD, reset-spend), `/api/requests*`,
`/api/stats/overview`, `/api/mcp*`, `/api/clients` and `/api/clients/:id/provision|DELETE`, `/api/system/*`.

System endpoints added in §4.6 (all admin + CSRF where they mutate):

| Endpoint | Shape |
| --- | --- |
| `GET /api/system/info` | Version, uptime, base URL, counts (incl. active sessions), endpoints, circuits, runtime (host, port, data dir, db path, sizes, node), settings, backup totals |
| `GET /api/system/settings` | Stored settings plus the validation limits the UI shows |
| `PATCH /api/system/settings` | Partial update (`baseUrl`, `requestLogging`, `retentionDays`, `sessionTtlHours`, `defaultKeyBudgetUsd`, `onboardingDismissed`); rejects the whole update on the first invalid field and returns how many rows a shorter retention pruned |
| `GET /api/system/diagnostics` | Node/platform, uptime, database and data-directory paths and sizes, counts, circuits, the ten most recent failed requests, settings |
| `GET /api/system/onboarding` | Six steps derived from stored state (`done`, `count`, `at`, `note`), completion totals, dismissal flag, username |
| `GET /api/system/backups` · `POST /api/system/backups` | List backups; create one through SQLite's online backup API |
| `GET /api/system/backups/:name` · `DELETE /api/system/backups/:name` | Download as `application/vnd.sqlite3`; delete. Names are matched against `^neverdark-[0-9A-Za-z-]+\.db$`, so a traversal attempt answers 404 |

### 3.3 Database schema and migrations

SQLite via `better-sqlite3`, one file at `NDG_DATA_DIR/neverdark.db` (default `./data`), WAL mode, foreign keys on.
Tables: `admins`, `sessions`, `providers`, `models`, `routes`, `api_keys`, `requests`, `mcp_servers`, `settings`.

Migrations are **additive only**, applied at startup by `addColumnIfMissing()` in `server/src/db.ts`, so an existing
database keeps its data:

- `api_keys.client` (`TEXT`) — the registry id of the client that owns the key.
- `models.priced` (`INTEGER NOT NULL DEFAULT 1`) — `0` means no price is configured; usage cannot be costed.
- `requests.unpriced` (`INTEGER NOT NULL DEFAULT 0`) — `1` means the request's cost is unknown, not zero.
- `providers.last_test_at` (`INTEGER`), `providers.last_test_ok` (`INTEGER`), `providers.last_test_error` (`TEXT`) — the
  result of the last explicit connection test, so "is this provider reachable?" is answered by evidence that survives a
  restart. `NULL` means never tested.

Operator settings live in the existing `settings` key/value table (`publicBaseUrl`, `requestLogging`, `retentionDays`,
`sessionTtlHours`, `defaultKeyBudgetUsd`, `onboardingDismissed`). Missing keys mean "behave as before", so an existing
database needs no migration.

There is no migration framework and no down-migrations; add a new `addColumnIfMissing()` call for each new column and give
it a default that is correct for existing rows.

### 3.4 Authentication and security

- Provider credentials and MCP headers encrypted at rest with AES-256-GCM; master key at `data/master.key` (mode `0600`)
  or from `NDG_MASTER_KEY`. The key must travel with the database or stored credentials cannot be decrypted.
- Administrator password: scrypt hash, single account, login throttled after five failures.
- Admin sessions: `HttpOnly`, `SameSite=Lax` cookie; every state-changing admin request additionally requires a
  double-submit CSRF token.
- Gateway keys (`ndg_…`) stored only as a SHA-256 hash, plaintext shown exactly once, individually revocable, optional USD
  budget (`402 budget_exceeded`).
- CORS restricted to local origins plus the Base44 sandbox preview domain when running inside the preview.
- Message content is never persisted.

### 3.5 Provider and model integration

Three adapter families, each speaking the provider's native protocol: **OpenAI-compatible** (OpenAI, xAI, DeepSeek, Groq,
Mistral, OpenRouter, Together-style, Ollama, LM Studio, custom base URL), **Anthropic** (`/v1/messages`, `tool_use` /
`tool_result`, `input_json_delta`), **Google Gemini** (`generateContent`, `functionCall`). Model catalogues are discovered
from the provider and can be refreshed or edited by hand; per-model input/output prices drive the spend estimate.

Routing: a request names a route alias (`fast`), a provider-qualified model (`anthropic/claude-sonnet-4`), or a bare model
id. Strategies: `priority`, `cheapest` (30% input / 70% output blended price), `fastest` (7-day observed latency),
`balanced` (weighted cost + latency, penalised by failure rate). Retries on transport errors, `408`, `429`, `5xx`, never on
a genuine upstream `4xx`; three consecutive failures open a 30-second circuit breaker for that target. Every attempt is
stored on the request row, so the decision is explainable after the fact.

### 3.6 Client integration (registry, keys, attribution)

`server/src/clients/registry.ts` is the single source of known clients, each with an honest status: `tested` (exercised by
this repository's tests), `documented` (configuration from the client's own documentation, not run here), `unverified`
(declared, no verified configuration — such a client must carry `body: null` and `connect: null`).

A client **owns** its key through `api_keys.client` (the registry id). `POST /api/clients/:id/provision` creates or rotates
it, `DELETE /api/clients/:id` revokes it, and the Clients screen aggregates that client's usage from the request log.
`requests.client` is a name guessed from the user agent and is exposed as `clientLabel` ("Observed client") — it is never
key ownership. The gateway's request path stays client-neutral; `gateway/capabilities.ts` contains no client-specific
branch or wording.

### 3.7 Jael integration — actual verification status

| Aspect | Status |
| --- | --- |
| Registry entry | Present, `flagship: true`, `status: "unverified"`, `body: null`, `connect: null` |
| Configuration claimed | None. The entry states that no environment variables, endpoints, credential format or routing mechanism are known |
| Gateway-side readiness | A Jael key can be provisioned and reads `GET /v1/gateway/capabilities` correctly (verified, §6) |
| Tested against a real Jael build | **Never.** Requires the Jael application itself, which is not in this repository |

Do not invent Jael configuration to make the screen look complete. When a Jael build is available, run it against the
gateway, record what actually works here, and only then change `status` and fill `connect` / `body`.

### 3.8 Build, packaging and deployment

- Development: `npm run dev` (API `:8787`, Vite UI `:3000` proxying `/api` and `/v1` to `NDG_API_TARGET`).
- Production-style single process: `npm run build` (builds `web/dist`), then `PORT=3000 npm start` — one origin serves the
  built UI and the API. The server itself is not compiled; it runs through `tsx`.
- **Windows application build (added 2026-12-31).** `releases/windows/Neverdark-Gateway-Setup-0.1.0.exe` is a per-user
  NSIS installer containing a bundled Node 22.24.0 runtime (`node.exe`), the server bundled into one ESM file, the built
  `web/dist`, the Windows `better-sqlite3` binary and a small Go launcher. There is no development server and no `npm`
  inside the installed application: one process serves the API and the UI.
  - `packaging/windows/stage.sh` (runs in the dev container) builds the UI, bundles the server with esbuild
    (`--format=esm --external:better-sqlite3`, plus a `createRequire` banner because Fastify's CommonJS internals use
    dynamic `require`), downloads the Node runtime and the `better-sqlite3` win32-x64 prebuild for the matching ABI, and
    stages `node.exe`, `app/server/index.mjs`, `app/web/dist`, `app/node_modules/{better-sqlite3,bindings,file-uri-to-path}`.
  - `packaging/windows/build-installer.sh` (host, Docker only) builds `packaging/windows/launcher` (Go 1.20, console
    subsystem), generates `packaging/windows/icon` (`icon.ico`), and runs `makensis` on `packaging/windows/installer.nsi`.
    Go 1.20 is deliberate: newer Go runtimes require `bcryptprimitives.dll`, which older Windows installations and Wine
    lack.
  - The launcher resolves its install directory from its own path, sets `NDG_DATA_DIR=%APPDATA%\Neverdark Gateway\data`
    and `NDG_WEB_DIST=<install>\app\web\dist`, binds `127.0.0.1` on 8787 (or the next free port up to 8797), waits for
    `/api/health`, then opens the browser. Re-launching while a gateway is already answering reuses it instead of starting
    a second one.
  - The uninstaller removes program files, shortcuts and registry entries; it asks before deleting `%APPDATA%\Neverdark
    Gateway` and keeps the data by default.
  - `NDG_WEB_DIST` was added to `server/src/env.ts` for this layout; unset, the server keeps resolving `web/dist` relative
    to its own source, so development behaviour is unchanged.
- No container image, portable package, code signing or release pipeline exists in this repository. There is no GitHub
  Actions workflow, so nothing runs on push or pull request. The installer is unsigned, so Windows SmartScreen will warn
  on first run.
- Deployment is manual and self-hosted: copy the checkout, `npm install`, `npm run build`, run `npm start` under the
  operator's own process manager. State lives entirely in `NDG_DATA_DIR`; back that directory up, master key included.

---

## 4. Completed work

### 4.1 Baseline materialised (`194e3ce`)

The `initial-project-setup` application (63 files) was brought onto this branch on top of `main`, so the branch is a
complete, runnable gateway. Evidence: `npm test` and `npm run typecheck` pass on the branch.

### 4.2 Client-scoped functionality restored (`194e3ce`)

Commit `8380144` on `initial-project-setup` introduced Jael as a first-class agent (manifest, agent-scoped keys, sign-in
options). Commit `7470c9d` removed the client-specific integration in favour of a generic capability descriptor —
correctly, since the gateway must not branch on a client — but it also removed the ability to bind a key to a client,
which is what makes per-client usage and budgets possible. The Agents page was left behind as a free-text label, so
attribution fell back to a guess from the `User-Agent` header.

Repair: `server/src/clients/registry.ts`, `server/src/admin/clients.ts`, `web/src/pages/Clients.tsx`,
`server/test/clients.test.ts`; `api_keys.client` column; `requests.client` exposed as `clientLabel`; the old Agents page
and its admin route removed; `/agents` redirected to `/clients`.

### 4.3 Cost integrity fixed (`724f465`)

**Observed before the fix**, against a mock upstream: a model absent from the reference price table was stored with price
`0`, a request through it recorded `costUsd: 0`, and a key with a `$0.01` budget accepted 6,000 tokens of upstream usage
and still reported `$0` spend. Paid usage could be silently unbudgeted.

Repair:

- `models.priced` distinguishes "no price configured" from "genuinely free"; a discovered model with neither an explicit
  price nor a reference price is stored `priced = 0`.
- `requests.unpriced` marks a request whose cost is unknown; its `cost_usd` stays `0` but is never presented as a
  measurement — the request log shows `unpriced`, the provider screen says "no price set".
- `requirePriceableTargets()` in `server/src/gateway/auth.ts` drops unpriced targets for a key that carries a spend budget
  and, when nothing priceable is left, answers `402 unpriced_model` with the model name and the remedy. Keys without a
  budget are unaffected.
- `updateModelPricing()` sets `priced = 1`: an operator setting the prices — even to `0` for a model that really is free —
  is what makes a model priceable.
- The capability descriptor reports `priced` per model and states the rule in its `limits`.

### 4.4 Documentation

`README.md` states the cost policy, the client model and the verification-status rules; `AGENTS.md` records the
conventions; this file records the continuity state.

### 4.5 Windows acceptance build (2026-12-31)

Built on `repository-audit` from the commit recorded in §8. The application itself did not need new features to be
packaged; the changes were:

- `web/src/components/Shell.tsx`: the sidebar is a full-height column (top to bottom of the window, footer pinned to the
  bottom instead of hanging under the navigation) and its width is draggable between 200 and 420 px, persisted in
  `localStorage` under `ndg.sidebarWidth`, reset by double-clicking the divider.
- `server/src/env.ts`: `NDG_WEB_DIST` override so a packaged build can serve the UI from its own layout.
- `packaging/windows/`: launcher (Go), icon generator (Go), NSIS script, install-directory `README.txt`, and the two build
  scripts.
- `releases/windows/`: the built installer and its `SHA256SUMS.txt`.

No mock provider, placeholder data or dead control was added: the installed application starts with no provider, no
model and no route, and says so.

---

## 5. Testing and verification

### 5.1 Commands

```bash
npm install
npm test           # vitest: unit + full end-to-end suite against a mock upstream
npm run typecheck  # tsc --noEmit for server and web
npm run dev        # API :8787, UI :3000
```

Run them from the repository root. In the Base44 sandbox the host has no language runtimes — run them inside the app's
container (`docker compose ... exec -T <service> …`, or the running dev container).

### 5.2 Current results (observed 2026-12-31, re-run on the Windows build commit)

| Check | Result |
| --- | --- |
| `npm test` | **4 files, 36 tests passed** (`clients` 8, `gateway` 20, `admin-account` 7, `admin-cli-create` 1). |
| `npm run typecheck` | Clean for `server` and `web`. |
| CI | None configured — the repository has no GitHub Actions workflows, so nothing runs automatically. The results above are from a manual run. |

### 5.3 Behavioural checks performed against a running instance

| Check | Result |
| --- | --- |
| First-run UI | A fresh `NDG_DATA_DIR` served **Create your administrator account** on port 3000; submitting the form signed in and opened the dashboard. |
| Recovery CLI | `npm run admin:reset -w server -- --username operator --password …` replaced the password; the old password then returned `401`, the old session cookie reported `authenticated: false`, admin routes returned `401`, and the new password signed in. |
| Jael-scoped key | `POST /api/clients/jael/provision` returned a key; `GET /v1/gateway/capabilities` with it answered `200`, `object: gateway.capabilities`, `contractVersion: "1"`, `key.client: "jael"`, `key.name: "Jael key"`, and reported the unpriced model as `priced: false`. |
| Usage logging | A chat completion through that key returned `200` with 1,000 prompt and 1,000 completion tokens; the request log recorded the same tokens against key "Jael key". |
| Cost integrity | The same completion was logged `unpriced: true, costUsd: 0`; a key with a `$5` budget was refused `402 unpriced_model`; after setting the model's prices it succeeded and the log recorded `costUsd: 0.01`, `unpriced: false`, with key spend `$0.01`. |
| UI labels | Request log shows `unpriced` in the cost column and "unpriced — no price set" in the detail drawer; the provider model list shows "no price set — usage is recorded as unpriced" while a priced model still shows its per-1M prices. |

### 5.4 Mocked versus real

- **Mocked:** the end-to-end suite (`server/test/gateway.test.ts`) boots the real Fastify app on an ephemeral port with
  `NDG_DATA_DIR` in a temp directory and drives it over HTTP against a mock upstream that implements the provider
  protocols. All routing, dialect translation, failover, budget and cost assertions run against that mock.
- **Real:** only the HTTP surface, storage, crypto, admin session handling and the operator CLI — everything inside this
  repository. No live vendor API has been called, and no live Jael build has been run.
- **Unverified areas:** live vendor accounts; any Jael behaviour; streaming usage from upstreams that never send a usage
  block; MCP against a real remote server (the client implements the handshake, but no external server is part of the
  test suite).

### 5.5 Windows packaged build — what was actually exercised

The build host is Linux, so the packaged application was run on the real Windows binaries through Wine (Windows 10
emulation), not on Windows. Every row below was executed against the payload extracted from the delivered installer.

| Check | Result |
| --- | --- |
| Installer contents | `7z x` of the delivered `.exe` lists `node.exe`, `neverdark-gateway.exe`, `icon.ico`, `README.txt`, `Uninstall.exe`, `app/server/index.mjs`, `app/web/dist/{index.html,assets/*}`, `app/node_modules/better-sqlite3/build/Release/better_sqlite3.node`, `bindings`, `file-uri-to-path`. |
| Windows runtime + native module | `node.exe` (win-x64) loaded the bundled server and created `neverdark.db`, `master.key` and the WAL files with the Windows `better_sqlite3.node` — the ABI-matched prebuild works. |
| Launcher | `neverdark-gateway.exe` resolved its install directory, created `%APPDATA%\Neverdark Gateway\data`, chose 8787, started the bundled `node.exe`, polled `/api/health` and printed "Ready" with the browser step. |
| API and UI from one process | `GET /api/health` → `{"ok":true,"version":"0.1.0"}`; `GET /` → `200 text/html`; `GET /api/auth/session` → `setupRequired: true` on a fresh data directory. |
| Administrator setup | `POST /api/auth/setup` on the packaged build created the account; the session then reported `authenticated: true`. |
| Persistence across restart | Stopping the launcher and starting it again kept the same data directory: `setupRequired: false`, the same credentials logged in, `/api/system/info` answered with the stored state. |
| Data kept across a new installation | The delivered installer's payload, extracted to a fresh directory but pointed at the existing `%APPDATA%` data, started with the account already present and the old credentials working. |
| Provider connectivity | **Not exercised.** No provider credential exists in this environment, so no upstream call was made from the packaged build. The mock-upstream coverage in §5.4 is unchanged and is not a live test. |

Not verifiable here, and therefore still open (see §6): running the NSIS wizard itself, shortcut creation, SmartScreen and
antivirus behaviour, the uninstaller's registry/shortcut removal and its data question, and anything that depends on a
real Windows kernel rather than Wine.

---

## 6. Outstanding work

Prioritised. Nothing here is started unless it says so.

1. **Windows acceptance run** — install `releases/windows/Neverdark-Gateway-Setup-0.1.0.exe` on a Windows 10/11 machine and
   confirm the checks that Wine could not cover (§5.5): the wizard, the Start menu/desktop shortcuts, first-run setup in
   the browser, a restart, an upgrade over the previous version, and the uninstaller's removal of files, shortcuts and
   registry entries while keeping `%APPDATA%\Neverdark Gateway` unless asked. Code signing is not configured, so expect a
   SmartScreen warning.
2. **Merge pull request #1** so `main` stops being README-only. It is open and mergeable; it needs the owner's merge, not
   more code.
3. **Verify the Jael integration for real** — needs the Jael application. Run it against a provisioned key, record the
   exact configuration that works in `server/src/clients/registry.ts`, and only then move its status off `unverified`.
4. **CI is absent.** No workflow runs tests or typecheck on push, so a regression is only caught manually. Adding a
   workflow is unstarted work and would be the first real guard on this branch.
5. **Streaming usage gaps** — upstreams that never send a usage block record zero tokens and therefore zero cost. A
   property of those servers; document rather than guess.
6. **Unpriced cloud models cannot be budgeted** — they are refused for budgeted keys instead of being undercounted;
   giving them a price is the operator's job.
7. **No live provider call has been made from the packaged build** (§5.5) — it needs a real provider credential.
8. **`initialize-development-environment`** remains an unmerged alternative implementation. Do not delete it without the
   owner's approval; do not try to reconcile it into this branch.

Known defects: none recorded beyond the items above. There is no known failing test.

---

## 7. Important decisions

| Decision | Why |
| --- | --- |
| `initial-project-setup` is the baseline, not `initialize-development-environment` | Only it has a complete tested application (routing, adapters, admin API, UI, tests). The other branch's two implementations cannot be reconciled without discarding one. |
| The gateway stays client-neutral; clients are described by a registry, not by gateway branches | A client-specific request path cannot scale to many clients and leaks product assumptions into routing. Jael is `flagship` for ordering only. |
| A client **owns** its key (`api_keys.client`); the user-agent guess is only `clientLabel` | Attribution and budgets must be based on who actually holds the key, not on a spoofable header. |
| No fabricated client configuration: `unverified` clients carry `body: null`, `connect: null` | Shipping invented configuration is worse than admitting it is unknown; it produces broken setups that look supported. |
| Unknown price ≠ zero price; budgeted keys refuse unpriced models (`402 unpriced_model`) | The pre-fix behaviour let paid usage pass uncounted against a budget, which is a silent cost leak. |
| No seeded administrator, ever | First-run setup claims the account; shell access (`npm run admin:reset -w server`) is the only recovery path. Default credentials would be a backdoor. |
| Message content is never stored | Privacy by construction; the audit trail is metadata only. |
| Rejected: rewriting the gateway around a specific client (Jael) | Reverses the client-neutral constraint and couples the product to one integration whose configuration is not even verified. |
| Rejected: treating a missing price as free | The defect fixed in `724f465`; do not reintroduce a `0` default anywhere in the cost path. |

Constraints that must not be reversed: the no-fabrication rule, metadata-only logging, encrypted credentials with masked
hints only, client-neutral request path, unknown-price handling, and the single-administrator model.

---

## 8. Delivery record

| Item | Value |
| --- | --- |
| Version | `0.1.0` (`package.json`, both workspaces) |
| Milestone | Windows acceptance build of the consolidated gateway (backend + built UI + bundled runtime + installer) |
| Branch | `repository-audit` |
| Build commit SHA | `761927b36b690ed1ba1b1d03a481dbab3832984a` (`761927b`) on `repository-audit` — the commit that contains the application, packaging and installer changes this artifact was built from |
| Artifact | `releases/windows/Neverdark-Gateway-Setup-0.1.0.exe` |
| Artifact size | 25,462,262 bytes (24.3 MiB) |
| SHA-256 | `02fd16c20791547e26f93b95fba28ec2aab9113ef6d57ee1649fbaf0f9fd98ed` |
| Contents | Bundled Node 22.24.0 (`node.exe`), launcher (`neverdark-gateway.exe`), server bundle (`app/server/index.mjs`), built UI (`app/web/dist`), Windows `better-sqlite3` binary and its two runtime packages, `icon.ico`, `README.txt`, `Uninstall.exe` |
| Install location | `%LOCALAPPDATA%\Programs\Neverdark Gateway` (per-user, no administrator rights) |
| Data location | `%APPDATA%\Neverdark Gateway\data` — kept across restarts, upgrades and uninstallation unless the user answers Yes |
| Build inputs | Web UI built from this branch, server bundled with esbuild from `server/src/index.ts`, `better-sqlite3` 11.10.0 win32-x64 prebuild for Node ABI 127 |
| Verified here | §5.2 (tests, typecheck), §5.5 (installer contents and the packaged application running on the real Windows binaries under Wine) |
| Not verified here | The Windows installer wizard, shortcuts, SmartScreen/antivirus behaviour, the uninstaller's removal and data question, and any live provider call — see §5.5 and §6 item 1 |
| Delivery location | GitHub branch `repository-audit` and pull request #1; nothing was merged into `main` and no release or tag was created |

Do not claim a release or a Windows-verified installation until the acceptance run in §6 item 1 has been performed and
recorded here. The artifact above exists and was exercised as described; that is not the same as a tested Windows
installation.

---

## 9. Next developer instructions

**Exact starting point:** branch `repository-audit` at the build commit recorded in §8, pull request #1 open against `main`.

1. `npm install && npm test && npm run typecheck` — confirm 36 tests pass and typecheck is clean before changing anything.
   If the counts differ, the branch has moved; trust the run, not this table.
2. Confirm the branch tip and that PR #1 is still the consolidation path.
3. **Immediate next task:** the owner's Windows acceptance run (§6 item 1). After that, the highest-value unstarted work is
   item 4 in §6 (no CI); merging PR #1 (item 2) and the Jael verification (item 3) need the owner and the Jael
   application respectively.
4. Repackaging after a code change: `packaging/windows/stage.sh`, copy `/tmp/ndg-win-stage` out of the container, then
   `packaging/windows/build-installer.sh`. Record the new size and SHA-256 in §8 — the old numbers are stale the moment the
   artifact changes.
5. Before touching the cost path, read `server/src/gateway/auth.ts`, `server/src/pricing.ts`,
   `server/src/providers/index.ts` and `AGENTS.md`; the unknown-price rule is a constraint, not a preference.
6. Before touching clients, read `server/src/clients/registry.ts`, `server/src/admin/clients.ts` and
   `server/src/gateway/capabilities.ts`; keep the request path client-neutral.
7. Add tests in `server/test/` — `gateway.test.ts` for anything on the request path, `clients.test.ts` for client
   ownership, `admin-account.test.ts` / `admin-cli-create.test.ts` for the administrator.
8. **Preserve:** the layering (ingress → canonical types → routing → adapters), the additive migration style, the
   single-administrator model, metadata-only logging, and every rule in §7.
9. **Verify before you claim:** run the suite and typecheck, and exercise any UI change in a running instance. There is no
   browser test harness; UI changes are verified by using the app. Use a throwaway `NDG_DATA_DIR` when you need a signed-in
   session, so the real gateway stays unclaimed.
10. **Update this file before you finish** (§10), then commit and push it with your work.

---

## 10. Maintaining this document

Update `HANDOVER.md` whenever you: implement or change functionality; change architecture, an API, the database schema or
an integration; change security or authentication behaviour; add or remove a dependency; add or change tests; find a
significant defect or limitation; make an engineering or product decision; change the development branch; prepare a
delivery; or change priorities.

Rules:

- Update the existing sections in place. Do not create a second handover file.
- Keep §2 accurate: the branch, the latest verified commit SHA, `main`'s state and the consolidation status are the first
  things the next developer checks.
- Keep §5 honest: exact counts and results from a run you actually performed, and a clear line between mocked and real
  verification.
- Commit the handover with the work it describes and push it; never leave it only in a workspace.
- State plainly what is not verified rather than implying coverage.

---

## 11. Where things live

| Concern | File |
| --- | --- |
| Schema and additive migrations | `server/src/db.ts` |
| Reference prices and cost estimation | `server/src/pricing.ts` |
| Model rows, discovery, `priced` flag | `server/src/providers/index.ts` |
| Key auth, budget refusal, request logging | `server/src/gateway/auth.ts` |
| Alias resolution, strategy, circuit breaking | `server/src/routing.ts` |
| Capability descriptor | `server/src/gateway/capabilities.ts` |
| Client registry | `server/src/clients/registry.ts` |
| Client keys and usage | `server/src/admin/clients.ts` |
| Administrator account and CLI | `server/src/admin/auth.ts`, `server/src/scripts/admin.ts` |
| UI design system | `web/src/components/ui.tsx` |
| App shell, sidebar width persistence | `web/src/components/Shell.tsx` |
| Windows packaging scripts | `packaging/windows/stage.sh`, `packaging/windows/build-installer.sh` |
| Windows launcher (Go) | `packaging/windows/launcher/main.go` |
| Installer script and icon generator | `packaging/windows/installer.nsi`, `packaging/windows/icon/main.go` |
| Built installer and checksum | `releases/windows/` |
| Repository conventions | `AGENTS.md` |
| Product description and scope | `README.md` |
