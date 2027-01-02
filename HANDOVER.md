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

The client registry carries **no ranking flag**: Jael is an ordinary entry with `status: "unverified"`, `body: null` and
`connect: null`, listed with its evidence like every other client, and it goes through exactly the same contract as
everything else. **Jael's actual integration is unverified** (§3.7): no Jael build has ever been run against this gateway,
so no environment variables, endpoints, credential format or model-routing mechanism are claimed for it. Neverdark Gateway
is the product developed in this repository; Jael is a separate project, not its flagship.

---

## 2. Repository and Git state

| Item | Value |
| --- | --- |
| Repository | <https://github.com/osteltv/neverdark-gateway/> |
| Authoritative development branch | **`1-windows-app-packaging-a6a1d89e86`** (this branch). It was fast-forwarded to **`2802599`** — the tip of pull request #2's branch, which carries the whole gateway — so the desktop work continues on the verified baseline rather than on `main`, which holds only the README. |
| Latest verified application commit before this phase | **`2802599`** — `fix(auth): stop the sign-in form pre-filling a username, and record the verified login cause` (application code `cf32ebb` plus the sign-in fix in §4.7). Below it: **`0e5f7a3`** (`Restore admin access and update Windows installer`), **`678d8b3`**, **`fecbed0`**, **`cf32ebb`** (§4.6), **`761927b`**. The commit that carries this text is the one containing it: `git log -1 -- HANDOVER.md` is authoritative for it, because the document is committed together with the work it describes. |
| This phase | **The rejected Windows installer was replaced with a real desktop application** (§4.8): `desktop/` (Electron shell), a graceful-shutdown contract in `server/src/index.ts`, a rebuilt icon, new packaging scripts, version **0.2.0** and a new installer (§8). `packaging/windows/launcher/` and `packaging/windows/installer.nsi`'s predecessor are gone. The application code of this phase is **`8d4c734`** (`Migrate Windows launcher to Electron desktop shell`); everything after it on this branch is documentation, `.gitignore` and the rebuilt artifact. |
| `main` | `7afc891` *Add initial Neverdark Gateway App README* — **README only, no application code** |
| Consolidation status | Pull requests **#1** (`repository-audit` → `main`) and **#2** (`1-admin-login-failure-…` → `main`) are **open and unmerged**, as the owner instructed. This branch sits on #2's tip, so its diff against `main` includes both PRs' content. Nothing was merged, force-pushed, tagged or released. |
| Unpushed changes | None: the working tree is clean and this phase's commits are pushed to `origin/1-windows-app-packaging-a6a1d89e86`. |
| This phase (0.2.1) | Branch `windows-onboarding-menu-91ea9755ca`, which contains `windows-0.2.1-onboarding-menu`'s tip (`792b56b`) and continues on it: the guided onboarding wizard finished and wired into the app, setup made genuinely optional (§4.10), universal custom clients (§4.10), a native File/Edit/View/Help application menu, version **0.2.1** and a rebuilt installer (§4.9, §4.10, §8). Pull requests #1, #2 and #3 stay open and unmerged. |
| This phase (0.2.2, signed updater) | Same branch, starting at `8ef4f72` (version 0.2.2 and the backend/frontend/test fixes of §4.11) and `a13acf4` (the in-app update system). This session embedded the owner's **public** update verification key, hardened the trust anchor (`resolveTrustKey` can be built without the compiled-in key so the no-key path stays testable), added a private-key guard to `packaging/windows/stage.sh`, generated the owner's Ed25519 key pair **outside** the repository, ran a real signed local-feed update end to end, and built and recorded the **0.2.2** installer (§4.11, §5.10, §8, §12). Nothing was merged, tagged, released or force-pushed; the production feed stays unpublished. |
| This phase (0.2.3, key rotation) | Branch `windows-onboarding-menu-91ea9755ca`, on top of `96ee9bb`. The private half of the 0.2.2 update key was lost with its sandbox, so a new Ed25519 pair was generated, the embedded public key replaced, every version raised to **0.2.3** and a new installer built (§4.12, §5.11, §8, §12.8). Nothing was merged, tagged, released or force-pushed; the production feed stays unpublished. |
| Delivery | The current artifact is `Neverdark-Gateway-Setup-0.2.3.exe`, **139,666,283 bytes**, SHA-256 `1709e75d…1c4301b2` (§8). It is not committed (above GitHub's 100 MB per-file limit); it is delivered as a session artifact, a zip holding the `.exe` and `SHA256SUMS.txt`. |

This document is committed on top of the application commit above, so the SHA of the document commit differs from it;
`git log -1 -- HANDOVER.md` shows the newest handover commit, and the application state it describes is `761927b` plus any
later commits on the branch.

### 2.1 Branch inventory

| Branch | Tip | What it contains |
| --- | --- | --- |
| `main` | `7afc891` | One commit: the README. No application code. |
| `initial-project-setup` | `7470c9d` | The full gateway in four commits: `d0e81ab` gateway with multi-dialect routing, `99cf299` administrator account and password reset, `8380144` Jael agent manifest with agent-scoped keys, `7470c9d` a refactor that replaced the Jael-specific integration with a client-neutral capability descriptor. |
| `initialize-development-environment` | `d3508ec` | An independent implementation forked from the same README commit: `9a3f5b7` gateway protocols, routing, security, storage and MCP; `17f86e7` MVP with CLI, agent wiring, desktop UI, tests and a Windows build; `d3508ec` a dashboard rebuilt around nine workspaces. It shares no code with `initial-project-setup` (4 commits unique to the latter, 3 unique to this one). |
| `repository-audit` | `0e5f7a3` | The development baseline: `main` plus the `initial-project-setup` code (63 files) with the client registry restored, the unpriced-cost defect fixed (§4.3) and the **rejected console-launcher** Windows build added (§4.5, §8). Target of pull request #1. |
| `1-admin-login-failure-9a81c88b16` | `2802599` | `repository-audit` fast-forwarded plus the sign-in fix (§4.7). Target of pull request #2. |
| `1-windows-app-packaging-a6a1d89e86` | `0ea861ba` | `2802599` plus the desktop application (§4.8), the graceful-shutdown contract, version 0.2.0, the 0.2.0 installer (§8) and the first, incomplete onboarding wizard (`0ea861ba`, "Implement system onboarding flow"). Target of pull request #3. |
| `windows-0.2.1-onboarding-menu` | `792b56b` | `0ea861ba` plus the completed onboarding wizard, the native application menu and version 0.2.1 (§4.9, §8). |
| `windows-onboarding-menu-91ea9755ca` | this branch | `792b56b` plus the optional-onboarding and universal-client work, the acceptance harness and the rebuilt 0.2.1 installer (§4.10, §8). |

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
server/test/            vitest suites (§5)
desktop/                Electron shell (its own npm project, deliberately not a workspace)
  src/main.js           window, lifecycle, menus, dialogs
  src/gateway.js        gateway supervisor: port choice, readiness, restart, stop (no Electron imports)
  src/splash.html       the window shown while the gateway starts
  test/                 node --test lifecycle suite against a fixture gateway
packaging/windows/      stage.sh (payload), build-installer.sh, installer.nsi, icon/, install-directory README.txt
releases/windows/       SHA256SUMS.txt only — the unpacked application and the .exe are build output (gitignored)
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
| Registry entry | Present, `status: "unverified"`, `body: null`, `connect: null` (no ranking flag — the registry has none) |
| Configuration claimed | None. The entry states that no environment variables, endpoints, credential format or routing mechanism are known |
| Gateway-side readiness | A Jael key can be provisioned and reads `GET /v1/gateway/capabilities` correctly (verified, §6) |
| Tested against a real Jael build | **Never.** Requires the Jael application itself, which is not in this repository |

Do not invent Jael configuration to make the screen look complete. When a Jael build is available, run it against the
gateway, record what actually works here, and only then change `status` and fill `connect` / `body`.

### 3.8 Build, packaging and deployment

- Development: `npm run dev` (API `:8787`, Vite UI `:3000` proxying `/api` and `/v1` to `NDG_API_TARGET`).
- Production-style single process: `npm run build` (builds `web/dist`), then `PORT=3000 npm start` — one origin serves the
  built UI and the API. The server itself is not compiled; it runs through `tsx`.
- **Windows desktop application (rebuilt for 0.2.1 — see §4.8, §4.9, §8).** `releases/windows/Neverdark-Gateway-Setup-0.2.1.exe`
  is a per-user NSIS installer of an **Electron application**, not a console launcher. It carries the Electron runtime, the
  desktop shell (`resources/app.asar`) and the gateway payload (`resources/payload`: Node 22.24.0 `node.exe`, the server
  bundled into one ESM file, `web/dist` and the Windows `better-sqlite3` binary). One gateway process serves the API and
  the UI; the shell shows it in its own window. There is no terminal, no browser and no `npm` inside the installed app.
  - `desktop/` is the shell, its own npm project (deliberately **not** a workspace, so the gateway install stays lean):
    `src/main.js` (lifecycle, window, menus, dialogs), `src/gateway.js` (the gateway supervisor, no Electron imports so
    `desktop/test/` drives it with plain Node), `src/splash.html`, `build-resources/icon.ico` and
    `build-resources/installer.nsh`.
  - `packaging/windows/stage.sh` (dev container) builds the UI, bundles the server with esbuild (`--format=esm
    --external:better-sqlite3`, plus a `createRequire` banner because Fastify's CommonJS internals use dynamic `require`),
    downloads the Node runtime and the `better-sqlite3` win32-x64 prebuild for the matching ABI, and stages them into
    `desktop/payload`.
  - `packaging/windows/build-installer.sh` assembles the application with electron-builder (`--win dir --x64`) and runs
    **native `makensis`** on `packaging/windows/installer.nsi` (host `makensis`, or a Debian container if it is absent).
    electron-builder's own `nsis` target is **not** used: generating its uninstaller on Linux needs Wine.
  - The shell owns the data location and the port: data in `%APPDATA%\Neverdark Gateway\data` (the same path the 0.1.0
    launcher used, so existing installations keep their data), `NDG_WEB_DIST=<install>\resources\payload\app\web\dist`,
    `127.0.0.1` binding only, ports 8787–8797. Nothing is written next to the installed program.
  - `NDG_WEB_DIST` was added to `server/src/env.ts` in the earlier phase; unset, the server keeps resolving `web/dist`
    relative to its own source, so development behaviour is unchanged.
- No container image, portable package, code signing or release pipeline exists in this repository. There is no GitHub
  Actions workflow, so nothing runs on push or pull request. The installer is unsigned, so Windows SmartScreen will warn
  on first run.
- Deployment is manual and self-hosted: copy the checkout, `npm install`, `npm run build`, run `npm start` under the
  operator's own process manager. State lives entirely in `NDG_DATA_DIR`; back that directory up, master key included.

### 3.9 Operator settings and their effects

Operator settings live in the existing `settings` key/value table and are read through `server/src/settings.ts`, which is
the single place they are read, validated and written. Each value is read at the moment it matters — nothing is cached at
boot — and a missing key means "behave as before", so an existing database needs no migration.

| Setting (stored key) | What it actually changes | Read at |
| --- | --- | --- |
| `publicBaseUrl` | The base URL shown in Settings and printed in client configuration and copy buttons. It does **not** move the listener; `HOST`/`PORT` do that. | `gatewayBaseUrl()`, used by `/api/system/info` and the UI |
| `requestLogging` (`0` = off) | When off, `recordRequest()` writes no `requests` row. Spend, request count and last use are still written to the key, so a privacy choice never turns into unbudgeted usage. | `server/src/gateway/auth.ts` |
| `retentionDays` (0 = keep everything, max 3650) | Days of request history kept. Pruning runs at startup, hourly, and immediately when a shorter window is saved. Only `requests` rows are deleted. | `server/src/retention.ts` |
| `sessionTtlHours` (1–720, default 12) | Lifetime of an admin session created afterwards. Existing sessions keep their expiry. | `server/src/admin/auth.ts` |
| `defaultKeyBudgetUsd` (0 = none, max 10000) | Budget applied to a new gateway key when no explicit budget is given. | `server/src/admin/observability.ts` |
| `onboardingDismissed` | Whether the Overview checklist is hidden; reopening it writes `0`. | `/api/system/onboarding` |

`validateSettingsPatch()` rejects the whole update on the first invalid field, so a setting never half-applies, and a
`PATCH /api/system/settings` that shortens retention returns how many rows it pruned. The Settings screen shows a fact
rather than a control wherever the architecture cannot honour a setting: the listening address (set by `HOST`/`PORT`),
rate limiting, an update check and restore-from-backup are all explained instead of offered.

### 3.10 Appearance and themes

One implementation, two palettes. `web/src/index.css` defines the dark tokens in `@theme` (the default) and overrides them
under `[data-theme="light"]`; components use the semantic tokens (`bg-void`, `bg-panel`, `text-ink`, `border-line`, …) so
nothing is duplicated per theme. Text-bearing accent colours are darkened for light surfaces, while the `500` steps stay as
fills.

The preference is `light`, `dark` or `system`, stored in this browser under `ndg.theme`. `web/src/lib/theme.tsx` holds the
resolution rule and `web/index.html` applies the stored preference before first paint with a small inline script — keep the
key and the rule in sync in both places. `system` follows the operating system and keeps following it while the page is
open; dark stays the default for a browser that has never chosen.

### 3.11 Request history, retention, backups and the first-run checklist

- **Retention** (`server/src/retention.ts`, started from `server/src/index.ts`) prunes `requests` rows older than
  `retentionDays` at startup, once an hour and when a shorter window is saved. Providers, models, routes, keys, sessions and
  already-charged spend are configuration and accounting, not history, and are never deleted by a sweep.
- **Backups** (`server/src/backups.ts`) use `better-sqlite3`'s online backup API, so a copy is consistent while the gateway
  keeps serving, and land in `NDG_DATA_DIR/backups` as `neverdark-<timestamp>.db`. `GET /api/system/backups/:name` downloads
  one as `application/vnd.sqlite3`; the name is matched against `^neverdark-[0-9A-Za-z-]+\.db$`, so a traversal attempt
  answers 404. **Restore is deliberately not a control**: stop the gateway, copy the file over `neverdark.db`, start again.
- **First-run checklist** (`GET /api/system/onboarding`, rendered by `web/src/components/OnboardingCard.tsx`) derives six
  steps from stored state: an `admins` row, an enabled provider (with the result of its last connection test), discovered
  models, a route, a key bound to a client, and a successful `requests` row. No step is marked done because a page was
  visited, and a gateway that was configured before this screen existed shows the steps already ticked. Dismissal is the
  `onboardingDismissed` setting and the Overview header reopens it.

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

Built on `repository-audit` from the commit of the 0.1.0 artifact — which §8 no longer records, because that artifact was
replaced by the Electron build. The application itself did not need new features to be packaged; the changes were:

- `web/src/components/Shell.tsx`: the sidebar is a full-height column (top to bottom of the window, footer pinned to the
  bottom instead of hanging under the navigation) and its width is draggable between 200 and 420 px, persisted in
  `localStorage` under `ndg.sidebarWidth`, reset by double-clicking the divider.
- `server/src/env.ts`: `NDG_WEB_DIST` override so a packaged build can serve the UI from its own layout.
- `packaging/windows/`: a launcher written in Go, an icon generator (Go), the NSIS script, the install-directory
  `README.txt` and the two build scripts. **The Go launcher was deleted in `8d4c734`** — only the icon generator
  (`packaging/windows/icon`) is still Go; there is no launcher program in the branch any more.
- `releases/windows/`: the built installer and its `SHA256SUMS.txt`.

No mock provider, placeholder data or dead control was added: the installed application starts with no provider, no
model and no route, and says so.

**Superseded by §4.8:** the Go launcher and the 0.1.0 installer described here were rejected by the owner and replaced by
the Electron desktop application; that artifact has been deleted from the branch.

### 4.6 Settings centre, light theme and first-run checklist (`cf32ebb`)

The owner's brief was working functionality before interface work: make Settings a real configuration centre, expose only
settings the architecture can enforce, and keep the existing screens. What landed:

- **`server/src/settings.ts`** — the read/validate/write path for `publicBaseUrl`, `requestLogging`, `retentionDays`,
  `sessionTtlHours`, `defaultKeyBudgetUsd` and `onboardingDismissed`, each read where it takes effect (§3.9).
- **`server/src/retention.ts`** — an hourly sweep that prunes request history only, plus pruning on save when the window
  shrinks. Recording off stops new rows; key spend, request count and last use are still accounted.
- **`server/src/backups.ts`** and the `/api/system/backups` endpoints — on-demand SQLite online backups, listed, downloaded
  and deleted from Settings. No restore control, by design.
- **`server/src/admin/system.ts`** — `GET /api/system/info`, `GET|PATCH /api/system/settings`, `GET /api/system/diagnostics`
  (paths, sizes, counts, circuits, recent failures, no secrets) and `GET /api/system/onboarding` (six steps from stored
  state).
- **`server/src/admin/providers.ts`** — the connection test now persists `last_test_at`, `last_test_ok` and
  `last_test_error`, so "is this provider reachable?" survives a restart and the checklist can cite it.
- **`server/src/admin/auth.ts`** — session lifetime from settings and `POST /api/auth/sessions/revoke-others`.
- **Settings screen** (`web/src/pages/Settings.tsx` plus `web/src/components/settings/*`): appearance, gateway runtime,
  security, privacy and retention, usage and limits, storage and backups, diagnostics, and version/update guidance. Every
  control writes a setting the server reads; everything the architecture cannot do is stated as a fact.
- **Themes** (`web/src/index.css`, `web/src/lib/theme.tsx`, `web/index.html`, `web/src/components/ThemeChoice.tsx`): Light,
  Dark and System over one set of semantic tokens, applied instantly and remembered per browser (§3.10).
- **Overview checklist** (`web/src/components/OnboardingCard.tsx`): first-run progress derived from stored state, with real
  evidence per step and a dismissal that survives a restart.

Deliberately **not** added: an update checker, a listening-address control, rate limiting, a restore button, per-provider
settings that belong on the Providers screen, or any seeded administrator or demo data. `README.md` and `AGENTS.md` were
updated with the settings, theme and onboarding conventions; the behavioural checks are in §5.6.

### 4.7 Sign-in form no longer fabricates a username (`Auth.tsx`)

`web/src/pages/Auth.tsx` pre-filled the username field with `admin` whenever an administrator existed — a name the gateway
never creates. With a differently named account (the previous session's verification account was `operator`) a correct
password was answered `Incorrect username or password.`, which is the message the owner reported (§5.8). The field now
starts empty and its placeholder reads `Your username`.

Verified in the running app against a throwaway data directory: before the change the field held `admin` and submitting the
correct password showed the error; after it the field is empty, and the same password signs in to the dashboard once the
real username is typed. `npm test` (5 files, 51 tests) and `npm run typecheck` stay green. No route, credential, schema or
seed changed.

### 4.8 The Windows installer is a desktop application, not a console launcher (`desktop/`)

**Why the delivered installer was rejected — observed in the code, not inferred.** `packaging/windows/launcher/main.go`
was a Go program built with `go build` and no `-H windowsgui`, so it linked against the console subsystem: Windows opened a
console window for it. That console *was* the application:

- it printed its banner, the data path, the address and the server's log lines to stdout (`fmt.Println`, and the child's
  `cmd.Stdout = os.Stdout`);
- it started `node.exe` with the bundled server and then sat in `cmd.Wait()` — so the gateway lived exactly as long as the
  console did, and closing the console killed it;
- `openBrowser(port)` ran `cmd /c start <url>`, so the interface was the user's browser, not the application.

That is the behaviour the owner reported. Nothing about the gateway, the UI or the data was wrong; the shell around them
was a console wrapper.

**Framework chosen: Electron 45.8.3, packaged with electron-builder 26.18.0.** It is the only option here that adds a real
window without either a second native toolchain that cannot be cross-built from this environment or a runtime the user may
not have:

| Option | Why not chosen |
| --- | --- |
| **Tauri** (Rust + WebView2) | Needs the Rust toolchain plus the WebView2 SDK; cross-compiling to Windows from Linux is not a supported path without an MSVC/llvm-mingw toolchain, and the result depends on a separately installed WebView2 runtime. Adds a second native toolchain and its own upgrade path for the UI layer. |
| **Go + WebView2** (reusing the old launcher) | Would need CGO with mingw-w64 and the WebView2 SDK headers, and the same external runtime dependency. The launcher's console problem is a one-line linker flag; its *architecture* — a browser instead of a window — is what failed, so keeping it would have meant rewriting it anyway. |
| **Electron** (chosen) | Bundles the Chromium the interface was verified in, so the packaged UI renders exactly as tested; `electron-builder` produces the Windows application from Linux without Wine; it is the most widely maintained desktop framework with a predictable security-update cadence. Cost: installer size (§8). |

**What was kept.** The gateway itself is untouched: the same bundled Node server, the same `web/dist`, the same win32-x64
`better-sqlite3` prebuild, the same `NDG_*` environment contract and the same data directory. The desktop shell is a new
layer *around* the working product, not a second implementation of it. The rejected Go launcher and its NSIS script were
deleted rather than left beside the new one, so there is exactly one packaging path.

**The shell (`desktop/src/main.js`).** Single-instance lock (a second launch focuses the existing window and exits); a
window that opens immediately on a splash page and then loads the gateway's own URL; a minimal menu (data folder, log
folder, reload/zoom, About); navigation restricted to the local gateway origin with outside links handed to the default
browser; `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, **no preload and no IPC** (the interface
needs nothing from the shell); permission requests denied except the clipboard the copy buttons use; a renderer crash
reloads the interface rather than the gateway.

**The gateway supervisor (`desktop/src/gateway.js`).**

- **Port choice** — the first free port in 8787–8797, tested by binding it; if none is free the application says so
  (`Every local port from 8787 to 8797 is in use`) with what to close and a *Try again* button, instead of starting half way.
- **Duplicate prevention** — the single-instance lock covers a second launch; `desktop-gateway.pid` in the data directory
  records the running process, and a gateway left behind by a previous run is ended before a new one starts. A gateway that
  is already answering but was not started by this application (a development server, say) is **reused and left alone**.
- **Startup** — `spawn(node.exe, [app/server/index.mjs], { windowsHide: true, stdio: ['pipe','pipe','pipe'] })`, with
  `NDG_SHUTDOWN_ON_STDIN=1`; output goes to `%APPDATA%\Neverdark Gateway\logs\gateway.log` (rotated at 2 MB) and the last
  lines are kept for the error dialog.
- **Readiness** — `/api/health` is polled until it answers (60 s budget). The window shows the splash until then, so the
  interface is never displayed against a gateway that is not ready.
- **Graceful stop** — the shell writes `shutdown` to the gateway's stdin and closes the pipe; the server closes Fastify and
  then the database (which checkpoints the WAL) and exits. A 5 s timer falls back to ending the process tree, and
  `will-quit` is a last-resort kill so nothing can outlive the window.
- **Crash handling** — an unexpected exit is reported to the shell, which restarts the gateway (up to three times, backing
  off, with the counter reset after a minute of uptime) and reloads the interface; past that it shows a dialog with the
  exit code, *Try again*, *Open log folder* and *Exit*.

**Server change (one, opt-in).** `server/src/index.ts` gained a stdin shutdown contract, active only when
`NDG_SHUTDOWN_ON_STDIN=1`: a `shutdown` line or **stdin closing at all** closes the app, checkpoints the database and
exits. The closing pipe is what makes an orphan impossible — if the shell is killed outright, its end of the pipe closes
and the gateway stops with it. `npm start` and `npm run dev` are unaffected (the flag is unset).

**Data, upgrades and uninstall.** The data directory is unchanged (`%APPDATA%\Neverdark Gateway\data`), so an installation
of the 0.1.0 build keeps its database, master key, administrator, providers, keys, settings and history. The installer
installs per-user into `%LOCALAPPDATA%\Programs\Neverdark Gateway` (the directory the old launcher used) and its
`customInstall` step deletes the old launcher's leftover files (`node.exe`, `neverdark-gateway.exe`, `app\`) so an upgrade
does not leave a second, obsolete launcher behind. Shortcuts: Start menu always, desktop optional (a components page).
The uninstaller removes program files, shortcuts and registry entries and asks before deleting the data directory, with
**No** as the default answer.

**Also changed in this phase.** `packaging/windows/icon/main.go` now emits a multi-resolution icon (16, 24, 32, 48, 64,
128 and 256 px) instead of one 256 px image, and the generated `desktop/build-resources/icon.ico` is committed so the
installer build needs no Go or Docker. `packaging/windows/README.txt` (installed beside the application) describes the
desktop application instead of a console window. The version is **0.2.0** everywhere so the new artifact cannot be confused
with the rejected 0.1.0. `npm test` now also runs the desktop lifecycle suite.

### 4.9 Guided onboarding, native application menu and the 0.2.1 build (2026-12-31, `windows-0.2.1-onboarding-menu`)

**Onboarding.** The wizard an earlier session left half-finished (`0ea861ba`) is complete. The eight screens live in
`web/src/components/onboarding/`: Welcome → Administrator → Provider → Models → Routing → AI client → First request → Done.
What this phase added or finished:

- `StepClient.tsx` — pick a client from `server/src/clients/registry.ts` and issue its key through
  `POST /api/clients/:id/provision` (shown once, only the hash is stored), with that client's documented configuration.
  Unverified clients show their notes and no invented configuration.
- `StepRequest.tsx` — sends a real completion through `POST /api/playground/chat` (the same router, provider adapters and
  request log a client call uses), streams the answer and shows provider, model, latency, tokens and estimated cost. The
  step is only ticked when the gateway records a successful request.
- `App.tsx` — renders the wizard at `/setup` outside the Shell and opens it by itself once after the first administrator
  sign-in, when `GET /api/system/onboarding` reports `wizard.autoLaunch`. That flag is computed on the server: not
  finished, not dismissed and not already configured (a recorded successful request, or provider + route + client key).
  An already-configured installation is never pulled into the wizard.
- `Overview.tsx` — keeps the existing dashboard checklist (`OnboardingCard`) and adds a "Resume guided setup" button while
  `wizard.resumable`.
- Progress (`step`, `skipped`, `completedAt`, `dismissedAt`) is stored in the `settings` table through
  `PATCH /api/system/settings`, so it survives a restart. "Leave setup" records `dismissedAt` and returns to the dashboard,
  and the wizard does not reopen by itself afterwards. Step completion is never stored — it is always derived from the
  configuration the gateway holds (`GET /api/system/onboarding`).
- Type fixes: the wizard's `refresh` prop (`OnboardingWizard.tsx`) and the skipped-step label map (`SimpleSteps.tsx`).
- Tests: `server/test/settings.test.ts` gained three tests — auto-launch on a fresh install, resume after leaving,
  validation rejection of a bad step or a non-skippable step, a configured install not auto-launching, and the
  leaving/finishing semantics (54 server tests in total).

**Application menu (`desktop/src/main.js`).** `Menu.buildFromTemplate` under the product name "Neverdark Gateway", visible
on launch (`autoHideMenuBar: false`). Only functional items:

- **File** — Close window (`CmdOrCtrl+W`; closes the application's own window, which quits the app and stops the gateway),
  Open data folder, Open log folder, Exit (quits through `before-quit`, which stops the gateway gracefully). There is no
  "New window": the application is deliberately one window over one gateway, and the single-instance lock brings the
  existing window forward.
- **Edit** — Undo, Redo, Cut, Copy, Paste, Select all.
- **View** — Reload (reloads the interface only; the gateway belongs to the shell, so a reload never starts a second
  backend), Toggle developer tools **only when `!app.isPackaged`** (absent from a packaged build), Reset zoom, Zoom in,
  Zoom out, Toggle fullscreen.
- **Help** — About Neverdark Gateway, Open project page (`https://github.com/osteltv/neverdark-gateway` in the default
  browser).

