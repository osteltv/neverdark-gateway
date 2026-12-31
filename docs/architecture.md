# Architecture

```
agent / app ──HTTP──▶ server/http  (auth, host/origin check, rate limit)
                       ├─ /v1/*  → server/inference → routing/router → server/prepare → provider
                       ├─ /mcp   → mcp/server ── mcp/hub ──▶ external MCP servers
                       └─ /api/* → server/admin  ◀── desktop UI, CLI
stdio MCP client ──▶ `gateway mcp-stdio` (cli/bridge) ──▶ /mcp
```

## Data flow
A prompt goes from the agent to this process, then to exactly the provider shown in the response headers `x-neverdark-provider` / `x-neverdark-model`. Nothing else receives it. Metadata (never content, unless enabled) is written to `gateway.db`.

## Protocols
If the provider speaks the client's protocol, the body is forwarded unchanged except the model name (plus `stream_options.include_usage` for Chat, and policy filtering). Otherwise it is translated through `protocols/ir.ts`. Features with no equivalent are rejected with HTTP 400; anything adapted or left out is listed in `x-neverdark-adaptations` and the request log.

## Reliability
Retries with backoff (honouring `Retry-After`) and fallback happen only before output reaches the client. After that a failure is reported in the stream. First-byte and idle timeouts, client-disconnect cancellation, graceful shutdown (5 s drain). SQLite in WAL mode; config and state files are written atomically.

## Files in the data folder
`%APPDATA%\NeverdarkGateway` (Windows) or `~/.neverdark`: `config.json`, `secrets.json` (AES-256-GCM), `master.key`, `gateway.db`, `wiring.json`, `gateway.pid`, `gateway.url`, `gateway.log`.

## Decisions
| Choice | Reason |
|---|---|
| TypeScript on Node ≥ 22.18 | One language for gateway, CLI and UI; official MCP SDK; runs unbuilt in development. Rust/Go would give a smaller binary but split the codebase. |
| `node:sqlite`, built-in crypto | No native modules, so packaging needs no compiler. Node still labels SQLite experimental. |
| Electron | Bundles the runtime the CLI and stdio bridge need; installed app needs no Node. Cost: ~120 MB installer. |
| Plain `node:http` | Exact control of streaming and backpressure. |
| No built-in price or capability tables | They go stale and would be presented as fact. |
