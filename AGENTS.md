# Repository conventions

Notes for anyone — human or agent — working in this repository. Read this before changing code.

## Layout

- `server/` — Fastify + TypeScript API. ESM, run through `tsx`; there is no build step for the server.
- `web/` — React 18 + Vite + Tailwind v4 single-page app.
- Both are npm workspaces; run commands from the repository root with `-w server` / `-w web`.

## Product identity

**Neverdark Gateway is the product under development in this repository.** It is a local-first AI gateway: it sits between a
user's tools and their model providers and decides which provider serves each request.

**Jael is a separate application**, developed outside this repository and not included in it. It is in development and
**unverified**: no Jael build has ever been run against this gateway, so no environment variables, endpoints, credential
format or model-routing mechanism is claimed for it.

- Jael is **not** Neverdark Gateway's flagship product, and must not be described as one.
- Jael is not completed, production-ready or integrated. Do not describe it as any of those.
- Jael may eventually use the gateway as a client, like any other. Any integration must be implemented and tested here
  before it is described as working; until then its registry entry stays `unverified` with `body: null` and `connect: null`.
- Do not make Jael integration a development priority without explicit direction from the owner.
- The gateway's request path stays client-neutral: no branch, field or wording specific to any named client.

## Security and privacy that must be preserved

These are product requirements, not preferences. A change that breaks one is a regression, not a trade-off.

- **Credentials never leave the server.** Provider keys are encrypted with `encryptSecret` and exposed only as a masked hint.
  Never add an endpoint that returns a decrypted key, and never log one.
- **A gateway key is shown once.** A newly issued key appears only at its one-time disclosure; afterwards only a prefix hint
  exists. Never store, re-display or log a full key, and never put one in an example, a fixture that ships, or documentation.
  Use `NEVERDARK_API_KEY` as the placeholder in examples.
- **One administrator, never seeded.** No default credentials, no demo login, no seeded hash. Recovery is the CLI.
- **Message content is never persisted.** `requests` rows hold metadata only.
- **An unknown price is not a zero price**, and an unknown metric is not `0` or `100%`. Show `—`.
- **Never initiate paid activity** and never silently connect a provider or substitute a different model or route for the
  one the operator chose.
- **Never weaken authentication, authorization, CSRF protection or encryption** to make a feature appear to work.
- **Never fabricate capability.** An unimplemented integration is a line under "Scope and limits", not a control.

## Non-negotiables

- **No fabricated capability.** If a provider, endpoint or integration is not implemented, it must not appear as a control in
  the UI or as a claim in the README. Add it to the "Scope and limits" section instead.
- **Message content is never persisted.** `requests` rows store metadata only. Do not add prompt or completion text columns
  without an explicit product decision.
- **Credentials never leave the server.** Provider keys are encrypted with `encryptSecret` and exposed only as a masked hint.
  Never add an endpoint that returns a decrypted key.
- **Prices are estimates.** Every cost figure in the UI is labelled as an estimate because prices are editable references.
- **An unknown price is not a zero price.** `models.priced = 0` means no price is configured for that model. Such requests
  are stored with `requests.unpriced = 1` and their cost is unknown, not `$0`; a key that carries a spend budget refuses the
  model with `402 unpriced_model`. Setting a model's prices — even to `0` for a model that genuinely costs nothing — is what
  makes it priceable. Never default a missing price to a free model.

## Adding a provider adapter

1. Implement the `Adapter` interface from `server/src/types.ts`: `chat`, `stream`, `listModels`, `probe`.
2. `stream` yields canonical `StreamEvent`s (`text`, `tool_start`, `tool_args`, `usage`, `finish`). Never yield provider-shaped
   payloads — the ingress layers own the wire formats.
3. Map the provider's finish reasons onto `FinishReason`.
4. Throw `UpstreamError(message, status, retryable)` so routing can decide whether to fail over. Mark genuine client errors
   (bad request, auth) as non-retryable.
5. Register it in `ADAPTERS` in `server/src/providers/index.ts` and add a preset if it is a well-known endpoint.
6. Add a case to the mock upstream in `server/test/gateway.test.ts` and assert both the non-streaming and streaming paths.

## Adding an ingress dialect