**Version 0.2.1** is declared in the root, `server/`, `web/` and `desktop/` `package.json` files and their lockfiles,
`server/src/env.ts`, `packaging/windows/installer.nsi` (`APP_VERSION`, `VIProductVersion`) and `packaging/windows/README.txt`.

### 4.10 Optional onboarding and universal custom clients (2027-01-01, `windows-onboarding-menu-91ea9755ca`)

**Setup is optional, and the server decides.** Only the administrator step is required. Every other step (provider,
models, routing, AI client, first request) offers "Skip for now", and the header offers "I'll do this later" / "Exit
setup". Leaving records `dismissedAt` and returns to the dashboard; finishing records `completedAt`. Neither path
configures anything on the operator's behalf: the acceptance run finishes setup with every optional step skipped and then
asserts that the gateway holds **no** provider, key, client, route or request, and that the dashboard is still reachable.
`GET /api/system/onboarding` derives `autoLaunch` (not finished, not dismissed, nothing configured), `resumable` and each
step's state from stored configuration, so a visited screen can never tick a step. A step that would mark a required step
skippable is refused by `validateSettingsPatch()`.

**Universal clients.** A client is anything that sends an authenticated request; the presets are templates, not the only
option.

- `server/src/clients/store.ts` keeps the registrations (slug, display name), reconciles them against `api_keys.client` and
  refuses to invent a registration for an unknown id.
- `POST /api/clients` registers a custom client; `POST /api/clients/:id/provision` creates or rotates its key;
  `DELETE /api/clients/:id` revokes the key; `DELETE /api/clients/:id/registration` removes the registration and its key
  while keeping the requests it already recorded. `server/src/admin/clients.ts` holds the routes.
- Attribution comes from the key the request authenticated with, never from a header or body the caller controls: a
  forged client identity is ignored, and a revoked key is rejected while the other clients keep working.
- The request path stays client-neutral — `server/src/gateway/capabilities.ts` carries no branch, field or wording for any
  named client, and a registered client reads the same descriptor from `GET /v1/gateway/capabilities`.
- `web/src/pages/Clients.tsx` lists the presets by category, shows registered clients in their own section, and drives
  registration, provisioning, rotation, revocation and removal from the cards and the "Register client" dialog. The saved
  gateway base URL is read from `result.settings.baseUrl` (it was previously read from the wrong field, so the input came
  back empty after a save).

**The acceptance harness.** `scripts/acceptance.mjs` (`npm run acceptance`, or `… onboarding` / `… clients`) starts the
gateway the way an operator does — `node --import tsx server/src/index.ts` on an ephemeral port with a throwaway
`NDG_DATA_DIR` and its own master key — and drives it over HTTP. Only the upstream provider is mocked. It runs the ten
onboarding checks (fresh install, administrator claim, auto-launch, PATCH-only progress, skip everything, nothing created,
dashboard reachable, leaving stops the relaunch, a required step cannot be skipped, progress survives a restart) and the six
universal-client scenarios plus their supporting checks, printing one `PASS`/`FAIL` line per check and exiting non-zero on
any failure.

**Smaller corrections in this phase.** `server/src/mcp.ts` reports `config.version` instead of a hard-coded version;
`Shell.tsx`, `GatewayCard.tsx` and `AboutCard.tsx` no longer show a made-up version while the value is still loading;
modal and drawer close buttons in `web/src/components/ui.tsx` carry `aria-label="Close"` and a title.

**Tests added.** `server/test/onboarding.test.ts` (9) covers auto-launch, resume, dismissal, skip semantics and the refusal
of a bad progress patch; `server/test/client-connectivity.test.ts` (11) covers registration, isolation, forged identity,
revocation, presets and restart-free changes; `server/test/settings.test.ts` gained the onboarding-progress validation.
`npm test` now reports **7 server files / 74 tests** plus the desktop suite 6/6.

### 4.11 Version 0.2.2, the outstanding-fix pass and the signed in-app updater (2027-01-01, `windows-onboarding-menu-91ea9755ca`)

**Version.** `0.2.2` in the root, `server/`, `web/` and `desktop/` manifests and lockfiles, `packaging/windows/README.txt`
and `packaging/windows/installer.nsi`. It was **not** bumped again in this session.

**The 0.2.2 fix pass (`8ef4f72`).** Each item below is implemented in code and covered by a test in
`server/test/` — the file is named so the claim can be checked rather than taken on trust.

| Area | What changed | Where | Test |
| --- | --- | --- | --- |
| OpenRouter verification | A model list is public there, so it is not evidence of a valid key. `probe()` calls the authenticated `GET {baseUrl}/key` with the supplied key and fails on any non-2xx or malformed answer; a key is never marked Verified on a public catalogue response. | `server/src/providers/openai.ts` | `providers-admin.test.ts` |
| Provider lifecycle | A saved credential never becomes "connected" by itself; the connection test is an explicit action, and a failed test leaves the onboarding step incomplete. | `server/src/admin/providers.ts`, `server/src/admin/system.ts` | `providers-admin.test.ts` |
| Provider validation and deletion | Invalid names → `400`, duplicates → `409`. Deleting a provider prunes it from every route and refuses to leave a route pointing at a deleted provider; no other provider is substituted. | `server/src/admin/providers.ts`, `server/src/routing.ts` | `providers-admin.test.ts` |
| Metrics | With no requests, `successRate`, `avgLatencyMs`, `p95LatencyMs` and `avgTtftMs` are `null` (rendered `—`), not `100%` or `0 ms`. | `server/src/admin/observability.ts`, `web/src/pages/Overview.tsx` | `requests-routes.test.ts` |
| Request history | The list returns `total` (all recorded requests) and `matched` (the filtered set) beside `hasMore`/`offset`/`limit`, so "nothing recorded yet" and "nothing matches the filter" are different states and no page is presented as the whole log. | `server/src/admin/observability.ts`, `web/src/pages/Requests.tsx` | `requests-routes.test.ts` |
| Budgets | An explicitly supplied `budgetUsd: 0` stays zero; only an absent field falls back to the default. No new ceiling was added. | `server/src/admin/observability.ts` | `settings.test.ts`, `requests-routes.test.ts` |
| Playground cancellation | Stopping a request aborts only that request's controller; a stopped request is not recorded as a provider failure and a new request after a stop works. | `server/src/admin/playground.ts`, `web/src/pages/Playground.tsx` | `playground.test.ts` |
| Client registration and key issuance | The client registration and the key insert run in one SQLite transaction, and the budget is validated before anything is written, so a refused request leaves no half-registered client. | `server/src/admin/observability.ts`, `server/src/admin/clients.ts` | `clients.test.ts`, `client-connectivity.test.ts` |
| Route toggles | The UI keeps the server's answer; a refused enable (for example a route whose targets were pruned) shows the route still disabled. | `server/src/admin/providers.ts`, `web/src/pages/Routes.tsx` | `requests-routes.test.ts` |
| Loading / error / empty / retry | Overview, Requests, Keys, Clients, MCP, Providers, Playground and the settings cards render distinct loading, failure-with-retry and empty states, and keep the operator's input when a save fails. | `web/src/pages/*.tsx`, `web/src/components/settings/*.tsx` | verified by using the app (§5.3) |
| Gateway key placeholder | Every example reads the issued key from `NEVERDARK_API_KEY`; `ndg_your_gateway_key` is gone and a test forbids it from coming back. | `server/src/clients/registry.ts`, `web/src/pages/Clients.tsx` | `client-connectivity.test.ts` |
| Settings | Five URL-backed categories — General, Security and access, Privacy and data, Usage and limits, System and diagnostics. | `web/src/pages/Settings.tsx` | `settings.test.ts` |

