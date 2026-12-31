# Handover — repository audit and current state

Written for the next developer picking this repository up. It records what exists on each branch, which branch is the
development baseline, what was repaired, and how to prove the gateway works. Everything below was observed in this
repository; where something could not be verified, it says so instead of implying coverage.

---

## 1. Branch inventory

| Branch | Tip | What it contains |
| --- | --- | --- |
| `main` | `7afc891` *Add initial Neverdark Gateway App README* | One commit. The README only — no application code. |
| `initial-project-setup` | `7470c9d` | The full gateway, in four commits: `d0e81ab` gateway with multi-dialect routing, `99cf299` administrator account and password reset, `8380144` Jael agent manifest with agent-scoped keys, `7470c9d` a refactor that replaced the Jael-specific integration with a client-neutral capability descriptor. |
| `initialize-development-environment` | `d3508ec` | An independent implementation forked from the same README commit: `9a3f5b7` gateway protocols, routing, security, storage and MCP; `17f86e7` MVP with CLI, agent wiring, desktop UI, tests and a Windows build; `d3508ec` a dashboard rebuilt around nine workspaces. It shares no code with `initial-project-setup` (4 commits unique to the latter, 3 unique to this one). |
| `repository-audit` | this branch | The development baseline. `main` plus one commit that carries the `initial-project-setup` code (63 files) together with the client-registry restoration described in §2. Against `initial-project-setup` it is 15 files: the free-text Agents page and its admin route are gone, replaced by `server/src/clients/registry.ts`, `server/src/admin/clients.ts`, `web/src/pages/Clients.tsx` and `server/test/clients.test.ts`. |

**Decision:** `initial-project-setup` is the baseline, because it is the only branch with a complete, tested application
(routing, adapters, admin API, UI, tests). `initialize-development-environment` is kept as an alternative history and was not
merged: its two implementations cannot be reconciled without discarding one of them, and the `initial-project-setup` line is
the one this work continues.

**Consequence of the squash:** this branch's first commit contains the whole application rather than its four original
commits, so `git log` here does not show the development history. The history is intact on `initial-project-setup`; read it
there when you need the reasoning behind a file.

---

## 2. What the audit found, and what was repaired

### 2.1 Client-scoped functionality was lost in `7470c9d`

Commit `8380144` introduced Jael as a first-class agent: a manifest, agent-scoped keys, and sign-in options. Commit
`7470c9d` removed the client-specific integration in favour of a generic capability descriptor — correctly, since the gateway
must not branch on a client — but it also removed the ability to bind a key to a client, which is what made per-client usage
and budgets possible. The Agents page was left behind as a free-text label, so attribution fell back to a guess from the
User-Agent header.

**Repair (this branch):**

- `server/src/clients/registry.ts` is the single source of known clients, each with an honest status: `tested`,
  `documented` or `unverified`. A client with `unverified` status must carry no configuration — Jael is listed as the
  flagship and is `unverified`, because no Jael build has been run against this gateway.
- `server/src/admin/clients.ts` provisions, rotates and revokes a client's key (`POST /api/clients/:id/provision`,
  `DELETE /api/clients/:id`) and aggregates that client's usage from the request log.
- `api_keys.client` holds the registry id. The gateway's request path stays client-neutral: the capability descriptor in
  `server/src/gateway/capabilities.ts` contains no branch, field or wording specific to any client.
- `requests.client` is renamed in the API to `clientLabel` and shown as "Observed client", so a user-agent guess is never
  mistaken for key ownership.

### 2.2 Unknown model prices were recorded as `$0` and budgets did not block them

Observed before the fix, against a mock upstream: a model absent from the reference price table was stored with price `0`,
a request through it recorded `costUsd: 0`, and a key with a `$0.01` budget accepted 6,000 tokens of upstream usage and
still reported `$0` spend. Paid usage could be silently unbudgeted.

**Repair (this branch):**