Translate the inbound request into the canonical `ChatRequest`, call `executeChat` / `executeStream`, then translate the
result back. Do not call adapters directly — that bypasses routing, circuit breaking and logging.

Streaming responses must fetch the **first** event before writing the `200` header, so a total upstream failure can still
return a normal JSON error.

## Watchers and processes

The API is run with `tsx` (no watch by default in `npm start`; `npm run dev` uses `--watch`). The Vite dev server runs on port
3000 and proxies `/api` and `/v1` to `NDG_API_TARGET` (default `http://127.0.0.1:8787`).

`web/vite.config.ts` appends the sandbox host domain to `allowedHosts` only when `BASE44_PREVIEW_MODE === '1'`, because the
preview proxy reaches the dev server through a host name that changes between environments. With the flag unset, Vite's
default host checking applies unchanged.

## Windows desktop application

The Windows application is a real desktop application, not a console program that opens a browser. `desktop/` is the
Electron shell (its own npm project, deliberately not a workspace, so the gateway install stays lean); it owns the window
and supervises the gateway, which is the same bundled server the browser UI talks to.

- `desktop/src/main.js` — application lifecycle: single instance, window, splash, menus, error dialogs, shutdown.
- `desktop/src/gateway.js` — the gateway supervisor: port choice, orphan reaping, spawn without a console window,
  readiness polling, graceful stop, crash reporting. No Electron imports, so `desktop/test/` drives it with plain Node.
- `packaging/windows/stage.sh` (dev container) builds `web/dist`, bundles the server with esbuild and stages `node.exe`,
  `app/server/index.mjs`, `app/web/dist` and the runtime packages into `desktop/payload`.
- `packaging/windows/build-installer.sh` assembles the application with electron-builder (`--win dir`) and runs `makensis`
  on `packaging/windows/installer.nsi`, writing `releases/windows/Neverdark-Gateway-Setup-<version>.exe` plus
  `SHA256SUMS.txt`.

Rules that keep the installed application honest:

- The gateway server is **bundled**, not shipped as TypeScript: ESM output with a `createRequire` banner (Fastify's
  CommonJS internals use dynamic `require`) and `better-sqlite3` left external. A Linux `.node` file must never be shipped —
  the win32-x64 prebuild for the bundled Node ABI is downloaded during staging.
- The shell owns the data location and the port: data in `%APPDATA%\Neverdark Gateway\data` (the same path the 0.1.0
  launcher used, so existing installations keep their data), `NDG_WEB_DIST` pointing at the installed UI, `127.0.0.1`
  binding only, ports 8787–8797. Nothing is written next to the installed program.
- The shell passes `NDG_SHUTDOWN_ON_STDIN=1` and stops the gateway through its stdin pipe: a `shutdown` line or the pipe
  closing ends it cleanly. That closing pipe is also what stops the gateway if the shell itself dies, so a crashed window
  cannot leave a server running. Do not remove that contract; do not add an HTTP shutdown endpoint instead.
- Do not use electron-builder's `nsis` target on Linux: generating its uninstaller needs Wine. The installer is written in
  `packaging/windows/installer.nsi` and compiled by `makensis`.
- The uninstaller deletes program files, shortcuts and registry entries, and asks before removing user data — it keeps
  them by default. Never make data deletion implicit.
- `desktop/build-resources/icon.ico` is generated, not hand-drawn: `go run packaging/windows/icon/main.go
  desktop/build-resources/icon.ico` (multi-resolution, 16–256 px). Regenerate it when the mark changes.
- Rebuild the installer after changing server, web, desktop or packaging code, and update the artifact size, SHA-256 and
  build commit in `HANDOVER.md` §8; a recorded hash that no longer matches the file is worse than none.
- The installer and the unpacked application are **build output, not sources**: `releases/windows/win-unpacked/` and
  `releases/windows/*.exe` are gitignored because the Electron installer is ~140 MB (the 0.2.3 build is 139,666,283 bytes,
  i.e. 139.7 MB or 133.2 MiB), above GitHub's 100 MB per-file limit, and cannot be committed. Only
  `releases/windows/SHA256SUMS.txt` is tracked. Never commit the binary or its unpacked files; deliver it by building it,
  or by uploading it to a GitHub Release (assets allow up to 2 GiB).