**The signed in-app updater (`a13acf4`, completed here).** The whole update system lives in `server/src/updates/`
(`manifest.ts`, `feed.ts`, `download.ts`, `manager.ts`, `trust.ts`, `state.ts`, `version.ts`, `index.ts`), its HTTP surface
in `server/src/admin/updates.ts`, the desktop handoff in `desktop/src/main.js`, the installer's in-use wait in
`packaging/windows/installer.nsi`, and the interface in `web/src/components/UpdateBanner.tsx` and
`web/src/components/settings/UpdateCard.tsx`. §12 documents the architecture, the manifest and signature format, key
handling and the production release procedure. This session added:

- The owner's **public** verification key in `packaging/update-public-key.txt` and `EMBEDDED_UPDATE_PUBLIC_KEY`
  (`server/src/updates/trust.ts`). Fingerprint `3c52fbf2fa6907df`. The private half was generated outside the repository
  and never entered it.
- `resolveTrustKey(env, embeddedKey)` and `UpdateManager`'s `embeddedPublicKey` option, so the "a build with no trust key
  trusts nothing" test still proves that path now that a key is compiled in — and a new pair of tests prove the shipped
  build embeds a production key, refuses the test fixture's key, and never trusts the test key.
- A guard in `packaging/windows/stage.sh` that fails the build if a PEM private key is found anywhere in the staged
  payload, and `.gitignore` rules for `*update-signing-key*.pem` / `*-signing-key.pem`.

---

### 4.12 Version 0.2.3: production update-key rotation (2027-01-01)

- **Why.** The private half of the key embedded in 0.2.2 existed only in a development sandbox that expired. It cannot be
  recovered, so no manifest can ever be signed for 0.2.2 installations.
- **What changed.** New public key in `server/src/updates/trust.ts` and `packaging/update-public-key.txt` (§12.4); versions
  0.2.3 in the four `package.json` files and this project's lockfile entries (installer and About take it from there);
  an upgrade note in the installed `README.txt`; four trust tests and `production-signature-proof.json`, a manifest signed
  with the new key whose product name and version make it unusable as an update.
- **Unchanged.** The updater itself: signature and SHA-256 verification, consent, progress, handoff and recovery.

---

## 5. Testing and verification

### 5.1 Commands

```bash
npm ci                 # or npm install
npm test               # vitest: unit + full end-to-end suite against a mock upstream, then the desktop suite
npm run typecheck      # tsc --noEmit for server and web
npm run acceptance     # scripts/acceptance.mjs — both end-to-end suites against a real gateway process
npm run acceptance onboarding   # or `clients` for one suite
npm run dev            # API :8787, UI :3000
```

Run them from the repository root. `npm run acceptance` starts the gateway itself
(`node --import tsx server/src/index.ts`) on an ephemeral port with a throwaway `NDG_DATA_DIR`, drives it over HTTP, and
exits non-zero if any check fails; it prints one `PASS`/`FAIL` line per check. Only the upstream provider is mocked.

**Runtime available in this sandbox (observed 2027-01-01):** the host itself has Node `v22.23.5`, npm `10.9.9` and
Docker `29.10.1`, so every command above was run directly on the host — no container was needed. `packaging/windows/`
additionally needs `makensis` (`apt-get install -y nsis`, v3.10-2 here) and, to inspect the result, `7z`
(`apt-get install -y p7zip-full`).

### 5.2 Current results (re-run 2027-01-01 on `windows-onboarding-menu-91ea9755ca` with the optional-onboarding and universal-client work)

**0.2.2 run (2027-01-01, this session, Node v22.23.5 / npm 10.9.9 on the sandbox host):**

| Command | Result |
| --- | --- |
| `npm ci` | Installed **280 packages** from the lockfile. |
| `npm test` (`npm run test -w server && npm run test:desktop`) | **11 server files / 142 tests passed** — `updates` 43, `gateway` 20, `settings` 18, `providers-admin` 14, `client-connectivity` 11, `clients` 9, `onboarding` 9, `requests-routes` 8, `admin-account` 7, `playground` 2, `admin-cli-create` 1 — **plus the desktop suite 7/7** (`node --test desktop/test/gateway.test.js`, including "asks the application to run an installer the gateway has verified"). No failures, nothing skipped. |
| `npm run typecheck` | Clean for `server` and `web`. |
| `npm run build` (inside `packaging/windows/stage.sh`) | Vite v6.4.6, **1627 modules**, `dist/index.html` 1.47 kB, CSS 49.61 kB (`index-DgwVDwI1.css`), JS 419.59 kB (`index-DYMDDJ6v.js`). |
| `npm run acceptance` | **19 checks passed** — onboarding 10/10, clients 9/9 — against a real gateway process. |
| Signed local-feed update run (`/tmp/ndg/update-e2e.mjs`, one-off, not in the repository) | **13/13 checks passed** against a real gateway process and a real Ed25519 signature from the owner's key — see §5.10. |
| Lint | Not configured in this repository (no lint script or config), so nothing was run. |

**0.2.1 run (2027-01-01, branch `windows-onboarding-menu-91ea9755ca`):** `npm run typecheck` clean for `server` and `web`;
`npm test` — **7 server files / 74 tests passed** (`gateway` 20, `settings` 18, `client-connectivity` 11, `onboarding` 9,
`clients` 8, `admin-account` 7, `admin-cli-create` 1) **plus the desktop lifecycle suite 6/6**; `npm run acceptance` —
**19 checks passed** (onboarding 10/10, clients 9/9) against a real gateway process; `npm run build` — Vite v6.4.6, 1624
modules, `dist/index.html` 1.47 kB, CSS 46.81 kB, JS 392.23 kB (`index-CqV8Q8R0.css`, `index-Ba4SeJW2.js`). The table below
is the earlier 0.2.0 run, kept for the server and desktop coverage it recorded.

| Check | Result |
| --- | --- |
| `npm ci` | Installed **280 packages** from the lockfile. |
| `npm test` | **5 files, 51 tests passed** (`clients` 8, `gateway` 20, `settings` 15, `admin-account` 7, `admin-cli-create` 1) **plus the desktop lifecycle suite, 6 tests passed**. The `settings` file boots the real app against a mock upstream and covers defaults, onboarding, validation, connection-test persistence, recording off, retention, session lifetime, revocation, backups, diagnostics, the default key budget and persistence across a restart. `desktop/test/gateway.test.js` drives the supervisor against a fixture gateway: port choice, readiness, startup failure with the gateway's own output, crash reporting, the stdin shutdown contract and orphan reaping. |
| `npm run typecheck` | Clean for `server` and `web`. |
| `npm run build` | Vite v6.4.6, 1615 modules transformed; `dist/index.html` 1.47 kB, CSS 43.03 kB, JS 339.00 kB (`index-C3c5pfXe.css`, `index-CDMkrMHz.js`). |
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

### 5.5 The desktop application — what was actually exercised (2026-12-31, this phase)

The build host is Linux and no Windows machine is available, so the **Windows** application has not been run on Windows.
To get real evidence instead of a build log, the same shell was packaged for Linux by the same electron-builder
configuration (`--linux dir`, so `app.isPackaged` is true, the asar and `resources/payload` layout are identical and the
same `main.js`/`gateway.js` run) and driven under Xvfb with the repository's real server bundle, real `web/dist` and a
real SQLite database. Everything below was observed; nothing is inferred from the code. The desktop sources exercised are
those of `8d4c734`, which is also the tree the Windows artifact in §8 was built from; the commits after it are
documentation and `.gitignore` only, so these observations still describe the delivered shell.

