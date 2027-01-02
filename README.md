# Neverdark Gateway

**One gateway for every AI provider, model and coding agent — local-first, with real routing, real failover and a real audit trail.**

Neverdark Gateway is a self-hosted AI control plane. It sits between your tools and your model providers, exposes the API
shapes those tools already speak, and decides which provider actually serves each request.

It is a working application, not a mock-up. Everything described below is implemented in this repository and covered by
tests; everything that is *not* implemented is listed plainly under [Scope and limits](#scope-and-limits).

---

## What it does

### Two API dialects, one router

| Endpoint | Shape | Typical clients |
| --- | --- | --- |
| `POST /v1/chat/completions` | OpenAI Chat Completions (stream + non-stream, tool calls) | OpenAI SDKs, Codex CLI, Cursor, Continue, Cline |
| `POST /v1/messages` | Anthropic Messages (stream + non-stream, tool use) | Claude Code, Anthropic SDKs |
| `POST /v1/messages/count_tokens` | Anthropic token estimate | Claude Code context management |
| `GET /v1/models` | OpenAI model list | Any client that enumerates models |

Both dialects are normalised onto one internal request model, routed, and translated back. An Anthropic-shaped request can be
served by an OpenAI-compatible upstream and vice versa — the tests cover both directions.

### Providers

Three real adapter families, each speaking the provider's native protocol:

- **OpenAI-compatible** — OpenAI, xAI, DeepSeek, Groq, Mistral, OpenRouter, Together-style endpoints, Ollama and LM Studio,
  plus any custom base URL. Model discovery via `GET /models`.
- **Anthropic** — `POST /v1/messages` with `x-api-key` and `anthropic-version`, including `tool_use` / `tool_result` blocks
  and `input_json_delta` streaming.
- **Google Gemini** — `generateContent` / `streamGenerateContent?alt=sse`, including `functionCall` parts.

Model catalogues are discovered from the provider itself and can be refreshed or edited by hand. Per-model input and output
prices drive the spend estimate.

### Routing

A request names either a route alias (`fast`), a provider-qualified model (`anthropic/claude-sonnet-4`), or a bare model id
that exists on a connected provider. Aliases carry an ordered target list and a strategy:

| Strategy | Behaviour |
| --- | --- |
| `priority` | Try targets in order; fall back on failure |
| `cheapest` | Rank by blended token price (30% input / 70% output) |
| `fastest` | Rank by observed average latency over the last 7 days |
| `balanced` | Weighted cost + latency rank, penalised by observed failure rate |

Every attempt is retried on transport errors, `408`, `429` and `5xx`, but never on a genuine `4xx` from the upstream. Three
consecutive failures on a target open a circuit breaker for 30 seconds; while open, that target is skipped and the failure is
recorded as such in the request trace.

The decision is explainable after the fact: each request stores the strategy, the target that served it, and every attempt
with its status, latency and error.

### Observability and cost control

- Request log: endpoint, key, alias, resolved provider/model, prompt and completion tokens, estimated cost, latency, time to
  first token, stream flag, client user agent and the full attempt list.
- Dashboard: traffic with failures overlaid, success rate, p95 latency, average time to first token, spend today and in the
  selected window, per-provider reliability, top models.
- API keys: generated as `ndg_…`, stored only as a SHA-256 hash, individually revocable, with an optional USD budget that
  rejects traffic with `402 budget_exceeded` once the estimate reaches it.

Token counts come from the provider. Costs are an estimate: prices are editable list-price references, not invoices.

A price the gateway does not know is never treated as a price of zero. A discovered model with no reference price and no
price set by the operator is stored as *unpriced*; its requests record `unpriced` in the log instead of a fabricated `$0`,
and a key that carries a spend budget refuses it with `402 unpriced_model` until its prices are set. Setting the prices —
even to `0` for a model that genuinely costs nothing — is what makes a model priceable.

### MCP

Remote MCP servers using the Streamable HTTP transport can be registered. Discovery performs a genuine `initialize` →
`notifications/initialized` → `tools/list` handshake and stores the tool names, descriptions and input schemas the server
reports. Failures surface the server's own error text.

### Security model

- Provider credentials and MCP headers are encrypted at rest with AES-256-GCM. The master key is created on first run at
  `data/master.key` (mode `0600`) or supplied through `NDG_MASTER_KEY`. Credentials are never returned by the API — only a
  masked hint (`••••1234`).
- The administrator password is stored as a scrypt hash. Login is throttled after five failures.
- Admin sessions live in an `HttpOnly`, `SameSite=Lax` cookie; every state-changing admin request additionally requires a
  double-submit CSRF token.
- Gateway keys are compared by hash, and the plaintext key is shown exactly once at creation.
- CORS is restricted to local origins (plus the sandbox preview domain when running inside Base44's preview).
- Message content is never persisted. The log stores metadata only.

This is a single-user, local-first tool. It does not implement multi-tenancy, role separation or SSO.

---

## Running it

Requires Node.js 20.11 or newer.

```bash
npm install

# Development: API on :8787, Vite UI on :3000 proxying /api and /v1
npm run dev
```

Then open <http://localhost:3000>.

### First-run setup and password recovery

There are no default, demo or seeded credentials — the gateway ships with no administrator at all.

1. Open the UI. While no administrator exists, the page shows **Create your administrator account** instead of a sign-in
   form.
2. Choose a username (3+ characters) and a password (10+ characters). Submitting the form creates the single
   administrator row in `data/neverdark.db` (scrypt hash), signs you in and opens the dashboard.
3. From then on the same page is a sign-in form. The first visitor to a fresh instance claims the account, so start the
   gateway before exposing it to a network you do not control.

Forgot the password, or inherited a database whose password you do not have? Reset it from a shell on the host that runs
the gateway — shell access is the only proof of ownership this local-first tool accepts, and no HTTP endpoint can reset
the account:

```bash
npm run admin:reset -w server                          # prompts for username and password (input is not echoed)
npm run admin:reset -w server -- --username admin      # keep the username, set a new password
```

The command creates the administrator if none exists, otherwise replaces its credentials and deletes every session, so
old cookies stop working. It is safe to run while the gateway is up.

```bash
# Production-style single process: build the UI, then serve everything from one port
npm run build
PORT=3000 npm start        # serves web/dist and the API from the same origin
```

Other commands:

```bash
npm test          # vitest: unit + full end-to-end suite against a mock upstream
npm run typecheck # tsc for server and web
npm run admin:reset -w server   # create or reset the administrator account
```

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | API port |
| `HOST` | `0.0.0.0` | Bind address |
| `NDG_DATA_DIR` | `./data` | Directory for the SQLite database and master key |
| `NDG_DB_PATH` | `<data>/neverdark.db` | Database file override |
| `NDG_MASTER_KEY` | generated | Base64 32-byte key for credential encryption |
| `NDG_UPSTREAM_TIMEOUT_MS` | `120000` | Per-attempt upstream timeout |
| `NDG_ADMIN_ORIGIN` | `http://localhost:3000` | Extra allowed browser origin |
| `NDG_API_TARGET` | `http://127.0.0.1:8787` | Where Vite proxies `/api` and `/v1` |
| `NDG_WEB_DIST` | `web/dist` | Where the built UI is served from; set by the Windows desktop application |

Everything the gateway stores lives in `NDG_DATA_DIR`. Delete that directory to start from scratch; back it up to keep your
provider configuration (the master key must travel with the database, or the stored credentials cannot be decrypted).

---

## Interface, appearance and settings

The dashboard has one implementation and two themes. **Dark** is the default; **Light** is a designed paper-and-ink palette,
not an inversion, and **System** follows the operating system and keeps following it while the page is open. The choice is
stored in the browser (`ndg.theme`) and applied before the first paint, so there is no flash and no restart.

Settings is the configuration centre, and every control in it has a real effect:

| Setting | What it actually does |
| --- | --- |
| Public base URL | The URL printed in client configuration and copy buttons. It does not change where the server listens. |
| Session lifetime | Lifetime of a session issued from now on (1–720 hours); existing sessions keep their expiry. |
| Sign out others | Deletes every session except the current one. |
| Record requests | Off means no request metadata row is written. Spend, request counts and budgets are still accounted, so nothing becomes unbudgeted. |
| Retention | Days of request history to keep; pruned at startup and hourly. Only the request log is pruned — providers, models, routes, keys and charged spend are never deleted. |
| Default budget for a new key | Applied when a key is created without an explicit budget. |
| Backups | A consistent copy of the SQLite database written to `<data dir>/backups`, listed and downloadable. Restoring is a documented manual step, not a button. |

Listening address and port are shown, not editable: they come from `HOST`/`PORT` and changing them needs a restart.

**Updates** live in the same category: the installed version, a **Check for updates** action, the available version, and a
**Download and Install** step that downloads the installer from the signed release manifest, shows the real bytes and speed,
verifies the Ed25519 signature and the SHA-256, and then hands the verified installer to the desktop application. Automatic
checking is off by default and never downloads anything by itself. The production feed is this repository's GitHub Releases
and no release has been published, so a build will report that no update feed was found rather than inventing one.

The Overview page carries a **Getting started** checklist: administrator account, provider, models, route, client key,
first successful request. Each step is derived from stored state — a provider row, discovered models, a route, a key bound
to a client, a recorded successful request — so it never marks something complete that the gateway cannot prove. It can be
dismissed and reopened, and it never blocks the rest of the interface.

---

## Architecture

```
server/src
  index.ts              Fastify bootstrap, CORS, static hosting, error handling
  env.ts                Runtime configuration and master key loading
  db.ts                 SQLite schema (providers, models, routes, keys, requests, MCP, sessions)
  crypto.ts             AES-256-GCM secrets, scrypt passwords, gateway key generation
  pricing.ts            Reference price table and cost estimation
  routing.ts            Alias resolution, strategy ordering, circuit breaker, failover execution
  types.ts              Canonical request/response/stream types
  providers/
    openai.ts           OpenAI-compatible adapter
    anthropic.ts        Anthropic Messages adapter (+ canonical → Anthropic translation)
    google.ts           Gemini adapter
    http.ts             SSE parsing, upstream error shaping, timeouts
    index.ts            Provider store, presets, model sync
  gateway/
    openai.ts           OpenAI ingress (stream + non-stream)
    anthropic.ts        Anthropic ingress (stream + non-stream)
    auth.ts             Gateway key authentication, budget enforcement, request logging
    abort.ts            Client-disconnect cancellation
  gateway/capabilities.ts  Client-neutral capability descriptor
  clients/registry.ts   Known clients, their verification status and their configuration
  admin/                Admin API: auth, providers, observability, playground, MCP, clients, system
  settings.ts           Operator settings: validation, defaults, read-at-use-time accessors
  retention.ts          Request-history pruning and its hourly sweep
  backups.ts            Online SQLite backups, listing and download paths
  scripts/admin.ts      Operator CLI: create or reset the administrator account
  mcp.ts                MCP Streamable HTTP client (initialize + tools/list)

web/src
  index.css             Theme tokens: dark by default, `[data-theme="light"]` overrides
  components/           Design system, shell, charts, setup checklist, settings cards
  pages/                Overview, Playground, Providers, Routes, Requests, Keys, MCP, Clients, Settings
  lib/                  Typed API client, formatters, shared types, appearance store (`theme.tsx`)
```

The layering is deliberate: ingress dialects never talk to providers directly, and providers never know about routing.
Adding a provider means implementing one `Adapter` interface (`chat`, `stream`, `listModels`, `probe`); adding an ingress
dialect means translating to and from the canonical types in `server/src/types.ts`.

---

## Scope and limits

Stated plainly, because a gateway that overstates itself is worse than a small one.

**Implemented and tested**

- OpenAI Chat Completions ingress, streaming and non-streaming, including tool calls passed through to OpenAI-compatible
  upstreams and translated to and from Anthropic tool blocks.
- Anthropic Messages ingress, streaming and non-streaming, including `tool_use` / `tool_result`.
- Anthropic, Google Gemini and OpenAI-compatible upstream adapters with model discovery.
- Priority, cheapest, fastest and balanced routing with retry, failover and circuit breaking.
- API key budgets, request audit trail, dashboard metrics, MCP tool discovery.
- Honest cost accounting: a model with no configured price records its usage as `unpriced` rather than `$0`, and a key
  with a spend budget refuses it (`402 unpriced_model`) instead of letting unbudgeted spend through uncounted.
- First-class clients: a key bound to a client, with its own budget, provisioned, rotated and revoked from the Clients
  screen, and per-client usage aggregated from the request log.
- The client-neutral capability descriptor at `GET /v1/gateway/capabilities`.
- Persistent operator settings with real effects: session lifetime, request recording, request-history retention, default
  key budget and public base URL.
- On-demand database backups (create, list, download, delete) through SQLite's online backup API.
- A Light / Dark / System appearance with the choice remembered per browser, applied before first paint.
- A first-run checklist derived only from stored configuration and a recorded successful request.
- A signed in-app updater: Ed25519-signed manifests verified against a public key built into the application, SHA-256
  verification of the downloaded installer before it is kept and again before it runs, real measured download progress,
  explicit consent before any download or install, automatic checking off by default, and a desktop handoff that stops the
  gateway, runs the verified installer and confirms the new version on the next start. The production feed is unpublished
  (see below).

**Not implemented**

- OpenAI's Responses API, embeddings, image, audio and batch endpoints are not proxied.
- MCP tool *invocation*. The gateway discovers capabilities; it does not execute tools on your behalf.
- Multi-user accounts, roles or SSO.
- Prompt/response content storage or replay. Only metadata is retained.
- Streaming usage accounting for upstreams that never send a usage block (some OpenAI-compatible servers). Those requests
  record zero tokens and therefore zero cost.
- Verified configuration for Jael, Grok Build or Antigravity. Jael is a separate application, still in development, with no
  verified configuration here; the other two are not listed.
- Cost for models the operator has not priced is *unknown*, not measured. The gateway records those requests as `unpriced`
  and refuses them for budgeted keys, but it cannot tell you what they would have cost.
- No request rate limiting or concurrency cap. Budgets are spend limits, not rate limits, and Settings offers no control
  for something the gateway cannot enforce.
- No scheduled backups and no in-app restore. A backup is created when you ask for one; restoring means stopping the
  gateway and replacing the database file.
- No published release feed. The in-app updater is implemented and tested against a local feed, but the production feed is
  this repository's GitHub Releases and no release has been published: until one is, a check reports that no feed was found.
  Installing from inside the interface also needs the desktop application; a gateway started from a terminal can download and
  verify an installer but not run it.
- No per-user preferences. The appearance choice belongs to the browser it was made in; every other setting is
  instance-wide, because there is exactly one administrator.

**Verification status**

The suite in `server/test/gateway.test.ts` exercises the real HTTP server against a mock upstream: key authentication, a
non-streaming completion, a streamed completion, cross-dialect translation in both directions, failover with an attempt
trace, `404` for an unknown model, budget enforcement and CSRF rejection. Cost integrity has its own cases: an unpriced
model is refused for a budgeted key, its usage is logged as `unpriced`, and it becomes priceable once its prices are set.
Run `npm test` to reproduce.

Provider adapters are written against each provider's published protocol. They have been verified against a local mock that
implements those protocols, not against every live vendor account — live credentials are the operator's to supply.

---

## Windows application

The gateway ships as a per-user Windows desktop application: an installer puts the bundled Node runtime, the bundled server and
the built web UI on the machine, and a desktop shell starts the gateway in the background and shows its interface in its own
window. There is no console window and no browser tab; the application is the window.

- Installer: `releases/windows/Neverdark-Gateway-Setup-0.2.3.exe` (per-user, no administrator rights, Start menu shortcut,
  optional desktop shortcut, uninstaller) — **139,666,283 bytes** (139.7 MB / 133.2 MiB), SHA-256
  `1709e75d032144acd9b0ce7809d436652163114c0cbe6b57757671ca5c4301b2`, recorded in
  [`releases/windows/SHA256SUMS.txt`](./releases/windows/SHA256SUMS.txt). The `.exe` is build output above GitHub's 100 MB
  per-file limit, so it is not in the repository: build it with the two scripts below, or take the copy the maintainer
  delivers and check it with `sha256sum -c SHA256SUMS.txt` before installing.
- Window: the application opens immediately and loads the gateway's interface once the gateway answers. Closing the window
  stops the gateway; it is never left running in the background.
- Menu: a native menu bar — **File** (Close window, open data/log folder, Exit), **Edit** (undo, redo, cut, copy, paste,
  select all), **View** (reload, reset/in/out zoom, fullscreen) and **Help** (About, open project page). Developer tools are
  available only in a development build, never in the installed application. Exit and Close window both stop the gateway.
- First run: after the first administrator sign-in the guided setup opens by itself when the gateway has no configuration
  yet (welcome, provider and connection test, model discovery, route, client key, first request, done). Progress is stored
  in the gateway, so leaving and reopening resumes where you stopped; an installation that is already configured is never
  forced through it.
- Data: `%APPDATA%\Neverdark Gateway\data` — database, master key and settings, kept across restarts, upgrades and
  uninstallation unless you delete them. Logs are in `%APPDATA%\Neverdark Gateway\logs`.
- Network: the gateway binds `127.0.0.1` only, on the first free port from 8787 to 8797. If every one of those ports is taken,
  the application says so instead of starting half way.
- A second launch focuses the window that is already open rather than starting a second gateway.
- Upgrading from 0.2.2 or earlier: the update signing key changed in 0.2.3, so install 0.2.3 by hand once, over the
  existing copy; your data is kept ([`HANDOVER.md`](./HANDOVER.md) §12.8).
- Updates: Settings → About has **Check for updates**. A manifest is trusted only after its Ed25519 signature verifies
  against the public key built into the application, and the downloaded installer's SHA-256 is checked against the signed
  manifest before it is kept and again before it is run. Nothing downloads or installs without your explicit action, and
  automatic checking is off by default. **No release is published yet**, so checking reports that no feed was found; when
  a release is published, the update installs over the running application and the next start confirms the new version.
- The installer's checksum, the source commit it was built from and the acceptance checks that still need a real Windows
  machine are recorded in [`HANDOVER.md`](./HANDOVER.md). **No Windows acceptance run has been performed:** the desktop
  lifecycle was exercised with a Linux package of the same shell under Xvfb, which covers the window, gateway supervision,
  shutdown and data persistence, but not the installer wizard, shortcuts, SmartScreen, the uninstaller, an in-app update
  or Chromium on a Windows kernel. Treat 0.2.3 as a candidate build for the owner's own install test, not as a verified
  Windows release.

Building it from this checkout needs Docker and Node, not Windows:

```bash
packaging/windows/stage.sh              # in the dev container: builds the UI, bundles the server, stages the payload
packaging/windows/build-installer.sh    # on the host: assembles the desktop application and builds the installer
```

`packaging/windows/stage.sh` writes to `desktop/payload` (gitignored), which the installer script reads, so it must run in the
container that has `node_modules`. The desktop shell is `desktop/src/main.js` (window, lifecycle, menus) and
`desktop/src/gateway.js` (gateway supervision), the icon generator is `packaging/windows/icon`, and the installer script is
`packaging/windows/installer.nsi`, compiled with `makensis` — electron-builder's own NSIS target needs Wine on Linux and is
not used here.

---

## Updates

Neverdark Gateway updates itself from a **signed manifest**, and only when you ask it to.

- **Discovery.** *Settings → System and diagnostics* shows the installed version and a **Check for updates** action. The
  gateway fetches `update-manifest.json` from the latest GitHub Release of this repository, verifies its **Ed25519
  signature** against the public key built into the application, and only then reads the version, platform, download URL and
  SHA-256 it names. A newer, compatible version becomes an offer — in the card and in a notification at the top of the app.
  Nothing is downloaded by checking. Automatic checking is a setting and is **off by default**.
- **Download.** **Download and Install** streams the installer to `<data dir>/updates` and reports the bytes it actually
  received, the percentage against the size the server or manifest states, and the measured transfer speed. If no size is
  known the interface shows an indeterminate bar instead of an invented percentage. The SHA-256 is computed while the bytes
  arrive and checked against the signed manifest; a mismatch, a truncated file or an interrupted transfer is discarded.
- **Install.** The verified installer is launched by the desktop application, which closes itself first so the files can be
  replaced and lets the installer show its own real progress. The installer's finish page starts the new version, and the
  application confirms the update on the next start by comparing the running version with the installation it recorded
  before launching. A failed or interrupted installation leaves the previous version and all user data in place and is
  reported as such.
- **Your data is never part of an installer.** The database, master key, administrator account, providers, keys, routes,
  settings and request history live in `%APPDATA%\Neverdark Gateway\data` and are untouched by an update.
- **The signing key is the owner's.** `npm run update:keygen` creates the Ed25519 pair outside the repository; only the
  public half is ever built into the application. `npm run update:sign` signs a manifest with the private half, which stays
  offline. Until a public key is configured the application reports that it cannot verify updates and trusts nothing.
- **Production feed status.** The feed is this repository's GitHub Releases and **no release has been published**, so an
  installed build reports that no update feed was found. The update tests run against a local feed with a test key pair;
  that feed is never the default and is never packaged. See `HANDOVER.md` §12 for the publishing procedure.

---

## Clients

The **Clients** screen is the integration surface. Every client — a coding agent, an SDK, an editor — reaches the gateway
the same way: a base URL and a gateway key. The gateway itself is client-neutral; nothing in its request path knows which
client is calling.

What the screen adds is attribution. A client can *own* its key: provisioning from the Clients screen creates a key bound to
that client, with its own budget, so the traffic it produces is a real aggregation of the request log rather than a guess
from a user agent. Provisioning, budget changes, key rotation and revocation all happen there, and the plaintext key is
shown exactly once.

### Local desktop HTTP clients

1. On the loopback dashboard open **Clients → Register client → Custom app**. Choose a dedicated name and copy the issued gateway key once. Keep the initial zero budget for setup.
2. Open the client's **Configuration** section. Test the key locally and select a listed model or route. Save the selection to reuse it. A successful check verifies the credential and available target only.
3. Choose **Download · Postman v2.1**. The collection contains verification and discovery requests. Selecting a target adds JSON and streaming chat examples. Inspect the loopback address before using it, especially after restarting the desktop gateway.
4. Import the collection into a local workspace using the client's collection importer. In Insomnia use the Scratch Pad workspace actions menu. The specification editor expects OpenAPI documents. Set `NEVERDARK_API_KEY` in a private, unsynced environment and select that environment. Keep provider credentials out of the client.
5. Send `POST /verify` first. A 401 means the client key is missing, invalid or disabled. A 403 can indicate a client mismatch or proxy. A 404 can indicate a stale target. Recheck the client ID, direct loopback connection and model list. A 402 blocks spending. Check pricing, budget and outstanding reservations before retrying. Never clear a reservation without accounting for possible charges.
6. Only when you intend to send a request, replace `<TEXT>` and send one chat example. Use **Requests** to check the client, resolved model, route and reported usage. Cancelling cannot reverse upstream work. Revoke the key in **Clients** and remove it from the private environment when finished.

**Acceptance scope.** Insomnia Desktop 13.3.0 on Windows imported six requests from two combined exports through a temporary loopback URL. Direct JSON and routed SSE completed against a simulated provider. The dedicated client recorded 12 input and 6 output tokens across those two successes. A zero budget blocked chat, cancellation disconnected the upstream socket, and the revoked key returned 401. A stream interruption retained its budget reservation pending reconciliation. Native file import, Postman itself and dedicated AI desktop assistants were not verified in that exercise. Use a disposable environment for third-party testing because clients can update themselves.

Each client carries a verification status that says what has actually been done:

| Status | Meaning |
| --- | --- |
| `contract` | generic gateway contract for a registered custom client, with external application status unknown |
| `tested` | exercised by this repository's automated tests |
| `documented` | configuration taken from the client's own documentation; not run here |
| `unverified` | declared, but no verified configuration exists yet |

**Jael** is a separate application, still in development, and its integration is `unverified`: no Jael build has been tested
against this gateway, so no environment variables, endpoints, credential format or model-routing mechanism is claimed for it.
Jael is not this product and is not presented as a completed or flagship integration — the entry states that plainly instead
of shipping invented configuration. Grok Build and Antigravity are not listed at all for the same reason.

Any client holding a key can read what this gateway actually supports from `GET /v1/gateway/capabilities` — the same
descriptor for every client, with no client-specific branch.

---

## Project principle

**One gateway. Multiple providers. Multiple models. Multiple coding agents. Unified control.**

If a feature is presented as working, it works — and if it does not, this file says so.