- **Linux evidence is not Windows acceptance.** This host has no Windows machine: the shell is exercised as a Linux package
  of the same Electron configuration under Xvfb, which proves the window, supervision, shutdown and persistence logic but
  says nothing about the NSIS wizard, shortcuts, SmartScreen, the uninstaller or Chromium on a Windows kernel. Report those
  as not verified until someone has run the installed application on Windows 10/11 and recorded it in `HANDOVER.md` §8.
  Never describe the installer as "tested" or "accepted" on the strength of a Xvfb run.

## Clients

`server/src/clients/registry.ts` is the single source of truth for the clients the gateway names. Adding one means adding an
entry there — not a page, not a route, and never a claim about a product the gateway has not been tested against.

- `status` is evidence, not marketing: `tested` only when this repository's tests exercise it, `documented` when the
  configuration comes from the client's own documentation, `unverified` when nothing is verified. A client with `unverified`
  status must have `body: null` and `connect: null` — state that the configuration is unknown rather than inventing one.
- A client owns its key through `api_keys.client`, which holds the registry id. `POST /api/clients/:id/provision` creates or
  rotates that key; `DELETE /api/clients/:id` revokes it. Do not let a key's client be free text — that is what the Clients
  screen exists to replace.
- The gateway's request path stays client-neutral. The capability descriptor in `server/src/gateway/capabilities.ts` must
  contain no branch, field or wording specific to any named client. The registry has no ranking flag: a client is listed
  with its evidence, and Jael goes through the same contract as everything else (see **Product identity**).
- `requests.client` is a name guessed from the user agent and is exposed as `clientLabel`. It is not the client a key is
  bound to.

## The administrator account

There is exactly one administrator and it is never seeded — a fresh `NDG_DATA_DIR` has no `admins` row, so the UI renders
`Create your administrator account` and `POST /api/auth/setup` claims it. Never add default credentials, a demo login or a
seeded hash; if you need a signed-in session for a check, create one through the setup form against a throwaway
`NDG_DATA_DIR` and leave the real one unclaimed.

Recovery lives outside HTTP: `npm run admin:reset -w server` (`server/src/scripts/admin.ts`) creates the account or
replaces its credentials and deletes every session. `setAdministrator()` in `server/src/admin/auth.ts` is the single write
path used by setup, the CLI and password rotation, so policy changes belong there.

## Settings

`server/src/settings.ts` is the single place operator settings are read, validated and written. They live in the `settings`
table, so they survive a restart, and each value is read at the moment it matters — never cached at boot.

- **A setting must have an effect.** If the architecture cannot honour it (listening address, rate limiting), show it as a
  fact with an explanation instead of a control that does nothing. `updateAutoCheck` is a real control: the gateway reads it
  when it decides whether to check the feed.
- Validate in `validateSettingsPatch()` and reject the whole update on the first bad field, so a setting never half-applies.
- Defaults must reproduce the behaviour that existed before the setting: recording on, retention 0 (keep everything),
  12-hour sessions, no default budget.
- **Request recording off is not accounting off.** `recordRequest()` still adds spend, request count and last use to the key
  when no row is written; a privacy choice must never turn into unbudgeted paid usage.
- **Retention prunes the request log only.** Providers, models, routes, keys, sessions and already-charged spend are
  configuration and accounting, not history, and are never deleted by a sweep.
- Never put a secret in a settings value, a diagnostics response or a log line. Diagnostics may report paths, sizes, counts
  and error messages; provider keys are masked hints everywhere.

## Updates

`server/src/updates/` is the whole update system: `manifest.ts` (shape, canonical bytes, Ed25519 verification),
`feed.ts` (where manifests come from), `download.ts` (real progress and checksum), `manager.ts` (the state machine),
`trust.ts` (the public key) and `index.ts` (the process singleton and the desktop handoff).

