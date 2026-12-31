# Repository conventions

Notes for anyone — human or agent — working in this repository. Read this before changing code.

## Layout

- `server/` — Fastify + TypeScript API. ESM, run through `tsx`; there is no build step for the server.
- `web/` — React 18 + Vite + Tailwind v4 single-page app.
- Both are npm workspaces; run commands from the repository root with `-w server` / `-w web`.

## Non-negotiables

- **No fabricated capability.** If a provider, endpoint or integration is not implemented, it must not appear as a control in
  the UI or as a claim in the README. Add it to the "Scope and limits" section instead.
- **Message content is never persisted.** `requests` rows store metadata only. Do not add prompt or completion text columns
  without an explicit product decision.
- **Credentials never leave the server.** Provider keys are encrypted with `encryptSecret` and exposed only as a masked hint.
  Never add an endpoint that returns a decrypted key.
- **Prices are estimates.** Every cost figure in the UI is labelled as an estimate because prices are editable references.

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

## The administrator account

There is exactly one administrator and it is never seeded — a fresh `NDG_DATA_DIR` has no `admins` row, so the UI renders
`Create your administrator account` and `POST /api/auth/setup` claims it. Never add default credentials, a demo login or a
seeded hash; if you need a signed-in session for a check, create one through the setup form against a throwaway
`NDG_DATA_DIR` and leave the real one unclaimed.

Recovery lives outside HTTP: `npm run admin:reset -w server` (`server/src/scripts/admin.ts`) creates the account or
replaces its credentials and deletes every session. `setAdministrator()` in `server/src/admin/auth.ts` is the single write
path used by setup, the CLI and password rotation, so policy changes belong there.

## Testing

```bash
npm test           # vitest, includes a full end-to-end run against a mock upstream
npm run typecheck  # tsc --noEmit for server and web
```

The integration test boots the real Fastify app on an ephemeral port with `NDG_DATA_DIR` pointed at a temp directory, then
drives it over HTTP. When adding a route, add it there rather than testing internals.

There is no browser test harness in this repository. UI changes are verified by running the app and using it.

## Style

- TypeScript strict mode in both workspaces. No `any` in new code unless it is parsing an upstream payload.
- The design system lives in `web/src/components/ui.tsx`; use those primitives rather than ad-hoc Tailwind for buttons, cards,
  inputs, badges and modals.
- Numbers, ids and endpoints use the mono font token; prose uses the sans token.
- Dark surfaces only. The product has one theme by design.
