# Installation, configuration and troubleshooting

## From source
```
npm ci
npm run build
node dist/cli.js init
node dist/cli.js start          # or: npm run desktop
node dist/cli.js dashboard      # one-time link to the UI
```

## Windows
`npm run dist:win` produces `release/NeverdarkGateway-Setup-<version>.exe` (per user, unsigned, default Electron icon). The app starts the gateway; `gateway.cmd` in the install folder is the CLI (it is not added to `PATH`).

**Install, upgrade, uninstall and interrupted-update recovery have not been tested on Windows.** User data lives in `%APPDATA%\NeverdarkGateway`, outside the install folder, and is kept on uninstall.

## Configuration
`config.json` with `"version": 1`. `gateway config validate [file]`, `gateway config show`. Edits are picked up live (address and TLS need a restart); an invalid edit keeps the last valid settings and shows the error.

Keys: `server`, `providers`, `models`, `routes`, `aliases`, `retry`, `breaker`, `timeouts`, `privacy`, `logging`, `tools`, `budgets`, `mcp` — see `src/core/config/schema.ts`.

### Migrations
Schema changes add a step to `MIGRATIONS` in `config/store.ts`; the old file is saved as `config.json.v<n>.bak`. The database has its own version. A newer config or database is refused by an older gateway. On start, agent configs pointing at an old address or install path are rewritten.

Version 1 is the first schema, so there are no migration notes yet.

## Troubleshooting
Run `gateway doctor`; see `gateway logs` and `gateway.log`.

| Symptom | Cause |
|---|---|
| 401 from the gateway | Token missing or revoked; wire the agent again. |
| 403 "host is not allowed" | Add the name to `server.allowedHosts`. |
| 404 "unknown model" | Use `provider/model`, a route, or add an alias. |
| 429 | Token rate limit or budget; see Security → events. |
| 502 "returned 401" | The provider rejected its key. |
| Agent forgets instructions on Ollama | Context too small; raise `num_ctx`. |
| Claude Desktop shows no tools | Gateway not running, or the Store build reads another config path. |