- **Only a public key ships.** The private signing key never enters this repository, the installer, the build output, a log
  line or this document. `npm run update:keygen` creates the pair outside the repository; the public half goes into
  `server/src/updates/trust.ts` and `packaging/update-public-key.txt` (both carry the owner's key, fingerprint
  `0a9c24546d6460de`, rotated in 0.2.3 after the previous private key was lost). The private key needs two backups outside
  the repository and any disposable sandbox; never record its location here. `.gitignore` ignores signing-key files and `packaging/windows/stage.sh` fails the build if a PEM
  private key is found in the staged payload. The one private key in the repository is the throwaway fixture at
  `server/test/fixtures/update-feed/test-signing-key.pem`: it is not the production key, its public half is not the
  embedded trust anchor, and a test proves the shipped build refuses manifests it signs.
- **The embedded public key is the trust anchor.** Changing it breaks updates for every installation already shipped;
  a new key needs a manual reinstall path, not a silent swap (0.2.2 and earlier: `HANDOVER.md` §12.8). The full architecture, manifest format, key handling and
  release-signing procedure are in `HANDOVER.md` §12.
- **Verify before believing.** A manifest's signature is checked before any of its fields are used, and the downloaded
  installer's SHA-256 is checked before it is kept and again before it is launched. Unsigned, tampered, truncated or
  mismatched artifacts are discarded — never "warned about and run anyway".
- **The canonical bytes live in one place.** `canonicalManifestBytes()` defines what is signed; `npm run update:sign` uses
  that same function. Never re-serialise a manifest in a second implementation.
- **Progress is measured, never simulated.** Percentages come from received bytes against a known size; with no known size
  the percentage is `null` and the interface shows an indeterminate bar. Speed only from real transfer data. No timers.
- **Nothing happens without an explicit action.** A check never downloads; a download never installs; installation starts
  only from the operator's `Download and Install`. Automatic checking defaults on for fresh databases only. Preserve legacy unset and explicit preferences.
- **Central distribution.** Use packaging/distribution/README.md. Only signed offers and final installers may be globally readable after approval. Keep origin writes private. Never fall back to GitHub Releases.
  Optional NDG_UPDATE_FEED_TOKEN is for same-origin HTTPS only. Never print or package it. Keep the production
  trust anchor unchanged. Only the disposable signed upgrade job may use the isolated test feed and fixture signer.
- **The shell installs, the gateway verifies.** The gateway sends the installer path over private child IPC after verifying the
  artifact; `desktop/src/main.js` launches only a `.exe` inside `<data dir>/updates`, stops the gateway through its stdin
  contract and closes, and the installer's finish page starts the new version. The next start confirms the version from the
  recorded pending installation — an update is never marked successful before that.

## Themes

One implementation, two themes. `web/src/index.css` holds the tokens: `@theme` defines the dark palette (the default) and
`[data-theme="light"]` overrides it. Components use the same classes in both themes; nothing is duplicated per theme.

- Use the semantic tokens, never a literal hex value: `text-ink` for the strongest text, `bg-void`/`bg-panel`/`bg-panel-2`/
  `bg-panel-3` for surfaces, `bg-sunken` for inputs, `border-line` for borders, `bg-ink/5` for subtle overlays, `scrim` for
  modal backdrops.
- `text-slate-100…600` is remapped in the light theme so the scale keeps its role (100 = strongest ink, 600 = most muted).
  Keep using it for text hierarchy rather than inventing new greys.
- Text-bearing accent colours (ember/mint/rose/amber/iris) are darkened by the light theme; the `500` steps stay as fills
  (primary buttons, meters, chart strokes). Check a new colour in both themes.
- Appearance is stored per browser under `ndg.theme` and applied before first paint by the inline script in `web/index.html`.
  If you change the key or the resolution rule, change it in `web/src/lib/theme.tsx` **and** that script.
- Dark stays the default for a browser that has never chosen.

## Onboarding

The Overview checklist is derived from stored state in `GET /api/system/onboarding`: a provider row (with a recorded
connection test), discovered models, a route, a key bound to a client, and a recorded successful request. Never mark a step
done from a visited page, a client-side guess or a fabricated connection, and never create configuration on the user's
behalf to make the checklist look complete.

## Testing

```bash
npm test           # vitest, includes a full end-to-end run against a mock upstream
npm run typecheck  # tsc --noEmit for server and web
```

