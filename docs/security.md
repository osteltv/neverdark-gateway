# Security and privacy

## Defaults
- Listens on `127.0.0.1` only.
- **Prompts, completions and tool payloads are not stored.** `logging.content: true` stores them unencrypted in `gateway.db`; turning it off deletes them at the next hourly prune.
- Request metadata is kept 90 days (`logging.retentionDays`).
- Every API call needs a token. Scopes: `inference`, `mcp`, `admin`. Tokens are stored as SHA-256 hashes; the admin and agent tokens are also kept in the encrypted vault.

## Credentials
Provider keys are in the vault, never in `config.json`, logs or agent configs. The master key is protected with Windows DPAPI (current user); on other systems it is an owner-readable file. `NEVERDARK_MASTER_KEY` overrides it.

Claude Code, Codex, Grok Build, Antigravity and other URL-based wirings put a **gateway** token (not a provider key) in the agent's config file. Claude Desktop uses the stdio bridge and holds no token.

## Controls
- DNS rebinding and cross-site protection: `Host` and `Origin` must be loopback or listed in `server.allowedHosts` / `NEVERDARK_ALLOWED_HOSTS`.
- Local-only mode, per route, per token, per request (`x-neverdark-privacy: local-only`) or globally.
- PII masking for cloud providers is pattern-based and can miss data.
- Tool allow/deny lists and per-call approval. MCP stdio servers are programs running with your user rights: add only ones you trust.
- A provider's `401/403` is reported to clients as `502`, so agents do not discard their gateway token.
- TLS and mutual TLS through `server.tls` (untested).

## Limits
- Software running as your Windows user can read the data folder and ask DPAPI to decrypt it.
- Dashboard sign-in codes are single-use, 5 minutes. The admin token lives in the tab's session storage.
- Tool filtering controls what the model is offered, not what an agent can run locally.
- The Windows installer is unsigned.
- `npm audit`: no findings in runtime dependencies; build tooling (electron-builder) has open advisories (2026-12-31).