| Check | Result |
| --- | --- |
| Window identity | Launching the packaged build produced an X11 window whose title is `Neverdark Gateway` (queried with `xdotool`), not a terminal and not a browser tab. No `xdg-open`, Chrome or Firefox process was started. |
| First launch | The window showed the gateway's own first-run screen, "Create your administrator account", and the gateway log recorded `GET /`, the two `/assets/*` files and `GET /api/auth/session` (`200`) — the interface is served by the bundled server inside the window. |
| Gateway supervision | `desktop-gateway.pid` recorded `{"port":8787}`; `/api/health` answered; the gateway was a child of the shell's main process (`ps` showed one `payload/node …/app/server/index.mjs`). |
| Data created through the application | `POST /api/auth/setup` (the app's own endpoint) created `operator`; `POST /api/providers` stored an encrypted credential (`hasApiKey: true`, hint `••••0001`); `PATCH /api/system/settings` set `retentionDays 30`, `sessionTtlHours 2`. |
| Sign-in through the window | The window was focused and the credentials typed with real X keyboard events (`xdotool`), not through the API: the log then shows `POST /api/auth/login` followed by `/api/auth/session`, `/api/system/info`, `/api/providers`, `/api/system/onboarding`, and the capture shows the dashboard with the sidebar reading `v0.2.0` and `operator`. |
| Closing the application | `SIGTERM` to the shell ran the graceful path — the gateway logged `shutting down (stop requested by the desktop application)`, its process was gone, the pid file was removed and the shell exited. **No orphaned gateway process remained.** |
| Restart and persistence | Relaunching on the same data directory brought up the same window, now on the **Sign in** screen instead of first-run; `POST /api/auth/login` succeeded for the same account, the provider still reported `hasApiKey: true` with the same hint (the master key still decrypts it) and `retentionDays 30` / `sessionTtlHours 2` were unchanged. |
| Second launch | Launching the application again while it was running left exactly **one** main process, **one** window and the **same** gateway pid; the second process exited by itself. |
| Port conflict | With all eleven ports 8787–8797 held by another program, the application did **not** start a gateway and showed its own dialog — a window titled `Neverdark Gateway could not start` (verified by title query; the native dialog is not part of the X11 root capture). This was observed twice, the second time unintentionally. |
| Installer contents | `7z l` of the final `releases/windows/Neverdark-Gateway-Setup-0.2.0.exe` lists **115 files** (466,597,381 bytes unpacked) including `Neverdark Gateway.exe` (251,025,920 bytes), `resources/app.asar` (25,086 bytes), `resources/payload/node.exe` (87,428,936 bytes), `resources/payload/app/server/index.mjs` (2,155,472 bytes), `resources/payload/app/web/dist/**`, `resources/payload/app/node_modules/better-sqlite3/build/Release/better_sqlite3.node` and `README.txt`. `npx asar list` of `resources/app.asar` shows `/package.json`, `/src/main.js`, `/src/gateway.js` and `/src/splash.html` — the Electron shell itself. There is **no** `neverdark-gateway.exe`, no top-level `node.exe` and no console launcher of any kind. |
| Packaged UI is current source | The three files extracted from the installer (`index.html`, `index-C3c5pfXe.css`, `index-CDMkrMHz.js`) are **byte-identical** (`cmp`) to a fresh `npm run build -w web` from the branch tip, so the window serves the code in this repository, not a stale bundle. |
| Regression | `npm test` — server 5 files / 51 tests **plus** the desktop suite 6/6 — and `npm run typecheck` clean for `server` and `web` (§5.2). |

**Re-run after the final Windows build (2026-12-31).** The same shell was packaged again for Linux from this tree (`--linux
dir`, with a Linux runtime payload: the host `node` and the repository's `better_sqlite3.node`) and driven under Xvfb a
second time, so the rows above were observed on the code the Windows artifact was built from, not only on an earlier
package. Observed again: one window titled `Neverdark Gateway` with the gateway's own first-run screen (`/`,
`/assets/index-CDMkrMHz.js`, `/assets/index-C3c5pfXe.css`, `/api/auth/session` all `200`); `desktop-gateway.pid` holding
`{"pid":…,"port":8787}`; no `xdg-open`, Chrome or Firefox process anywhere; a second launch exiting by itself with the same
single main process, one window and the same gateway pid; `SIGTERM` to the shell producing
`shutting down (stop requested by the desktop application)`, no remaining process, a free port and the pid file gone; a
relaunch showing the sign-in screen, accepting the account created before, decrypting the stored provider credential
(`hasApiKey: true`, hint `••••0001`) and keeping `retentionDays 30` / `sessionTtlHours 2`; and, with all eleven ports held by
another program, a window titled `Neverdark Gateway could not start` with **no** gateway process started.

**Not verified here, and therefore still open (see §6 item 1):** installing on Windows (the NSIS wizard, per-user install,
Start menu and desktop shortcuts, the components page), SmartScreen/antivirus behaviour, the uninstaller's removal and its
data question, an upgrade over an installed 0.1.0 build, Chromium's rendering and GPU behaviour on a real Windows kernel,
and the Windows `node.exe` + `better_sqlite3.node` pair under the shell (they were exercised under Wine in the earlier
phase, for the previous artifact, and are unchanged in this one). The Windows application is **built and structurally
verified**, not Windows-accepted.

The Wine rows recorded for the 0.1.0 console launcher in the previous version of this section described an artifact that
has since been deleted; they are not evidence for this one and are not carried over.

### 5.6 Settings centre, themes and checklist — checks against a running instance (2026-12-31)

Run on `cf32ebb` against a live gateway started from this checkout on port 3000 with a throwaway `NDG_DATA_DIR` and a mock
OpenAI-compatible upstream, signed in through the app's own setup form. Each row was observed, not inferred.

| Check | Result |
| --- | --- |
| Appearance | Choosing **Light** applied it immediately (`data-theme="light"`, the radio selected) and wrote `ndg.theme=light`. The inline script served by `index.html` resolves a stored `light` to the light theme, a stored `system` to the OS preference and no stored value to dark — run against the served script, because the preview browser starts every document load with empty storage and so cannot itself show a reloaded preference. |
| Privacy — recording off | With **Record requests** off, `POST /v1/chat/completions` answered `200`; the key's spend rose to `$0.000126` with `requestCount` 1 while the stored request count stayed at 2. Switched back on, the next call was recorded (3 rows, spend `$0.000252`). |
| Retention | Two `requests` rows dated 30 days earlier were present; saving **7 days** in Settings removed both — the toast read "Saved. 2 request records older than the window were removed" and the stored count fell from 4 to 2. |
| Storage | **Create backup** produced `neverdark-2026-12-31T17-50-43-677Z.db`, listed in Settings. Downloading it returned `200 application/vnd.sqlite3`, the SQLite file header, `integrity_check` `ok`, and all nine tables with the live row counts. |
| Onboarding — fresh | A second instance on a fresh `NDG_DATA_DIR` reported the administrator step done (it had just been created) and the other five incomplete over `GET /api/system/onboarding`. |
| Onboarding — configured | The configured instance showed `6/6` with real evidence: "Signed in as operator", "1 provider · connection verified", "2 models discovered", "1 route defined", "1 client key issued", "3 successful requests". |
| Diagnostics | The Diagnostics card showed `v0.1.0`, Node `v22.23.5`, uptime, a 462.7 KB database, session/record/backup counts, "All circuits closed" and "No failed requests recorded". |
| Security | **Sign out others** reported "Signed out 11 other sessions", the count fell from 12 to 1, and a revoked session then answered `authenticated: false` and `401` on an admin route. |
| Regression | `npm test` 51 passed and `npm run typecheck` clean (§5.2); Overview, Settings, Request log and the backup list rendered correctly in both themes. |

Not covered: the settings centre has no browser test harness, so these checks were performed by hand and nothing re-runs
them automatically (§6).

### 5.7 Final verification (2026-12-31)

Re-run on the branch tip `fecbed0a8f77b72af296808cce521fd8c6879b8d`, against the **production build** (`npm run build` then
`PORT=3000 npm start`) with a throwaway `NDG_DATA_DIR` and a mock OpenAI-compatible upstream. Each row was observed, not
inferred.

| Check | Result |
| --- | --- |
| Onboarding | A fresh instance reported **1/6** steps done; the configured instance reported **6/6**. |
| Recording off | With **Record requests** off, a completion answered `200`; `requests` rows stayed 1→1 while the key's `requestCount` rose 1→2 and spend `$0.00075`→`$0.0015`. Switched back on, the next call was recorded (rows 1→2). |
| Retention | Two `requests` rows dated 10 days earlier were present; saving a **1-day** window pruned them (**pruned 2**), and providers and keys were untouched. |
| Session revocation | Revoking other sessions reported **revoked 1**; the other session then answered `authenticated: false` and `401` on an admin route, while the caller's own session remained valid. |
| Backup | **Create backup** produced `neverdark-2026-12-31T18-02-03-610Z.db`, listed in Settings. Downloading it returned `200 application/vnd.sqlite3` with the SQLite file header, `integrity_check` `ok`, **9 tables** and a request count matching the live database. The backup was then deleted. |
| Real process restart | The server process was killed and started again on the same data directory. It kept `retentionDays` 30, `sessionTtlHours` 2 and `onboardingDismissed` true, the stored credentials, provider credential decryption, the 6/6 checklist and a `200` completion. |
| Theme | Selecting a theme applied it immediately in the browser, and a stored `light`, `system` or `dark` preference was applied on real document loads. Explicit note: the automation browser clears storage between top-level loads, so a top-level reload could not be used for this check. |

**Not verified in this run:** the Windows/Wine checks in §5.5 were **not** re-run; no live vendor API was called; a
top-level browser reload was not usable for the theme check (above); and there is no CI. That run predates the Electron
rewrite: the installer size and checksum it was made against belong to the superseded console-launcher artifact and are
deliberately not repeated here. **§8 records the current artifact's size and SHA-256**; where §2 and §5.9 quote them they
match §8, and §8 wins if they ever disagree.

### 5.8 Administrator login — verified root cause and safe recovery (2026-12-31, second investigation)

A report that the sign-in page **still** answered `Incorrect username or password.` was investigated on a fresh sandbox,
without resetting a credential, creating an administrator, initialising a replacement database over existing data or
deleting anything. The earlier text of this section (which claimed a restored account) did not survive scrutiny and is
replaced by what follows.

**What was actually running, and on which database.**

- **Nothing was running** when this investigation began: no listener on port 3000, no gateway process, and
  `find / -name 'neverdark.db*'` returned **no database anywhere on the sandbox**. The previous sandbox — with `/tmp/ndg-live`
  and the copy at `/app/neverdark-gateway/data` that the earlier text described — no longer exists, so no data it held
  exists either.
- The gateway was then started from this checkout (`npm run dev`: Fastify on `:8787`, Vite on `:3000`, the UI proxying
  `/api` and `/v1` to the API) with `NDG_DATA_DIR` at the repository default `./data`. That run created a new, empty
  database at `data/neverdark.db` (with `master.key`, WAL and SHM beside it) at 19:13 on 2026-12-31.
- That database is empty: **0 `admins` rows**, 0 providers, 0 models, 0 routes, 0 keys and 0 requests, and
  `GET /api/auth/session` answers `{"authenticated":false,"setupRequired":true}`.
- **No database has ever been committed.** `git log --all --diff-filter=A --name-only` lists no `.db` file and no `data/`
  file in any commit on any branch; `data/`, `*.db` and the WAL/SHM files are gitignored, so a database cannot travel with
  the branch, the pull request or the installer.
- **There is therefore no "original database" in this environment and no administrator account to restore.** The database
  the owner was rejected by was the previous session's verification database: that session's own record (the earlier text
  of this section) states the only `neverdark.db` present was the throwaway one it had created under `/tmp/ndg-live`, and
  that its account was `operator`, created with verification credentials the owner never chose. That file lived in a sandbox
  that has since been destroyed.

**Root cause (observed, not inferred).**

The authentication path is `POST /api/auth/login` in `server/src/admin/auth.ts`: it reads the single `admins` row, compares
the submitted username, verifies the password with scrypt (`N=16384, r=8, p=1`, `server/src/crypto.ts`) and otherwise
answers `401 {"error":{"message":"Incorrect username or password."}}`. That one message covers "no account", "wrong
username" and "wrong password", so it cannot tell the owner which of them happened. Two facts produced the report:

1. The account in the database the preview served was `operator`, created by the previous session's verification; its
   password was not one the owner had ever set, so any credential the owner typed was rejected.
2. The sign-in form itself pre-filled a **fabricated username `admin`** (`web/src/pages/Auth.tsx`:
   `useState(setupRequired ? '' : 'admin')`), a name the gateway never seeds. Typing a correct password into that form sent
   `username=admin` and was rejected with exactly the reported message.

Reproduced on a throwaway instance (`NDG_DATA_DIR` in `/tmp`, never the repository's data directory) holding an account
named `operator`: `POST /api/auth/login` with `username=admin` and the correct password → `401 {"error":{"message":
"Incorrect username or password."}}`; the same password with `username=operator` → `200` and a session. In the browser the
form showed `admin` in the username field and submitting the correct password produced that exact error; after the fix the
field is empty and the same password signs in to the dashboard.

**Auth path, cookies and CSRF (observed on the same throwaway instance).**

- The UI reaches the API through Vite's dev proxy (`NDG_API_TARGET`, default `http://127.0.0.1:8787`), so the browser sees a
  single origin and there is no cross-origin cookie problem; the packaged Windows build serves UI and API from one process
  (`NDG_WEB_DIST`).
- A successful `POST /api/auth/login` answered `200` and set `ndg_session=<redacted>; Path=/; HttpOnly; SameSite=Lax` plus
  `ndg_csrf=<redacted>; Path=/; SameSite=Lax` — no `Secure` unless `NODE_ENV=production`, and `Max-Age` only with "stay
  signed in".
- `GET /api/auth/session` with that cookie answered `{"authenticated":true,"setupRequired":false,"username":"operator"}`;
  an admin `GET /api/system/settings` answered `200`; the same `PATCH` without `x-csrf-token` answered `403
  {"code":"csrf_failed"}` and with the double-submit header `200`. The session and CSRF layers are intact, so the owner's
  rejection came from the credentials, not from cookies, CORS or CSRF.

**Repair (one UI change, no data touched).**

`web/src/pages/Auth.tsx` no longer pre-fills a username and its placeholder reads `Your username` (§4.7). A fabricated
default account name contradicts the single-administrator rule (AGENTS.md, "The administrator account") and makes a correct
password look wrong. Nothing else changed: no route, no credential, no schema, no seed.

**Safe recovery for the owner (nothing was done on their behalf).**

1. **In this preview:** the sign-in page offers **Create your administrator account** (`setupRequired: true`, no `admins`
   row). Submitting that form is the registration — the username and password entered become the only account this gateway
   has. It is deliberately left for the owner; this session created, reset and seeded nothing.
2. **Durably:** the preview's database is sandbox-local and is lost when the sandbox is recreated. The durable home is the
   installed Windows application, whose data lives in `%APPDATA%\Neverdark Gateway\data` and survives restarts, upgrades and
   uninstallation (§8).
3. **If a data directory ever holds an account whose password is lost:** `NDG_DATA_DIR=<dir> npm run admin:reset -w server`
   (`server/src/scripts/admin.ts`) replaces the credentials and deletes every session while keeping providers, routes,
   keys, usage and settings. It was not run here and must not be run without the owner's approval.

**Not done, deliberately:** no password reset, no second administrator, no data deleted or overwritten, and no provider,
route, key or usage record changed — there was nothing to preserve in this environment, and the only database that exists
is the empty one the application initialises itself on first start.

**Regression after the change:** `npm test` — 5 files, **51 tests passed** — and `npm run typecheck` clean for `server` and
`web` on the branch tip carrying this text.

### 5.9 Onboarding wizard and application menu — what was actually verified (2026-12-31, 0.2.1)

All rows below were observed in this phase; nothing is inferred from the code. **The provider used for every wizard check
was a local mock OpenAI-compatible upstream (`/v1/models` returning two model ids, `/v1/chat/completions` answering), not a
live vendor API** — no real provider credential exists in this environment, so no live vendor call was made.

**Onboarding wizard in a real browser.** The gateway was run from source (`server/src/index.ts`) with a throwaway
`NDG_DATA_DIR`, the production `web/dist` build and the mock upstream, and the wizard was driven in headless Chromium
(Playwright, installed outside the repository in `/tmp`) through the real UI controls. 20 assertions passed with **0 browser
console errors**:

| Check | Result |
| --- | --- |
| Auto-launch | Submitting "Create your administrator account" signed in and the app navigated itself to `/setup` (`wizard.autoLaunch` true on a fresh install). |
| Administrator | Step showed "Signed in as operator", "1 of 1" administrators and "exists" — the existing account is recognised, no second account is offered. |
| Provider | Adding the mock endpoint and running the connection probe showed "The endpoint answered in …" and the provider badge `verified` (stored `lastTestOk`). |
| Models | Two models were discovered from the upstream catalogue; each showed "No price configured — cost is unknown, not zero". |
| Leave and resume | "Leave setup" landed on the dashboard, which showed "Resume guided setup" and kept the existing "Getting started" checklist; a page reload did **not** reopen the wizard; "Resume guided setup" returned to the step it was left on (Models). |
| Routing | A target was added from the discovered models and the alias `default` was created. |
| AI client | Choosing Claude Code and "Issue key" created a `ndg_…` key shown once with the copy note. |
| First request | "Send test request" through the route streamed "Hello from the gateway." and reported `completed`; the gateway recorded one successful `/api/playground/chat` request for alias `default`. |
| Completion | The Done screen said every step is backed by stored configuration; "Open the dashboard" landed on `/` with the checklist at **6/6** and no "Resume guided setup" button; `wizard` read `completedAt` set, `autoLaunch: false`, `resumable: false`. |
| Restart persistence | The gateway process was killed and restarted on the same data directory: the checklist stayed 6/6, `wizard.completedAt` and `step: complete` survived, the client key, route and verified provider remained, and the recorded request was still there. |

**Packaged application (Linux build of the same Electron configuration, under Xvfb).** The shell was packaged with
`electron-builder --linux dir` from this branch's `desktop/src/main.js` (with the Linux `node` and Linux
`better_sqlite3.node` in the payload) and driven under Xvfb in a container; the menu was read from the running application's
own main process through Electron's inspector (`Menu.getApplicationMenu()`), not from source:

| Check | Result |
| --- | --- |
| Window | One X11 window titled `Neverdark Gateway`; no `xdg-open`, Chrome or Firefox process started. |
| Menu in the packaged build | `isPackaged: true`, `version: 0.2.1`, name `Neverdark Gateway`. File: Close window, Open data folder, Open log folder, Exit. Edit: Undo, Redo, Cut, Copy, Paste, Select all. View: Reload, Reset zoom, Zoom in, Zoom out, Toggle fullscreen — **no "Toggle developer tools"** (the dev-only item is absent). Help: About Neverdark Gateway, Open project page. |
| Reload | Invoking View → Reload left **one** gateway process with the **same pid** and the same pid file — no second backend. |
| Exit | Invoking File → Exit exited the shell; the gateway log recorded `shutting down (stop requested by the desktop application)`, **0** gateway processes remained and the pid file was removed. |
| Relaunch | Launching again on the same data directory opened one window and one gateway; `/api/auth/session` reported `setupRequired: false` (the administrator created before the restart was recognised). |
| Close window | Invoking File → Close window exited the shell, stopped the gateway cleanly (same shutdown log line), left **0** gateway processes and removed the pid file. |

**Packaged Windows installer (structural checks only — it was not run on Windows).** Rebuilt on 2027-01-01 from this
branch: `releases/windows/Neverdark-Gateway-Setup-0.2.1.exe`, **139,687,508 bytes**, SHA-256
`1e2ebf9288fd87225a0957d9219d7da5419739caffe7ce32154aee1498275812`. This replaces the earlier 0.2.1 build of this phase
(139,703,591 bytes, `4061a617…c679b4`), whose payload predated the optional-onboarding and universal-client work; the old
numbers are stale and only that build's browser and Xvfb evidence above still stands, because the shell and gateway code it
exercised is unchanged.

- `sha256sum -c releases/windows/SHA256SUMS.txt` printed `Neverdark-Gateway-Setup-0.2.1.exe: OK`.
- `7z l` reports `Type = Nsis`, `Method = LZMA:23`, `SubType = NSIS-3 Unicode`, **115 files**, 466,959,765 bytes unpacked;
  `makensis` recorded `Install data: 467005136 bytes`, `Compressed data: 139557968`, `Total size: 139687508 (29.8%)`.
- The packaged UI is current: `resources/payload/app/web/dist/**` is byte-identical (`diff -r`) to a fresh
  `npm run build -w web` on this branch (`index.html`, `assets/index-CqV8Q8R0.css`, `assets/index-Ba4SeJW2.js`), and the
  bundled server (`resources/payload/app/server/index.mjs`) contains `onboardingWizard`.
- `resources/app.asar` holds `/package.json` (`0.2.1`), `/src/main.js` (byte-identical to `desktop/src/main.js`, i.e. the
  new menu), `/src/gateway.js` and `/src/splash.html`. "Toggle developer tools" appears in that file only inside the
  `app.isPackaged ? [] : […]` branch, so the packaged menu does not offer it.
- The payload was staged at 07:27 from a source tree with no file newer than it, and `electron-builder --win dir` copied it
  into `resources/payload` unchanged.
- Delivered as `Neverdark-Gateway-Setup-0.2.1.zip` (139,687,980 bytes, the `.exe` stored uncompressed plus
  `SHA256SUMS.txt`) because the delivery tool refuses `.exe` uploads; the archived `.exe` has the same SHA-256.

**Not verified here:** running the 0.2.1 installer on Windows (NSIS wizard, per-user install, shortcuts, SmartScreen,
uninstaller, upgrade over an installed build, Chromium on a Windows kernel, the Windows `node.exe` +
`better_sqlite3.node` pair under the shell, native Windows menu rendering and keyboard behaviour); a live provider call in
the wizard or from the packaged build; the Edit and zoom/fullscreen menu items under a real desktop session (they rely on
Electron's standard roles and were not driven under Xvfb); and the "About" dialog's appearance.

### 5.10 The signed updater — what was actually run (2027-01-01, this session)

**The unit and integration suite** — `server/test/updates.test.ts`, **43 tests, all passing** (`npm run test -w server`).
They run the real manifest verifier, the real downloader and the real manager against a real loopback HTTP feed with real
Ed25519 signatures and real bytes; only the feed and the installer launch are controlled. Coverage, by the describe block
the test sits in:

| Group | What the tests prove |
| --- | --- |
| The shipped trust anchor (2) | A production public key is embedded; the test fixture's key is a different key and a manifest signed with it is refused by the shipped build. |
| Version comparison | Semver ordering including prereleases. |
| Update feed configuration (3) | Defaults to the GitHub Releases feed; refuses a local/HTTP feed without `NDG_UPDATE_ALLOW_TEST_FEED=1`; labels a test feed. |
| Manifest signature verification (4) | Accepts a signed manifest; rejects unsigned, tampered-after-signing, and signed-by-another-key. |
| Manifest assessment (6) | Accepts a newer compatible build; same version → up to date; too old → `incompatible_version`; other platform; other product, unknown schema, bad checksum; plain-HTTP installer refused unless test feed. |
| Checking for updates (7) | No update when the feed serves the installed version; available with signed metadata; **never downloads while checking**; no trust key → `not-configured` and no update; invalid signature rejected; invalid manifest vs unreachable server reported differently; unreachable server does not break the app. |
| Downloading an installer (5) | Real byte progress against a known size; honest indeterminate percentage with unknown size; wrong checksum discarded; truncated artifact discarded; interrupted transfer fails and leaves no partial file. |
| Manager: download and install (8) | Refuses to download before an update is verified; downloads, verifies and keeps the installer; cancelled download keeps the offer; will not install without an explicit download and needs the desktop app; launches only the verified artifact and records the pending installation; failed launch leaves the installation alone; refuses an artifact changed on disk after verification. |
| Restart, confirmation and recovery (3) | Confirms only when the process comes back on the new version; reports an installation that never took; leaves the user data directory untouched apart from its own state. |
| Automatic checking (3) | Off by default and does not check on its own; checks when enabled and still never downloads; does not re-check before the interval. |

**The end-to-end signed local-feed run** — a one-off script in `/tmp` (not in the repository) against a **real gateway
process** (`node --import tsx server/src/index.ts`) with `NDG_UPDATE_FEED_URL` pointing at a loopback feed,
`NDG_UPDATE_ALLOW_TEST_FEED=1` and `NDG_DESKTOP_SHELL=1`, and a manifest signed with the owner's real private key
(`scripts/update-sign.mjs`). **13/13 checks passed:**

- the manifest was signed with the operator key (non-empty 64-byte Ed25519 signature);
- `GET /api/system/updates` reported `installedVersion: 0.2.2`, `state: idle`, `autoCheck: false`,
  `trustKeyFingerprint: 3c52fbf2fa6907df` (the embedded key);
- `POST …/check` discovered `0.2.3` with `state: available` and `testFeed: true`, and the feed log showed **only**
  `/update-manifest.json` — the installer was not requested;
- a manifest with `version` changed to `0.9.9` after signing was rejected with `signature_invalid` and advertised no
  update; restoring the signed manifest made it available again;
- `POST …/download` answered `202`; polling showed `state: downloaded` with `progress.receivedBytes = 524288` of
  `524288` against the real artifact;
- `POST …/install` answered `200` (`state: restarting`), and the gateway printed
  `NDG_UPDATE_INSTALL <data dir>/updates/Neverdark-Gateway-Setup-0.2.3.exe`;
- the handed-off file exists inside the data directory, is **524,288 bytes**, and its SHA-256 equals the checksum in the
  signed manifest.

**The 0.2.2 installer** — built with `packaging/windows/stage.sh` then `packaging/windows/build-installer.sh`
(`makensis` in a Debian container, as the script does when `makensis` is not on the host). `sha256sum -c
releases/windows/SHA256SUMS.txt` printed `OK`; the PE header is `MZ`/`PE`; `7z l` reports an NSIS installer of
**118 files**; the extracted payload contains `resources/payload/update-public-key.txt` with the public key above and no
PEM private key anywhere in the installer contents; the bundled server contains the embedded public key and
`NDG_UPDATE_INSTALL`; `resources/app.asar` contains `NDG_UPDATE_INSTALL` and `update-public-key.txt`; the packaged UI
contains the update card ("Download and Install"); `resources/payload/app/package.json` says `0.2.2`. Exact size and
SHA-256 are in §8.

**Not verified here:** a real update installed on Windows (the installer replacing a running installation and the new
version starting); a download over the real GitHub Releases feed (nothing is published); and a genuinely unknown-size
server in the packaged build (the unknown-size path is covered by the unit test against the real downloader).

---

### 5.11 Version 0.2.3: key rotation, as run on 2027-01-01

| Command | Result |
| --- | --- |
| `npm run typecheck` | clean (server and web) |
| `npm run test -w server` | 11 files, **146 passed**, 0 failed (47 updater tests) |
| `npm run test:desktop` | **7 passed**, 0 failed |
| `npm run acceptance` | **19 passed** (onboarding 10/10, clients 9/9) |
| `npm run build` | succeeded, 1627 modules |
| `packaging/windows/stage.sh` and `build-installer.sh` | installer built (§8) |
| Signed local-feed run (one-off script, not committed) | **16 passed**, 0 failed |

The local-feed run used the **server bundle and public-key file extracted from the installer**, run by Linux Node with
Linux `node_modules`, and manifests signed with the new production key (platform `linux-x64`). Observed: auto check off and
no feed traffic at start; a signed 0.2.4 discovered; only the manifest requested before consent; the real installer file
(139,666,283 bytes) downloaded with advancing progress and matching SHA-256; the `NDG_UPDATE_INSTALL` line only after
verification and Install. Rejected without download or handoff: a manifest altered after signing, signed by the test
fixture key, signed by another key, with a zeroed signature, unsigned, or for another platform. A wrong checksum and a file
altered after download both ended in `checksum_mismatch` with no handoff. The lost old private key cannot sign anything, so
"signed with the old key" is represented by a freshly generated other key plus a check that the retired public key does not
verify new signatures.

**Not verified:** anything on Windows (§8), including the Electron shell launching an installer.

---

## 6. Outstanding work

Prioritised. Nothing here is started unless it says so.

1. **Windows acceptance run** — install `Neverdark-Gateway-Setup-0.2.3.exe` (§8: take the session's zip artifact, or
   build it with the two scripts) on a Windows 10/11 machine and confirm what Linux could not
   cover (§5.5, §5.9): the NSIS wizard and per-user install, the Start menu shortcut and the optional desktop one,
   first-run setup **inside the application window** including the guided wizard with a real provider key, the window
   opening without a console window and without a browser, closing the window ending `node.exe` in Task Manager, a second
   launch focusing the existing window, a restart keeping the data, the native Windows menu bar (File/Edit/View/Help, no
   developer tools in the installed build, Exit and Close window stopping `node.exe`), an upgrade over an installed 0.2.0
   or 0.1.0 build (its data kept), the manual 0.2.2 to 0.2.3 upgrade (§12.8), an **in-app update installed on Windows** (a signed manifest from a test feed or a
   real release, downloaded, verified, the installer replacing the running application and the new version starting and
   confirming itself), and the uninstaller's removal of files, shortcuts and registry entries while keeping
   `%APPDATA%\Neverdark Gateway` unless asked. Code signing is not configured, so expect a SmartScreen warning.
2. **Merge pull request #1** so `main` stops being README-only. It is open and mergeable; it needs the owner's merge, not
   more code.
3. **Verify the Jael integration for real** — needs the Jael application. Run it against a provisioned key, record the
   exact configuration that works in `server/src/clients/registry.ts`, and only then move its status off `unverified`.
4. **CI implemented.** See §13 for verification and limitations.
5. **Streaming usage gaps** — upstreams that never send a usage block record zero tokens and therefore zero cost. A
   property of those servers; document rather than guess.
6. **Unpriced cloud models cannot be budgeted** — they are refused for budgeted keys instead of being undercounted;
   giving them a price is the operator's job.
7. **No live provider call has been made from the packaged build, and the wizard was verified against a mock upstream
   only** (§5.5, §5.9) — both need a real provider credential. The wizard's provider test, model discovery and first
   request were exercised end to end against a local mock OpenAI-compatible server, which proves the code path but not a
   particular vendor's API.
8. **`initialize-development-environment`** remains an unmerged alternative implementation. Do not delete it without the
   owner's approval; do not try to reconcile it into this branch.

9. **No automated UI coverage.** The settings centre, the theme switch and the checklist were exercised by hand (§5.6); no
   browser harness exists, so a regression in them is only caught by using the app. Adding one is unstarted work.
10. **Session lifetime applies to sessions created afterwards.** An existing cookie keeps its expiry; that is intentional
    and stated in the UI, not a defect.
11. **Restore is manual by design.** There is no restore control: stop the gateway, copy a backup over `neverdark.db`, start
    again (§3.11). Do not add a button that swaps a live database.
12. **The 0.2.3 desktop installer is built but cannot be committed.** At **139,666,283 bytes** it is above GitHub's 100 MB
    per-file limit, so the binary is a local build product and not part of the branch; `git` leaves it out. The repository
    carries what reproduces it (scripts, icon, installer script), the build commit and the recorded size and SHA-256 (§8).
    Two ways to get the file to a tester: build it with `packaging/windows/stage.sh` then
    `packaging/windows/build-installer.sh`, or upload the built `.exe` to a GitHub **Release**, whose assets allow up to
    2 GiB each — a release is a publishing step, so it needs the owner. Rebuilding on another machine changes the SHA-256
    (NSIS output is not byte-reproducible), so re-record it there.
13. **Build output is no longer tracked.** `releases/windows/win-unpacked/` and `releases/windows/*.exe` are gitignored
    (§2); commit `8d4c734` had accidentally committed ~200 MB of the unpacked Electron application, which was removed from
    the tree afterwards. It remains in that commit's history and cannot be removed without rewriting history, which this
    repository does not do.
14. **The update feed is unpublished.** No GitHub Release or tag exists, so
    `releases/latest/download/update-manifest.json` answers 404 and Check for updates honestly reports that no feed was
    found. **The owner must hold two backups of the private signing key** outside this repository and outside any
    disposable sandbox (§12.4); this document cannot confirm that they exist.
15. **The Base44 preview's database is sandbox-local.** It is created on first start in `data/` (gitignored) and is lost
    when the sandbox is recreated, taking any account created there with it. The durable data location is the installed
    Windows application's `%APPDATA%\Neverdark Gateway\data`; a preview account is a scratch account, not the owner's
    long-term one (§5.8).

Known defects: none recorded beyond the items above. There is no known failing test.

---

## 7. Important decisions

| Decision | Why |
| --- | --- |
| `initial-project-setup` is the baseline, not `initialize-development-environment` | Only it has a complete tested application (routing, adapters, admin API, UI, tests). The other branch's two implementations cannot be reconciled without discarding one. |
| The gateway stays client-neutral; clients are described by a registry, not by gateway branches | A client-specific request path cannot scale to many clients and leaks product assumptions into routing. The registry has no ranking flag; no client is presented as the flagship. |
| A client **owns** its key (`api_keys.client`); the user-agent guess is only `clientLabel` | Attribution and budgets must be based on who actually holds the key, not on a spoofable header. |
| No fabricated client configuration: `unverified` clients carry `body: null`, `connect: null` | Shipping invented configuration is worse than admitting it is unknown; it produces broken setups that look supported. |
| Unknown price ≠ zero price; budgeted keys refuse unpriced models (`402 unpriced_model`) | The pre-fix behaviour let paid usage pass uncounted against a budget, which is a silent cost leak. |
| No seeded administrator, ever | First-run setup claims the account; shell access (`npm run admin:reset -w server`) is the only recovery path. Default credentials would be a backdoor. |
| The sign-in form never pre-fills a username | The gateway has no default account name, so a pre-filled `admin` made a correct password look wrong and produced the "Incorrect username or password." report (§4.7, §5.8). The field starts empty. |
| Message content is never stored | Privacy by construction; the audit trail is metadata only. |
| Rejected: rewriting the gateway around a specific client (Jael) | Reverses the client-neutral constraint and couples the product to one integration whose configuration is not even verified. |
| Rejected: treating a missing price as free | The defect fixed in `724f465`; do not reintroduce a `0` default anywhere in the cost path. |
| A setting must have an effect, or it is shown as a fact | A control that changes nothing teaches the operator to distrust the screen. Listening address, rate limiting, an update check and restore are therefore explained, not offered. |
| Recording off is not accounting off | `recordRequest()` still charges spend, request count and last use to the key, so a privacy choice cannot turn into unbudgeted paid usage. |
| Retention prunes request history only | Providers, models, routes, keys, sessions and already-charged spend are configuration and accounting; a sweep that deleted them would destroy work, not history. |
| Backups, but no restore button | SQLite's online backup API is safe to run against a live database; replacing a live database is not, so restoration stays a documented stop-copy-start procedure. |
| One theme implementation over semantic tokens, dark by default | Two palettes of the same markup keep the screens honest; a second stylesheet per theme would drift. Existing installations keep the interface they were designed in. |
| The checklist is derived from stored state | Progress from a visited page would be fabricated evidence. Each step cites what the gateway has actually stored, and an already-configured gateway shows its steps ticked. |
| The Windows application is an Electron desktop shell, not a launcher that opens a browser | The rejected 0.1.0 build was a console program: the terminal *was* the application and closing it killed the gateway. A window is what a desktop application is. Electron was the only candidate that could be built from this Linux host without a second native toolchain and without a runtime the user must install separately (§4.8). |
| The shell owns the gateway's lifecycle; the gateway stays a child process | One gateway code path serves both the browser and the desktop application. The shell picks the port, waits for `/api/health`, restarts after a crash and stops it on close, so the window never shows an interface against a dead gateway. |
| The stdin shutdown contract is opt-in (`NDG_SHUTDOWN_ON_STDIN=1`) | `npm start` and `npm run dev` behave exactly as before. The closing pipe is also what stops the gateway if the shell dies, which is what makes an orphan impossible without an HTTP shutdown endpoint. |
| Per-user install, data outside the install directory, uninstall keeps data by default | The operator's database, master key, providers, keys and history must survive upgrades and uninstallation. A per-user install needs no administrator rights and matches where the 0.1.0 build installed. |
| The installer is built with `makensis`, not electron-builder's NSIS target | electron-builder's NSIS target needs Wine on Linux to generate its uninstaller; `makensis` produces the per-user installer natively, and its script is readable in `packaging/windows/installer.nsi`. |
| Build output is not versioned | The unpacked application (~450 MB) and the installer (139.7 MB / 133.2 MiB) are products of the scripts, not sources. The repository keeps the scripts, the installer script and the recorded size and SHA-256; committing the output bloated one commit by ~200 MB before it was removed (§6 item 13). |

Constraints that must not be reversed: the no-fabrication rule, metadata-only logging, encrypted credentials with masked
hints only, client-neutral request path, unknown-price handling, and the single-administrator model.

---

## 8. Delivery record

| Item | Value |
| --- | --- |
| Version | `0.2.3` |
| Milestone | Production update-key rotation and rebuilt Windows desktop installer (§4.12) |
| Branch | `windows-onboarding-menu-91ea9755ca`, on top of `96ee9bb` |
| Build commit SHA | Built on 2027-01-01 from `96ee9bb` plus the 0.2.3 changes; the commit containing this text holds them (`git log -1 -- HANDOVER.md`). |
| Artifact | `releases/windows/Neverdark-Gateway-Setup-0.2.3.exe` |
| Artifact size | **139,666,283 bytes** |
| SHA-256 | `1709e75d032144acd9b0ce7809d436652163114c0cbe6b57757671ca5c4301b2` |
| Checksum file | `releases/windows/SHA256SUMS.txt` (verified with `sha256sum -c`) |
| Direct download | A session artifact: a zip with the installer and `SHA256SUMS.txt`. No release or tag was published. |
| Inspection | `7z`: `Type = Nsis`, `SubType = NSIS-3 Unicode`, LZMA solid, **118 files**. Extracted: `update-public-key.txt` and the server bundle carry the new key; no file contains the 0.2.2 key or the test fixture public key; `app.asar` and the payload manifest declare 0.2.3; neither the production nor the fixture private key (base64 or raw seed), no sandbox secret value and no `.env`, `.pem`, database or master-key file is inside. |
| Install location | `%LOCALAPPDATA%\Programs\Neverdark Gateway` (per-user). |
| Data location | `%APPDATA%\Neverdark Gateway\data`; logs in `%APPDATA%\Neverdark Gateway\logs`. |
| Verified here | §5.11. |
| Not verified here | Installing and running on Windows: NSIS wizard, shortcuts, SmartScreen/antivirus, uninstaller, the upgrade over 0.2.2, an in-app update installing and restarting, Chromium on a Windows kernel, and the Windows `node.exe` with `better_sqlite3.node`. The installer is not code-signed. No live provider call and no production feed. |

NSIS output is not byte-reproducible: after any rebuild, record the new size and SHA-256 here.

---

## 9. Next developer instructions

**Exact starting point:** branch `windows-onboarding-menu-91ea9755ca` at the commit containing this text —
`git log -1 -- HANDOVER.md` — above `b617070` (0.2.3) and `96ee9bb` (0.2.2), `a13acf4` (in-app update system) and `8ef4f72` (0.2.2 fixes), themselves above
`windows-0.2.1-onboarding-menu`'s tip `792b56b`. Pull requests **#1**, **#2** and **#3** are still open against `main` and
must stay open and unmerged unless the owner says otherwise. Read §4.8, §4.9, §5.5, §5.9 before changing anything under
`desktop/` or `web/src/components/onboarding/`; §4.7 / §5.8 before touching `server/src/admin/auth.ts` or
`web/src/pages/Auth.tsx` (the sign-in cause is established there, and the sign-in form must never pre-fill a username);
and **§12** before touching anything under `server/src/updates/`, `scripts/update-*.mjs` or `packaging/update-public-key.txt`.

1. `npm ci && npm test && npm run typecheck` — confirm **146 server tests** (47 of them updater tests) **plus 7 desktop
   lifecycle tests** pass and typecheck is clean before changing anything. If the counts differ, the branch has moved; trust
   the run, not this table. `npm run acceptance` (19 checks) and the updater suite are the fastest way to confirm the
   gateway still behaves like a gateway.
2. Confirm the branch tip, that PR #1 is still the consolidation path, and whether this branch's pull request is open.
3. **Immediate next task:** the owner's Windows acceptance run (§6 item 1), which needs a Windows machine and the installer
   from §8 — including an in-app update installed on Windows. After that, the highest-value unstarted work is a browser harness
   for the settings centre (item 9); merging PR #1 (item 2) and the Jael verification
   (item 3) need the owner and the Jael application respectively.
4. **Updates:** never commit, log, print or package the private signing key, and never change the embedded public key
   without a migration plan for existing installations — it is the trust anchor. A local test feed is only honoured with
   `NDG_UPDATE_ALLOW_TEST_FEED=1`; production stays the GitHub Releases feed (§12.5). The production feed is unpublished
   and publishing it (a tag and a GitHub Release) is the owner's step (§12.6).
5. Repackaging after a code change: `packaging/windows/stage.sh` (writes `desktop/payload`, gitignored, and refuses to
   package a private key), then `packaging/windows/build-installer.sh` (assembles the application and compiles the
   installer into `releases/windows`, writing `SHA256SUMS.txt`). The `makensis` step LZMA-compresses ~467 MB and takes a
   few minutes. Record the new size and SHA-256 in §8 — the old numbers are stale the moment the artifact changes, and a
   rebuild elsewhere produces a different hash. Neither the unpacked application nor the installer is committed
   (`.gitignore`, §6 item 12–13).
6. Before touching the cost path, read `server/src/gateway/auth.ts`, `server/src/pricing.ts`,
   `server/src/providers/index.ts` and `AGENTS.md`; the unknown-price rule is a constraint, not a preference.
7. Before touching clients, read `server/src/clients/registry.ts`, `server/src/admin/clients.ts` and
   `server/src/gateway/capabilities.ts`; keep the request path client-neutral.
8. Add tests in `server/test/` — `gateway.test.ts` for anything on the request path, `clients.test.ts` for client
   ownership, `admin-account.test.ts` / `admin-cli-create.test.ts` for the administrator, `updates.test.ts` for anything in
   the update system.
9. **Preserve:** the layering (ingress → canonical types → routing → adapters), the additive migration style, the
   single-administrator model, metadata-only logging, and every rule in §7.
10. **Verify before you claim:** run the suite and typecheck, and exercise any UI change in a running instance. There is no
    browser test harness; UI changes are verified by using the app. Use a throwaway `NDG_DATA_DIR` when you need a signed-in
    session, so the real gateway stays unclaimed.
11. **Update this file before you finish** (§10), then commit and push it with your work.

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
| Windows packaging scripts | `packaging/windows/stage.sh` (payload), `packaging/windows/build-installer.sh` (application + installer) |
| Desktop shell: window, lifecycle, menus | `desktop/src/main.js`, `desktop/src/splash.html` |
| Gateway supervisor: port, readiness, restart, stop | `desktop/src/gateway.js` |
| Desktop lifecycle tests | `desktop/test/gateway.test.js`, `desktop/test/fixtures/fake-gateway.js` |
| Graceful shutdown contract (opt-in) | `server/src/index.ts` (`NDG_SHUTDOWN_ON_STDIN`) |
| Installer script, icon and icon generator | `packaging/windows/installer.nsi`, `desktop/build-resources/icon.ico`, `packaging/windows/icon/main.go` |
| Installer checksum (the `.exe` is not committed) | `releases/windows/SHA256SUMS.txt`, §8 |
| Operator settings (read, validate, write) | `server/src/settings.ts` |
| Request-history retention sweep | `server/src/retention.ts` |
| SQLite online backups | `server/src/backups.ts` |
| System endpoints (info, settings, diagnostics, onboarding, backups) | `server/src/admin/system.ts` |
| Theme tokens (dark default, light overrides) | `web/src/index.css` |
| Appearance preference and resolution | `web/src/lib/theme.tsx`, `web/index.html` |
| Settings screen and its cards | `web/src/pages/Settings.tsx`, `web/src/components/settings/` |
| First-run checklist | `web/src/components/OnboardingCard.tsx` |
| Repository conventions | `AGENTS.md` |
| Product description and scope | `README.md` |
| Update system (manifest, feed, download, manager, trust, state, version) | `server/src/updates/` |
| Update HTTP surface | `server/src/admin/updates.ts` |
| Update interface (banner, Settings → About → Updates) | `web/src/components/UpdateBanner.tsx`, `web/src/components/settings/UpdateCard.tsx` |
| Update key generation and manifest signing | `scripts/update-keygen.mjs`, `scripts/update-sign.mjs` |
| The public verification key that ships | `packaging/update-public-key.txt`, `EMBEDDED_UPDATE_PUBLIC_KEY` in `server/src/updates/trust.ts` |
| Update tests | `server/test/updates.test.ts`, fixture key in `server/test/fixtures/update-feed/` |

---

## 12. The signed in-app update system

Implemented in `a13acf4`, completed and keyed in this session. Everything below was observed in this repository or in the
runs recorded in §5.2 and §5.10; where something was not exercised it says so.

### 12.1 What the operator sees

1. **Installed version** — shown in Settings → About (`GET /api/system/updates` reports `installedVersion`) and in the
   update card. Nothing is checked or fetched until the operator asks.
2. **Check for updates** — a manual action (`POST /api/system/updates/check`). Automatic checking is **off by default**
   (`updateAutoCheck` in the settings table, read at the moment it matters); when the operator turns it on, a check runs
   about 30 s after start and then daily, and still never downloads or installs anything.
3. **Update available** — `UpdateBanner.tsx` shows the offered version and notes; clicking it opens the update card.
4. **Download and Install** — one explicit action (`POST /api/system/updates/download`) starts the transfer; the UI polls
   `GET /api/system/updates` and draws the **real** received-bytes progress. With no declared size the percentage is
   `null` and the bar is indeterminate; speed comes only from measured transfer, never from a timer.
5. **Verified, then handed off** — the SHA-256 of the downloaded file is checked against the signed manifest before it is
   kept, and checked **again** before it is launched. Only then does `POST /api/system/updates/install` ask the desktop
   shell to run it.
6. **Install and restart** — inside the desktop application the gateway prints `NDG_UPDATE_INSTALL <path>` on stdout;
   `desktop/src/main.js` accepts only a `.exe` inside `<data dir>/updates`, stops the gateway through the stdin contract
   and closes, the installer waits for the executable to be released (up to ~20 s), installs over it and starts the new
   version. The next start confirms the version from the recorded pending installation; an update is never marked
   successful before the process actually comes back on the new version. A failed or never-completed installation is
   reported as such and the previous installation is left in place.

### 12.2 Components

| File | Responsibility |
| --- | --- |
| `server/src/updates/manifest.ts` | Manifest shape, canonical bytes, Ed25519 verification, compatibility assessment |
| `server/src/updates/feed.ts` | Production feed URL, test-feed opt-in, manifest fetch (size-capped, timed out) |
| `server/src/updates/download.ts` | Streaming download with measured progress, SHA-256 and size verification, no partial file left behind |
| `server/src/updates/manager.ts` | The state machine: idle → checking → available → downloading → downloaded → restarting, plus `failed`, `not-configured`, `updated` |
| `server/src/updates/trust.ts` | Where the public key comes from (`NDG_UPDATE_PUBLIC_KEY`, `NDG_UPDATE_PUBLIC_KEY_FILE`, staged file, embedded) |
| `server/src/updates/state.ts` | `<data dir>/updates/state.json` — the pending installation and last confirmation |
| `server/src/updates/version.ts` | Semver comparison, including prereleases |
| `server/src/updates/index.ts` | The process singleton, the desktop handoff, the auto-check timers |
| `server/src/admin/updates.ts` | `GET /api/system/updates`, `POST …/check`, `…/download`, `…/cancel`, `…/install` (all admin-only) |
| `desktop/src/main.js` | The `NDG_UPDATE_INSTALL` handoff: path containment, launch, shutdown, restart |
| `packaging/windows/installer.nsi` | Waits for the running executable to be released instead of overwriting a locked file |
| `scripts/update-keygen.mjs`, `scripts/update-sign.mjs` | Key generation (refuses any path inside the repository) and manifest signing |

### 12.3 Manifest format and signature

A manifest is one JSON object (max 64 KiB):

```json
{
  "manifestVersion": 1,
  "product": "neverdark-gateway",
  "version": "0.2.3",
  "platform": "win32-x64",
  "minimumVersion": "0.2.0",
  "downloadUrl": "https://github.com/osteltv/neverdark-gateway/releases/download/v0.2.3/Neverdark-Gateway-Setup-0.2.3.exe",
  "size": 139716292,
  "sha256": "<64 lowercase hex>",
  "releasedAt": "2027-01-01T00:00:00Z",
  "notes": "…",
  "signature": "<base64 Ed25519 signature>"
}
```

- **Canonical bytes** — `canonicalManifestBytes()` in `manifest.ts`: the object with `signature` removed, keys sorted
  recursively, compact JSON, UTF-8. The signer imports the same function, so the two cannot drift apart.
- **Signature** — Ed25519 over those bytes, base64 of the 64 raw bytes. Verified **before any field is used**; an
  unsigned, malformed or mismatching signature rejects the whole manifest.
- **Assessment** — after the signature: manifest schema must be 1, product must be `neverdark-gateway`, the platform must
  match this installation (`win32-x64` on Windows x64), the version must be valid semver, the installation must be at
  least `minimumVersion`, the URL must be HTTPS (HTTP only for an explicitly allowed test feed), the SHA-256 must be 64
  hex characters, and the version must be newer than the installed one (`up-to-date` otherwise).
- **Size** may be `null`; the download then reports an indeterminate percentage rather than inventing one.

### 12.4 Key handling

- **The private key never enters this repository, the installer or the build output.** It is created with
  `node scripts/update-keygen.mjs --out /path/outside/the/repo/neverdark-update-signing-key.pem`, which writes mode-0600 and **refuses**
  any path inside the repository. It is not printed, logged, packaged or committed. `.gitignore` ignores
  `*update-signing-key*.pem` and `*-signing-key.pem`; `packaging/windows/stage.sh` fails the build if a PEM private key
  is found anywhere in the staged payload.
- **The public key that ships** (since 0.2.3), embedded in `server/src/updates/trust.ts` and copied into the payload from
  `packaging/update-public-key.txt`:
  `FYgEFrYeXpc3+sWd0UiEL+e1Rwj9g2+MA04Atw3Ye1A=`.
  SHA-256 of its SPKI: `0a9c24546d6460debd5b197e7c85b275c19d33c5a73b83ce51a953bad14eaf9b` (the application shows the first 16 characters, `0a9c24546d6460de`). The desktop shell
  passes the staged file's path as `NDG_UPDATE_PUBLIC_KEY_FILE`.
- **Trust chain.** Offline private key → signature over the canonical manifest bytes → embedded public key verifies it →
  the signed `sha256` verifies the downloaded installer, before it is kept and again before it is launched.
- **Retired key.** `3TszidxO2PEe8DCXZP63EPg2wkcumMUrh5s00o4AEtw=` (0.2.0–0.2.2 era, fingerprint `3c52fbf2fa6907df`) is not trusted any more.
- **No trust key means no updates.** With none of the three sources configured the manager reports `not-configured` and
  refuses every manifest; it never falls back to an unsigned manifest or to a test key. Two tests prove that the shipped
  build embeds a production key and that a manifest signed with the test fixture's key is refused by it.
- **The test fixture key** at `server/test/fixtures/update-feed/test-signing-key.pem` is a throwaway key that exists only
  so the updater suite can sign its own manifests. Its public half is *not* the shipped trust anchor, it is not staged by
  `stage.sh`, and it is not in the installer.
- **Backup and recovery.** Keep at least two copies of the private key in separate secure places (for example a password
  manager entry and an encrypted offline volume), none of them in this repository, a build machine's image or a disposable
  sandbox. Check a restored copy by comparing its derived public key with the one above
  (`openssl pkey -in <key> -pubout`). The location is deliberately not recorded here. **There is no recovery from a lost
  key**: it means another rotation and another manual install for every user.

### 12.5 The local test feed and its isolation

- The production feed is the GitHub Releases URL in `feed.ts`:
  `https://github.com/osteltv/neverdark-gateway/releases/latest/download/update-manifest.json`. Nothing in this repository
  publishes a release, tag or manifest, and none was published in this session.
- `NDG_UPDATE_FEED_URL` overrides the feed. If the URL is `http:` or a loopback host it is treated as a **test feed** and
  is only honoured when `NDG_UPDATE_ALLOW_TEST_FEED=1` is also set; otherwise the check fails with `feed_invalid`. The
  status reports `testFeed: true` so the interface can label it.
- Neither variable is set by the desktop shell or the installer, and `stage.sh` does not copy a test feed into the
  payload, so a shipped build can only talk to the production feed.

### 12.6 How a release will be signed (not done here)

1. Build the installer for the new version (§8), so its real size and SHA-256 are known.
2. Write `update-manifest.json` with that version, `platform: "win32-x64"`, the real `size` and `sha256`, the HTTPS
   `downloadUrl` of the asset in the GitHub Release, and a `minimumVersion` no older than what the update may be applied
   over.
3. Sign it: `npm run update:sign -- --manifest update-manifest.json --key /path/to/restored-private-key.pem` —
   the same canonical-bytes function the gateway verifies with.
4. Create a GitHub **Release** for `osteltv/neverdark-gateway` (a tag, the installer asset, and the signed
   `update-manifest.json` as a second asset). `releases/latest/download/update-manifest.json` then resolves to it. This
   is a publishing step and needs the owner.
5. Never regenerate the key pair to "fix" a signing problem: the public key is compiled into every installed build.

### 12.7 Limits

- No release has been published, so the production feed answers 404 today and a real user's Check for updates reports
  "no update feed was found". That is the honest state, not a defect.
- The update applies to the **Windows desktop application**. A gateway started from a terminal or a browser reports that
  installing needs the desktop application (`canInstall: false`) instead of pretending.
- No Windows machine was available, so the installer handoff was verified as far as Linux allows: the gateway's handoff
  line and the verified artifact on disk (§5.10), the desktop supervisor's launch path in `desktop/test/gateway.test.js`,
  and the installer's in-use wait by inspection. Running a real update on Windows 10/11 is still the outstanding
  acceptance step (§6 item 1).

### 12.8 One-time migration from 0.2.2 and earlier

An installation up to 0.2.2 trusts only the retired key, so **it cannot update itself to 0.2.3 or later**. There is no
signature bypass and no trust-on-first-use. Each user does this once:

1. Get `Neverdark-Gateway-Setup-0.2.3.exe` from the owner over a trusted channel and check its SHA-256 (§8).
2. Close the application and copy `%APPDATA%\Neverdark Gateway` somewhere safe.
3. Run the installer over the existing installation. Do not uninstall first.

The installer replaces program files only. Account, settings, provider credentials, client keys, routes and request history
live in `%APPDATA%\Neverdark Gateway`, which it does not touch (read from `installer.nsi`; not yet run on Windows). From
0.2.3 on, updates are verified with the new key.

## 13. GitHub Actions CI

`.github/workflows/ci.yml` runs **Gateway CI** on pushes to and pull requests targeting
`windows-onboarding-menu-91ea9755ca`. A new run cancels older runs for the same ref. The Ubuntu 24.04 job uses
Node 22 (root minimum 20.11), caches npm downloads by the root lockfile and has a 15-minute timeout.
In GitHub, open **Actions → Gateway CI → run → verify** and expand a named step for its output. After dependency
setup, each check runs even if an earlier check fails. Any failed check fails the job.

Local Ubuntu (WSL) verification against 0.2.3, Node 22.23.2, in workflow order:

| Command | Result |
| --- | --- |
| `npm ci --no-audit --no-fund` | Passed on Windows. See WSL note below. |
| `npm run test -w server` | 146 passed, including 47 updater tests |
| `npm run test:desktop` | 7 lifecycle tests passed |
| `npm run acceptance` | 19 passed (10 onboarding, 9 clients) |
| `npm run typecheck -w server` | Passed |
| `npm run typecheck -w web` | Passed |
| `npm run build` | Production web build passed |

`actionlint` 1.7.12 passed locally. Check GitHub for the hosted result. Native Windows also passed server,
acceptance, `npm run typecheck` and build, but only 6/7 desktop tests passed. The unexpected-exit test observed
a null signal instead of SIGKILL on Windows. No tests were changed. CI does not cover installed Windows acceptance.

Only `contents: read` is granted. Checkout credentials are not persisted. Tests use local fixtures, mock providers
and a test signing key. No operator secrets, production signing material, installer packaging, artifact uploads,
publishing or deployment are needed.

In WSL, esbuild's postinstall returned ETXTBSY. Local verification used `npm ci --ignore-scripts --prefer-offline
--cache <local-npm-cache> --no-audit --no-fund` followed by `npm rebuild better-sqlite3`.
The build passed with Linux npm on PATH after the nested command initially picked up Windows npm. CI uses standard
npm ci on native Ubuntu.

### 13.1 Desktop unexpected-exit portability

Resolved the Windows discrepancy recorded above. After `process.kill(pid, 'SIGKILL')`, the test now checks
both values delivered by the supervisor. Native Windows reports code 1 and no signal. Ubuntu reports
SIGKILL and no exit code. The uptime and PID-file cleanup assertions remain intact. No runtime code changed.

Node 22.23.2 passed all 7 tests with 0 failures and 0 skips on each platform. Native Windows ran
`npm run test:desktop`. Ubuntu 26.04 under WSL ran its equivalent `node --test desktop/test/gateway.test.js`.
Installed Windows acceptance remains outstanding (§6 item 1).

### 13.2 Desktop ownership, update handoff and setup
The packaged shell checks its child PID and launch instance, skips occupied ports and ignores stale PID records.
Verified installer paths travel via private child IPC. Standard output is no longer a command channel.
NSIS waits for the target executable to unlock or aborts. Retaining data is the default uninstall choice.
The banner refreshes local status without requesting a feed check. Guided setup keeps drafts on failed saves.
Native Windows passed 8/8 lifecycle tests. After npm run build, python scripts/test-desktop-ui.py passed
both Edge regressions with an isolated profile (requires existing Python Playwright and Edge).
The Windows CI job runs the unpacked build without publishing. Installed Windows acceptance remains separate.

### 13.3 Gateway controls and recovery
Client rotation keeps existing budgets when omitted. Explicit zero still means unlimited. Settings > Usage
sets a shared per-key fixed minute limit (default 120). Missing stream usage is distinguished from zero.
Disabled aliases no longer fall through to matching models. Credentialed compatible provider probes require
anonymous rejection or OpenRouter's authenticated key endpoint. Launcher detection only checks host PATH.
Settings > Storage offers optional scheduled copies (seven retained) and password-confirmed restore at startup.
Only authenticated local snapshots with matching schema are accepted. Current credentials for the administrator,
key hashes, budgets and spend are retained. Sessions end. Keep the master key and adjacent .mac files safe.
The Windows hosted runner launched and closed the unpacked desktop twice at 5fd6e8c. The Linux test fixture
now waits for its listener to exit before reusing its port. Native desktop 8/8, server 154/154,
acceptance 19/19, both typechecks and web build passed.

### 13.4 Explicit tool and endpoint permissions
Settings and provider controls now distinguish unknown prices from zero. Model permissions are off by default.
Enable native Responses (foreground text input, no storage), embeddings, image generations or speech in
Providers only for models supporting those endpoints. They require one target, do not retry and reject
streaming. Budgeted keys may use priced embeddings only among these additions. Uploads are unsupported.
MCP tools require administrator authentication, CSRF, confirmation and a current discovery result.
Only supported schemas and text results are accepted. Check remote effects before retrying any failed call.
The desktop now acknowledges installer launch over IPC. Failure keeps the gateway running.
Local tests passed on Node 22.23.2 (156 server, 9 Windows lifecycle, 19 acceptance). Both typechecks,
web build and Edge regressions passed. Hosted Windows checks exercise the unpacked executable separately.
No installed upgrade or live-provider acceptance is implied.

### 13.5 Windows setup recovery
Setup extracts to a sibling directory and checks the shell, gateway, web UI and public trust file before activation.
The previous directory is restored on a failed activation rename. If interrupted between renames, rerun setup
with the same destination. A conflict with an existing .ndg-previous directory requires manual inspection.
Uninstall checks its registered location. The CI installer test uses inert fixture files only, distinct from
the unpacked desktop test. Actual Windows 10/11 installation, live updates and old-version migrations remain pending.

### 13.6 Provider errors and UI recovery
Absent or malformed token counts no longer turn into measured zero usage in adapter results.
Upstream HTTP error bodies are discarded to protect credentials. The update banner automatically recovers
from lost local status, and the setup wizard offers retry after an initial load failure.
Native Windows passed 9 desktop and 157 server tests, 19 gateway acceptance checks, both typechecks,
the production web build and both Edge regression scenarios. The Windows job now also runs those browser tests.
At 289a3a8 the hosted Windows unpacked executable passed startup, admin setup, skipped onboarding,
session persistence, logout/login, single instance and shutdown checks. NSIS fixture tests passed fresh install,
incomplete upgrade rejection, complete replacement and removal retaining profile data. Neither constitutes a
production installer or signed update acceptance run on Windows 10 or 11.

### 13.7 Key budgets, MCP and activation
Legacy unlimited zeros migrate once to internal -1. Send unlimited explicitly as a string or 0 to deny inference. MCP checks every connection and returns resources as inert data. Setup requires an isolated packaged startup check before removing the previous program. Native lifecycle 9/9 and focused MCP/settings 26/26 passed. Hosted fixture and real Windows installer acceptance are separate.

### 13.8 Native endpoints and key reservations
Opt-in single-target stateless Responses supports streaming and local function definitions. Multipart image edits, variations, audio transcription and translation require model permission. Media and Responses require unlimited keys. Limited keys reserve a full published context per priced fallback, one request at a time. Missing usage, interrupted requests or ambiguous multiple attempts retain a hold. Verify actual provider charges and completion before using Reset spend. Windows checks known Cursor and npm launcher folders as well as PATH. Local server 164/164, acceptance 19/19, both typechecks and build passed.

### 13.9 Localization in progress
web/src/i18n/catalog.json contains 47 shared labels plus request count forms for all 44 requested locales. All 43 non-English catalogs require native-speaker review. Settings > General > Appearance changes the language for this browser profile. A local preference cookie also supports loopback port changes. Edge exercised switching, reload, restored context, direction and sidebar width. Page-specific prose, errors and native desktop surfaces still need translation. Packaged restart and upgrade persistence remain unverified.

### 13.10 Language selection before sign-in and native menus
61 web messages plus count forms and 21 packaged menu labels per locale. The same language preference drives Electron menus without renderer privileges. All non-English translations await native review. Windows Edge preserved a username draft across Russian and Arabic, tested all 44 choices, and restored Yoruba in a fresh browser context. Native menu switching and upgrade persistence still need packaged acceptance. Page-specific text remains incomplete.

### 13.11 Request and model terminology
81 web messages per locale plus plural request counts. Added request table columns, provider and route fields and Playground parameters. Form values and provider identifiers remain unchanged. Typechecks, production build and three localization tests passed. Catalog parity does not establish full UI coverage.

### 13.12 Responses
POST /v1/responses defaults to stateless. X-NDG-Local-Continuation: true on a turn retains completed input/output for previous_response_id, scoped to credential, alias and target. Memory only, 15 minutes, 32 entries, 1 MiB per chain. Prior instructions are not carried. No upstream storage, hosted tools, remote attachments, background or management endpoints. Four focused gateway tests passed with loopback fixtures.

### 13.13 MCP results
Confirmed calls preserve ordered content and isError, structuredContent and metadata. Links stay inert. Supported raster image and audio containers are signature checked, not decoded. The 1 MiB transport limit remains. Sensitive, unsupported and malformed results fail closed. Eight selected MCP tests and both typechecks passed.

### 13.14 Agent profiles
Clients exports neverdark.config.toml without secrets for an enabled Responses model. Use a dedicated credential via NEVERDARK_API_KEY. Codex CLI 0.180.0 passed an isolated loopback provider test with recorded client, model, provider, missing usage and denial after zero budget or revocation. Optional reproduction uses NDG_TEST_CODEX set to a trusted Codex executable and the gateway native endpoints test with --testTimeout 65000. No personal profile modified. Cursor override remains unverified and hidden for loopback. Jael needs a real client request path. Both client suites passed 23/23, typechecks and build passed.

### 13.15 Update localization
98 web messages per language. Edge checked live Yoruba and Arabic offers, version display and preference restoration. Update stages and primary check action now follow the selected language. Native review and full page translation remain outstanding.

### 13.16 Responses state
X-NDG-Local-Continuation opt-in now retains terminal objects for GET and DELETE /v1/responses/{id}. Authenticated credential scope and expiry apply. Local continuation allows completed and incomplete turns with matching targets. No hosted storage or background operations. Seven selected gateway tests passed.

### 13.17 MCP sessions
Discovery and pre-call checks page up to 32 responses, 1024 tools and 1 MiB aggregate. Repeated cursors and duplicate names fail closed. Multiline SSE is supported. Negotiated sessions receive a best-effort pinned DELETE after use. Nine focused checks passed.

### 13.18 Client control
Codex profile export requires an explicit model choice. Windows PowerShell session instructions use a masked prompt and restore the previous environment. Cursor terminal use is separate from Cursor Chat. Jael still exposes diagnostics only in the available Tauri source. Client totals no longer present missing measurements as zero. 23 client tests and the installed Codex fixture passed.

### 13.19 Update consent
Admin download and install POSTs require the reviewed version and sha256. Changed offers return 409. Verified downloads without a current install action require an explicit Install verified update click. A configured key alone is no longer described as a verified manifest. 105 web messages per locale. 70 updater/settings tests and Edge recovery checks passed with disposable fixtures.

### 13.20 Provider state and tool results

New provider forms leave discovery opt-in. Guided Add and test probes without syncing models. Provider changes invalidate old probes and discovery results. The dashboard distinguishes disabled, untested and failed providers. Ordered MCP blocks and structured data are shown as inert text with expandable JSON for metadata and binary payloads. Added 12 messages per locale pending language review. Provider and onboarding tests passed 26/26, both typechecks and the web build passed.

### 13.21 Live update settings

The open settings card reads delayed status changes and refreshes on return to the app. Offers missing a version or valid digest produce a failed state without install actions. Web typecheck, build and all four Edge regression groups passed including malformed offer recovery and a delayed downloaded state.

### 13.22 Native language selection

The splash and native dialogs follow the existing saved language. Recovery dialogs use localized failure categories and log locations instead of echoing process output. Nine lifecycle tests and a separate 44-locale splash test passed. Translation review remains pending.

### 13.23 Windows setup
Setup prompts follow the Windows UI language. Run node packaging/windows/generate-messages.cjs after changing shared messages. Native wizard pages depend on available NSIS language packs. Generator check passed, hosted installer verification pending.

### 13.24 Sign-in and setup
Localized session duration, account guidance, security and source recovery instructions. Web typecheck, build and four Edge groups passed. Fixed NSIS section reference after compilation failed in Windows CI.

### 13.25 Responses input items
GET /v1/responses/:id/input_items supports order, after and limit within the same local credential scope. No additional storage or upstream calls. Server typecheck and focused gateway test passed.

### 13.26 MCP event framing
Streaming HTTP responses process complete events incrementally under the existing byte cap. Nine MCP tests and server typecheck passed.

### 13.27 Interrupted upgrade recovery
Pending swaps at the registered application path restore the previous program and retain unverified files separately. Added an interrupted-swap fixture followed by deliberate staging failure. Requires hosted NSIS verification.

### 13.28 Terminal profile guard
PowerShell compares the selected profile before requesting a client key. Mismatches stop without writing. Two selected tests, isolated PowerShell matching and mismatched files with a mock prompt, both typechecks and web build passed. Windows CI for baff52a passed including interrupted setup.

### 13.29 Dashboard and request states
Translated metrics, request filters and sidebar controls. Unknown circuit state and success rates remain unavailable. Sidebar keyboard controls follow direction. Web typecheck, build and four Edge groups passed including Arabic and English resizing.

### 13.30 Offline Windows password recovery
The bundled recover.mjs requires an interactive local terminal, an existing Windows account database and a confirmed password. The recovery path leaves master keys, identity and application data untouched. A disposable Windows database and terminal exercised the bundle. A rollback test, both typechecks and web build passed.

### 13.31 Guided setup language changes
Setup exposes the same language preference as Settings. The Edge regression changes language with a provider draft, then tests failed writes and retry. Web typecheck, build and four browser groups passed.

### 13.32 Responses stream interoperability
Complete multiline frames support CR, LF or CRLF. Reject invalid stream options, remote file references, invalid sampling bounds and oversize continuation inputs. The focused test passed with an installed Codex executable using a temporary home and isolated local upstream.

### 13.33 MCP execution
Refresh old tool listings once to record full definition digests. Dispatch rechecks the session, registration and reviewed definition. Added size, exclusive range and primitive constant validation. Both full test files passed 33/33. The authenticated execution test also passed after adding the session recheck.

### 13.34 MCP credentials and consent
Authenticated MCP endpoints must use HTTPS, including existing registrations. No credential is sent on a plaintext retry. The form drops abandoned token input and uses a public URL example. Localized the tool charge warning. MCP tests passed 11/11, both typechecks and web build passed.

### 13.35 Provider destination edits
Changing protocol, host or port requires replacement of existing credentials and custom headers. Same-origin path edits retain stored credentials. Use plain base URLs without credentials, query or fragment. Provider tests passed 18/18, with both typechecks and build.

### 13.36 Local output references
Responses resolves up to 32 distinct retained output IDs for the same credential and model target. Validates text formats and top_logprobs before forwarding. Native capability availability follows model permissions and key budget. Two selected tests and server typecheck passed.

### 13.37 MCP schemas
Supports local definitions and bounded anyOf, oneOf, allOf and nullable types. Remote and recursive references fail closed. MCP and settings tests passed 35/35, server typecheck passed.

### 13.38 Local agent protocol
GET /v1/gateway/agent and POST /v1/gateway/agent/chat/completions share gateway authentication, routing and usage controls. New Jael provisioning starts at zero when no budget is specified. See docs/jael-gateway.md. Jael-side work is blocked. Client tests 14/14, both typechecks and web build passed.

### 13.39 Agent cancellation
The loopback contract consumes complete multiline events and fails on truncated streams. A real HTTP disconnect terminated the isolated upstream. Three selected gateway and agent tests passed including the native Responses path.

### 13.40 Localized recovery
The sign-in command passes only the selected locale. Passwords stay in hidden terminal prompts. Shared and native message checks flag unexpected copies of English. Both typechecks and five focused tests passed. Native language review remains pending.

### 13.41 Windows recovery
Added an eighth inert installer case for interruption before activation followed by missing recovery tooling. See docs/windows-acceptance.md for independent VM checks. PowerShell syntax passed locally. Packaged Windows acceptance remains pending.

### 13.42 Settings translations
Nine more settings messages in all locales. JSX checks caught the key dialog completion button. Five localization tests, typechecks and web build passed. Uncatalogued prose and native review remain outstanding.

### 13.43 Responses and MCP
Added assistant refusal replay and JSON-aware uniqueItems validation. Server typecheck and 36 gateway and MCP tests passed.

### 13.44 Private agent input
Ordered text parts and a single token limit alias now use the same authenticated chat route. The simulated provider received the normalized request. All 14 client tests and server typecheck passed.

### 13.45 Windows retry
The ninth inert fixture checks a complete retry, activation, cleanup and preservation of interrupted files and user data. Representative Windows 10 and 11 acceptance still requires separate authorized installations.

### 13.46 Startup and JSX guard
Production startup now suggests restarting the application in the selected language. The snapshot tracks remaining static JSX text and control attributes, including technical identifiers. Translate outstanding prose instead of adding new English copy. Both typechecks and web build passed.

### 13.47 Route controls
Translated the route creation and target validation controls. The JSX check caught a duplicate in guided setup. Five localization tests, web typecheck and build passed.

### 13.48 Stream errors and MCP validation
Recognized streaming error codes survive without upstream diagnostics. Duplicate starts fail. MCP numeric checks compare decimal representations. Server typecheck and 37 tests passed.

### 13.49 Agent stream preferences
Clients can suppress the usage chunk. Accounting remains independent of that preference. All 14 client tests passed against local fixtures.

### 13.50 Windows registration checks
The inert fixture now reads the Start menu shortcut target and registered uninstaller after each recovery step. Separate Windows 10 and 11 acceptance is pending.

### 13.51 Localized measurements
Nine display units use Intl with existing precision and thresholds. Six localization tests, both typechecks and the production web build passed. CI passed the Windows registration checks on 93cd554.

### 13.52 Playground model selection
Nine strings translated including model errors shared with Providers. Six localization tests, web typecheck and build passed. Native review outstanding.

### 13.53 History and discovery
Translated eight additional messages and guarded conditional JSX literals. Six tests, both typechecks and web build passed. The expanded snapshot includes untranslated existing conditions.

### 13.54 Responses inputs
Added Unicode metadata bounds and checks for tool definitions, image detail and pending parallel calls. Server typecheck and 23 simulated gateway tests passed.

### 13.55 MCP cancellation
Disconnected discovery aborts. Cancelled tool requests get a bounded notification only in their negotiated session. Remote effects cannot be undone. Typecheck and 38 MCP and settings tests passed.

### 13.56 Private agent discovery
The local descriptor lists validated request fields and hides unavailable routes. Missing target records prevent dispatch. Typecheck and 14 client tests passed.

### 13.57 Reinstall fixture
Hosted CI reuses the last inert binary and checks retained profile and recovery markers, launch, shortcut, version and second removal. No product installer or signed acceptance. PowerShell parse and diff checks passed.

### 13.58 Shared interface localization
Localized chart states, appearance, uptime and the update banner. Added duplicate key, plural and interpolation checks plus live Edge assertions. Eight localization tests, typechecks and production build passed locally. Native review is pending.

### 13.59 Notification state
Store typed labels and retranslate visible notifications when the locale changes. Diagnostic detail stays separate. Eight tests and web typecheck passed.

### 13.60 Live feedback
Toast payloads now require catalog keys. Names and technical details stay separate. Localized budget labels and MCP JSON feedback. Eight tests, both typechecks and production build passed.

### 13.61 Budget guidance
Shared localized guidance and typed validation errors. Zero and the ASCII unlimited entry are preserved across locales. Nine tests, typechecks and production web build passed. Enforcement unchanged.

### 13.62 Counts and status
Localized live model notices, session and setup counters, route controls and request usage details. Removed 56 raw JSX inventory lines. Nine tests, both typechecks and production build passed locally.

### 13.63 Sensitive confirmations
Translated rotation, revocation, deletion, history clearing and spending reset prompts. Display names are directionally isolated. Web typecheck and nine localization tests passed.

### 13.64 Dialogs and headings
Localized remaining native confirmation warnings and page headings. Settings categories use localized topic lists. Extended static checks and added a Yoruba browser cancellation exercise. Nine tests, both typechecks and production build passed.

### 13.65 Settings forms
Localized password and session controls, retention rules and restore password input. Nine localization tests and web typecheck passed.

### 13.66 Guided setup and dashboard checklist
Shared typed checklist messages and wizard summaries now translate at render time. Added English, Yoruba and Russian browser switching checks. Nine focused tests, typechecks and web build passed. Native review pending.

### 13.67 Request history and refresh errors
Translated filters, attempt outcomes and stale data warnings. Added live Edge filter checks for Russian, Arabic and Yoruba. Local localization tests 9/9, both typechecks and production web build passed. Native review pending.

### 13.68 Request filter browser coverage
Use the actual Settings selector before navigating to Requests. The first Windows run timed out looking for that selector on Requests.

### 13.69 Provider setup and models
Translated credentials, discovery, pricing units and permissions in 44 catalogs. Toast details accept typed localized errors only. Nine localization tests, typechecks and web build passed. Native review pending.

### 13.70 Routing and Playground
Added render-time strategy explanations, localized request states and an explicit JSX technical allowlist. Added browser checks covering provider setup, routing and Playground. Local localization tests 9/9, typechecks and web build passed.

### 13.71 Advanced settings and recovery
Localized metadata and quota guidance. Diagnostic copies omit raw exception strings. Browser checks now require safe failure feedback while preserving drafts. Nine localization tests, typechecks and build passed.

### 13.72 Guided provider and model setup
The test greeting follows locale until edited. Localized pricing and connection feedback, stopped requests and failed updates. Focused suite 9/9, typechecks and web build passed.

### 13.73 Backup and restore
Translated retention, file confirmation and recovery warnings. The restore view recognizes persisted server outcomes and validates displayed backup names. Local suite 9/9, typechecks and build passed.

### 13.74 Update settings and accessibility
Localize update stages and About, require explicit switch labels, and check technical-only JSX exceptions in settings and setup. Edge exercises privacy, retention and update guidance. Local suite 9/9, both typechecks and production web build passed. Native-language review remains pending.

### 13.75 Usage and safe error feedback
Translated provider and traffic summaries, route failure details and validation feedback. Added cross-locale validation tests. Local suite 10/10, both typechecks and production build passed.

### 13.76 Key disclosure and usage
Translated one-time key and unsettled spend warnings, budget controls and missing usage. Ten localization tests, typechecks and web build passed.

### 13.77 Integration safety messages
Safe localized errors for discovery and invocation, credential storage guidance and client budget warnings. No execution or connection behavior changed. Focused tests 10/10, typechecks and build passed.

### 13.78 Client registration and global JSX guard
Translated registration, detection, credential and verification labels. Technical JSX exceptions are checked throughout web/src. Edge checks registration in three locales. Local suite 10/10, typechecks and build passed. Server-provided integration notes and external content remain separate from the web catalog. Native review still pending.

### 13.79 Hosted tool policy
Only client-side functions and function namespaces are forwarded. Hosted tools lack per-model authorization and cost bounds. Gateway tests 23/23 and server typecheck passed.

### 13.80 Local background Responses
Send background:true with X-NDG-Local-Continuation: true and omit stream and store:false. Local memory only, up to 15 minutes, two active jobs per credential and four globally. GET /v1/responses/{id} and POST /v1/responses/{id}/cancel use the original credential. Aborting cannot reverse provider charges. Gateway tests 23/23 and server typecheck passed.

### 13.81 Responses continuation and terminal validation
Three-turn local tool replay, malformed outputs, stream identity, cancellation races and expiry covered. Gateway and retention tests 25/25, server typecheck passed. No live provider acceptance.

### 13.82 MCP embedded resources
Accept bounded UTF-8 text and JSON blobs, inspect decoded values and keep original wire content. MCP tests 16/16 and server typecheck passed.

### 13.83 Client credential withdrawal
Revoke retained Responses and abort active background requests on key rotation, disable, revocation or registration removal. Client, connectivity and gateway suites 48/48 plus server typecheck passed using isolated loopback services.

### 13.84 MCP failures
Expose safe categories and numeric protocol error codes. Preserve tool-level isError results. MCP tests 17/17 and server typecheck passed.

### 13.85 MCP resources
Admin POST /api/mcp/:id/resources accepts confirmed list, templates and read operations with checkedAt. Reads require a listed URI or exact named variable expansion. MCP tests 18/18 and typecheck passed with isolated transport fixtures.

### 13.86 MCP client output
Confirmed tool calls accept optional clientFormat chat or responses and callId. Submit clientItem manually only after reviewing data. Content uses JSON text, with no provider call by the admin route. Gateway and MCP tests 41/41, typecheck passed.

### 13.87 Loopback Codex launch
Direct loopback profile preflight checks registered client and eligible Responses models without provider requests. Client suites 49/49 and both typechecks passed. Generated PowerShell with stub launcher passed matching and rejected mismatched identity.

### 13.88 MCP transport and metadata
Preserve scoped 404 status without a response body and return ordered pageMetadata. MCP plus gateway 43/43 and server typecheck passed.

### 13.89 MCP HTTP regression
The real HTTP fixture checks HTTP 400 with zero tool executions for invalid arguments and HTTP 502 for malformed tool results. Settings tests 23/23 and typecheck passed.

### 13.90 Client verification
POST /v1/gateway/agent/verify takes client and optional model. Only this rate-limited check accepts exhausted dedicated credentials for diagnosis. Discovery and dispatch still enforce spend limits. 16 client tests and server typecheck passed.

### 13.91 Local client setup
Clients defaults new registrations to zero, shows a loopback-only check and copyable secret-free configuration for custom clients. Verification is a temporary credential check only. 10 localization tests, web typecheck, build and Edge workflow passed. New translations await native review.

### 13.92 Independent local clients
Two HTTP clients exercise concurrent routing, streaming, usage attribution, session expiry and key isolation against a simulated upstream. Strict OpenAI agent output rejects invalid choices and literal credential echoes across deltas. 17 client tests and server typecheck passed.

### 13.93 Saved local configurations
Custom clients can save or clear a validated model or alias through the admin-only agent-target endpoint. Configuration examples exclude secrets. Saved choices never change external files or override requests. Verification lasts one minute in the view and checks the key only. Admin expiry and key revocation are independent. Client and localization tests 27/27, both typechecks, web build and Edge passed. Next test the configuration with an independent desktop application and an isolated upstream. No direct Jael or Cursor Chat acceptance.

### 13.94 Desktop client import
Clients exports Postman v2.1 requests with an environment placeholder. Insomnia 13.3 imported six requests from two combined exports by loopback URL. Zero budget denied dispatch. Direct JSON and routed SSE succeeded with an isolated simulated upstream. Client and localization suites 28/28, both typechecks and web build passed.

### 13.95 Stream history
An interrupted Insomnia stream logged error with 200 after headers. History now captures the terminal failure. HTTP regressions distinguish 502 from 499. Gateway, connectivity and client suites 52/52 and server typecheck passed.

### 13.96 Insomnia acceptance
Insomnia 13.3.0 imported combined exports by loopback URL in Scratch Pad. Two successes recorded 12 input and 6 output fixture tokens at zero cost. An interrupted stream retained a hold. After checking zero cost the disposable fixture reservation was cleared. Cancel Request disconnected the upstream and logged 499. Revocation returned 401 without dispatch. No production provider used. Insomnia staged its own 13.5.0 update despite profile isolation. Use an egress-blocked disposable VM for file import follow-up. No direct AI assistant or installer acceptance.


### 13.97 Disposable Windows installation
A development push marked [windows-acceptance] runs scripts/accept-install.ps1 and scripts/accept-install.py in a GitHub-hosted Windows Server VM. No installer upload, signing secret or publishing step. Compare the installed public trust key with the corresponding source revision. Use the same candidate for fresh install and upgrade from rebuilt 96ee9bb. Server results do not certify Windows 10/11 or Authenticode. See the job log for the actual digest and outcomes.


### 13.98 First installed run
Run 53255021546 passed fresh installation, restart and functional checks, then reinstall failed. Wait for the complete uninstaller process tree, require the whole program directory to disappear and check the prior-version upgrade independently.

### 13.99 Installer cleanup
VM run 53255713597 isolated electron_wer.dll left after uninstall. Remove only that known Electron file, check staged entries against cleanup rules, exercise the file in the inert fixture, and simulate interrupted activation on the disposable VM. Use relative Node manifest paths in the temporary 0.2.2 staging script.

### 13.100 Installed reinstall passed
Run 53256317162 passed uninstall, reinstall and retained state after the helper cleanup fix. A transient post-shutdown directory lock and a cross-volume test profile rename prevented the next checks. Bound lock waits and isolate the test profile on its own volume.

### 13.101 Installed streaming assertions
The stream test previously searched the raw wire for a contiguous word even though the literal credential guard can split text at a credential prefix. Force this condition and verify reconstructed text, usage and terminal event. Close the installed process on test errors so the next scenario can run.

### 13.102 Installed Windows acceptance on disposable Server 2025
[Installation run 53258437014](https://github.com/osteltv/neverdark-gateway/actions/runs/53258437014) passed on source 057876b8c13a6971e824904287be3d660b83fb0b. Neverdark-Gateway-Setup-0.2.3.exe was 140,017,871 bytes, SHA-256 B4A5452C60E2E1D367872B7F9A233197443990D7FEEEA6F4BB8EFC10BB677AA5. The executable stayed in the disposable VM. No installer was published or retained. Rebuilding can produce a different digest. This supersedes previous candidate measurements for this acceptance run only. No release checksum or feed changed.

Silent NSIS installation, registry and shortcut checks, installed Electron launch and shutdown, administrator setup and login, account, credential, history, budget, settings and route retention passed across restart, removal/reinstallation and upgrade from a source rebuild of 0.2.2 (96ee9bb). Recovered from an interrupted directory swap. Installed gateway exercised in Edge with all 44 language selections and direction checks. Simulated upstream covered discovery, client keys, Chat Completions, Responses, streaming, cancellation, usage, rate limits, revocation and zero-budget denial. Installed MCP rejected a prohibited destination. Positive MCP execution remains covered separately by server fixtures. Regular CI 53258437021 passed 203 server, 10 desktop per platform and 19 gateway checks, typechecks, web build, Edge and inert NSIS fixtures.

Remaining acceptance needs isolated Windows 10/11 snapshots, interactive wizard and OS security checks, an authorized reachable MCP fixture and separate signed update handoff testing. The embedded public trust key matched each build. No private signing material, Authenticode or update publication was used. Only trigger installation runs on explicit authorization.

### 13.103 Private updates in 0.2.5

Set NDG_UPDATE_FEED_URL before launching the desktop process. Use a direct HTTPS manifest and installer without redirects. Installed 0.2.4 needs network access without bearer authentication for the first upgrade. From 0.2.5 an optional NDG_UPDATE_FEED_TOKEN authenticates both requests to the same HTTPS origin. Keep credentials out of URLs. Without configuration no public feed is contacted. The signed Windows fixture exercises 0.2.4 to 0.2.5 on isolated HTTPS with test-only process trust. Production publication still needs approved hosting, signing access and network provisioning.

### 13.104 Private 0.2.4 bootstrap (supersedes §12.6 for this build)

Production publication is disabled by default. No endpoint or provider is bundled.
Use the original 139995492-byte Windows 0.2.5 installer from 56c280b, not a rebuild.
The deployment CLI pins its digest and checks the packaged and embedded key fingerprints.
Never stage signing inputs in a served directory or in Git.

1. Provision an empty dedicated private HTTPS directory. Limit GET to authorized networks
   using network ACLs before uploading anything. Confirm access from the intended Windows
   network and denial outside it using an innocuous file. Use a trusted certificate, direct
   responses, no listing, no redirects, no content transformation and no caching of the manifest.
   Deny hidden files. The server must serve the two final names only. The operator mount must
   allow file creation, readback, hard links and cleanup of temporary files in this directory.
   Use a scoped OS login or provider SSO for the mount. Do not give the desktop upload rights.
2. Set NDG_UPDATE_FEED_URL in the deployment process to the approved HTTPS URL ending in
   /update-manifest.json. The installer will be its sibling. In PowerShell at the repo root:

~~~powershell
$exe = "$HOME\Downloads\Neverdark-Gateway-Setup-0.2.5.exe"
$stage = Join-Path $HOME ("ndg-sign-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $stage | Out-Null
function Invoke-PrivateChannel([string]$Action) {
  node --import tsx scripts/private-channel.mjs $Action $exe $stage
  if ($LASTEXITCODE) { throw "Private channel step failed" }
}
Invoke-PrivateChannel inspect
Invoke-PrivateChannel prepare
~~~

3. Review unsigned.json. Have the existing signer sign canonical.bin as raw Ed25519
   (no prehash or encoding). Save the detached 64-byte signature as signature.bin in the
   staging directory and run Invoke-PrivateChannel attach. Alternatively the existing
   authorized offline signing operator can run scripts/update-sign.mjs on unsigned.json
   and return update-manifest.json directly to the stage. Do not export the signing key.
4. Run Invoke-PrivateChannel verify. Set NDG_PRIVATE_ORIGIN_DIR to the authenticated mount
   pointing to the HTTPS directory. After confirming private ACLs set NDG_PRIVATE_ORIGIN_CONFIRMED
   to yes in this process only. Run Invoke-PrivateChannel publish. The installer is verified
   over HTTPS before linking the signed manifest into place. Existing files cannot be replaced.
   On a readback failure inspect the private origin before retrying. Run Invoke-PrivateChannel
   check to verify existing served bytes without publishing. For non-mounted storage the
   authorized operator must use its native create-only upload flow, installer first, then
   manifest, and run check. No public ACLs, presigned URLs or shared credentials.
5. For 0.2.4 set the same NDG_UPDATE_FEED_URL in the Windows user environment before fully
   restarting Gateway. No test flags, key overrides or token are needed. Use Settings to
   check, review, download, install, complete the wizard and confirm 0.2.5 after restart.
   Verify again on a disposable client on the intended network before rollout.

### 13.105 Central update distribution

See packaging/distribution/README.md for the managed S3 and CloudFront channel, production signing, conditional publication and enrollment. This supersedes §13.104 for worldwide delivery. Infrastructure provisioning, production signing, publication and stock-client acceptance remain pending. Existing 0.2.4 and original 0.2.5 installations require one-time channel enrollment.

## Auto-route on the development branch

In Routes, choose Auto-route, approve destinations and save an alias. Use that alias as the model in Chat Completions, Playground or the generic text agent. Keep manual targets for native Responses and other endpoints. Existing aliases and client grants stay in place.

Automatic selection uses the current enabled, verified OpenAI-compatible provider registry and binds approval to the endpoint. Only explicitly zero-priced models with the required chat features qualify. Review missing feature declarations under provider models. Prefer loopback, use observed health and latency, and try at most four targets. Only retry explicit retryable HTTP 429/503 before output. Never replay ambiguous failures. Keep the zero-budget key gate intact.

Local checks passed (83 focused tests, server/web typechecks, web build and Edge UI suite). Fixtures exercise authenticated agent routing, cancellation, timeout, partial streams, pricing and destination changes. No external agent certification. Context filtering checks requested output against known windows without a full prompt tokenizer. Next work is independent coding-client tool-loop acceptance and model-specific context accounting.

## Authenticated coding-agent loops (supersedes the chat-only routing note)

Use a registered client Bearer key and the loopback base /v1/gateway/agent with an Auto-route alias as model. Enable verified chat, stream, tools and required tool-choice/parallel capabilities only where supported. Approve remote destinations explicitly. Automatic selection requires known zero prices. An exhausted or zero-budget credential is still rejected.

Clients execute functions locally. Return the assistant calls and exactly one tool message per ID before the next turn. The gateway buffers streamed function calls through completion and rejects incomplete calls. It cannot prevent a client independently resubmitting a completed operation in a separate history. Do not replay an ambiguous timeout or a stream after output.

Native /v1/responses uses separate model endpoint permission and existing unbudgeted-key requirement. Automatic selection still excludes paid and unknown models. Fresh foreground turns can fail over on HTTP 429/503 before output. Retained turns require X-NDG-Local-Continuation: true and the same owner, alias and destination. No background retry. Output caps must fit a known context window when supplied. No verified tokenizer/chat template exists in the registry for exact input preflight. Use provider-reported usage only.

Agent loopback CI 53318044415 ran Pi 0.73.1 and OpenCode 1.19.6 on disposable Ubuntu with simulated providers, real file reads, streaming, 503 failover and two tool-result turns. Trigger with [agent-loop] on this development branch. HTTP fixtures cover parallel result ordering, duplicate and partial call rejection, cancellation and native continuation. 83 focused tests and both typechecks passed locally. No independent live model, native coding-client Responses, Claude Code or Grok Build certification. Next validate native coding clients and trusted model-specific context counting.