- `models.priced` (`INTEGER NOT NULL DEFAULT 1`) distinguishes "no price configured" from "genuinely free". A discovered
  model with neither an explicit price nor a reference price is stored with `priced = 0`.
- `requests.unpriced` (`INTEGER NOT NULL DEFAULT 0`) marks a request whose cost is unknown. Its `cost_usd` stays `0` but is
  never presented as a measurement: the request log shows `unpriced`, and the provider screen says "no price set".
- `requirePriceableTargets()` in `server/src/gateway/auth.ts` drops unpriced targets for a key that carries a spend budget
  and, when nothing priceable is left, answers `402 unpriced_model` with the model name and the remedy. Keys without a budget
  are unaffected.
- `updateModelPricing()` sets `priced = 1`: an operator setting the prices — even to `0` for a model that really is free — is
  what makes a model priceable.
- The capability descriptor reports `priced` per model and states the rule in its `limits`, so a client can tell an unknown
  price from a zero one.

---

## 3. Running it

```bash
npm install
npm run dev        # API on :8787, Vite UI on :3000 proxying /api and /v1
npm test           # vitest, including a full end-to-end run against a mock upstream
npm run typecheck  # tsc --noEmit for server and web
```

There is no administrator in a fresh `NDG_DATA_DIR`: the UI shows **Create your administrator account** and
`POST /api/auth/setup` claims it. Never seed credentials. Recovery is `npm run admin:reset -w server` (creates the account or
replaces its credentials and deletes every session).

Point `NDG_DATA_DIR` at a throwaway directory when you need a signed-in session for a check, so the real gateway stays
unclaimed.

---

## 4. Verification performed

| Check | Result |
| --- | --- |
| `npm test` | 4 files, **36 tests passed** (`clients` 8, `gateway` 20, `admin-account` 7, `admin-cli-create` 1). |
| `npm run typecheck` | Clean for `server` and `web`. |
| First-run UI | A fresh `NDG_DATA_DIR` served **Create your administrator account** on port 3000; submitting the form signed in and opened the dashboard. |
| Recovery CLI | `npm run admin:reset -w server -- --username operator --password …` replaced the password; the old password then returned `401`, the old session cookie reported `authenticated: false` and admin routes returned `401`, and the new password signed in. |
| Jael-scoped key | `POST /api/clients/jael/provision` returned a key; `GET /v1/gateway/capabilities` with it answered `200`, `object: gateway.capabilities`, `contractVersion: "1"`, `key.client: "jael"`, `key.name: "Jael key"`, and reported the unpriced model as `priced: false`. |
| Usage logging | A chat completion through that key returned `200` with 1,000 prompt and 1,000 completion tokens; the request log recorded the same tokens against key "Jael key". |
| Cost integrity | The same completion was logged `unpriced: true, costUsd: 0`; a key with a `$5` budget was refused `402 unpriced_model`; after setting the model's prices it succeeded and the log recorded `costUsd: 0.01`, `unpriced: false`, with key spend `$0.01`. |
| UI labels | Request log shows `unpriced` in the cost column and "unpriced — no price set" in the detail drawer; the provider model list shows "no price set — usage is recorded as unpriced" while a priced model still shows its per-1M prices. |

Not verified: any behaviour against a real Jael build, or against live vendor APIs — the mock upstream and the repository's
own tests are the evidence here.

---

## 5. Known gaps

- **Jael configuration is unknown.** The registry entry is deliberately empty until the real application has been tested
  against this gateway. Testing it needs the Jael project itself.
- **Unpriced cloud models cannot be budgeted.** They are now refused for budgeted keys instead of being undercounted; giving
  them a price is the operator's job.
- **Streaming usage** from upstreams that never send a usage block still records zero tokens (and therefore zero cost). This
  is a property of those servers, not a pricing decision, and is listed under "Scope and limits".
- **`main` is still README-only.** This branch needs a pull request to become the repository's real baseline.

---

## 6. Where things live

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