The integration test boots the real Fastify app on an ephemeral port with `NDG_DATA_DIR` pointed at a temp directory, then
drives it over HTTP. When adding a route, add it there rather than testing internals.

Use scripts/test-desktop-ui.py with a built web app, Python Playwright and Edge. It runs against an isolated gateway. The custom-client check covers registration, invalid credentials, a zero budget, secret-free configuration and revocation.

### Local agent acceptance

Keep launcher detection, registration, saved target and authenticated key checks distinct. Only POST /v1/gateway/agent/verify can diagnose a zero or exhausted dedicated key without spending. Keep direct loopback, client matching and rate limits on that check. Never dispatch to a provider from verification. A saved target is an example for the client and must never override request routing. Verify HTTP behavior with server/test/clients.test.ts. Keep credentials out of examples and browser storage.

Insomnia Desktop 13.3.0 exercised the generic HTTP contract through a loopback collection URL. See README for the tested scope. Preserve separate evidence for desktop HTTP clients, AI assistants and packaged Windows installation. Use a disposable VM with externally enforced network isolation for future third-party desktop acceptance. A temporary profile and proxy flags did not contain Insomnia's updater. Next, verify native file import in that environment.

## Style

- TypeScript strict mode in both workspaces. No `any` in new code unless it is parsing an upstream payload.
- The design system lives in `web/src/components/ui.tsx`; use those primitives rather than ad-hoc Tailwind for buttons, cards,
  inputs, badges and modals.
- Numbers, ids and endpoints use the mono font token; prose uses the sans token.
- Two themes, one implementation — see **Themes** above. Dark is the default; a new screen must be checked in both.

## Auto-route on the development branch

In Routes, choose Auto-route, approve destinations and save an alias. Use that alias as the model in Chat Completions, Playground or the generic text agent. Keep manual targets for native Responses and other endpoints. Existing aliases and client grants stay in place.

Automatic selection uses the current enabled, verified OpenAI-compatible provider registry and binds approval to the endpoint. Only explicitly zero-priced models with the required chat features qualify. Review missing feature declarations under provider models. Prefer loopback, use observed health and latency, and try at most four targets. Only retry explicit retryable HTTP 429/503 before output. Never replay ambiguous failures. Keep the zero-budget key gate intact.

Local checks passed (83 focused tests, server/web typechecks, web build and Edge UI suite). Fixtures exercise authenticated agent routing, cancellation, timeout, partial streams, pricing and destination changes. No external agent certification. Context filtering checks requested output against known windows without a full prompt tokenizer. Next work is independent coding-client tool-loop acceptance and model-specific context accounting.

## Authenticated coding-agent loops (supersedes the chat-only routing note)

Use a registered client Bearer key and the loopback base /v1/gateway/agent with an Auto-route alias as model. Enable verified chat, stream, tools and required tool-choice/parallel capabilities only where supported. Approve remote destinations explicitly. Automatic selection requires known zero prices. An exhausted or zero-budget credential is still rejected.

Clients execute functions locally. Return the assistant calls and exactly one tool message per ID before the next turn. The gateway buffers streamed function calls through completion and rejects incomplete calls. It cannot prevent a client independently resubmitting a completed operation in a separate history. Do not replay an ambiguous timeout or a stream after output.

Native /v1/responses uses separate model endpoint permission and existing unbudgeted-key requirement. Automatic selection still excludes paid and unknown models. Fresh foreground turns can fail over on HTTP 429/503 before output. Retained turns require X-NDG-Local-Continuation: true and the same owner, alias and destination. No background retry. Output caps must fit a known context window when supplied. No verified tokenizer/chat template exists in the registry for exact input preflight. Use provider-reported usage only.

Agent loopback CI 53318044415 ran Pi 0.73.1 and OpenCode 1.19.6 on disposable Ubuntu with simulated providers, real file reads, streaming, 503 failover and two tool-result turns. Trigger with [agent-loop] on this development branch. HTTP fixtures cover parallel result ordering, duplicate and partial call rejection, cancellation and native continuation. 83 focused tests and both typechecks passed locally. No independent live model, native coding-client Responses, Claude Code or Grok Build certification. Next validate native coding clients and trusted model-specific context counting.
