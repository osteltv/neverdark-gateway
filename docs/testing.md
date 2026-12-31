# Testing and evidence

| Command | What it uses | Evidence about |
|---|---|---|
| `npm test` (29 tests) | Scripted provider and MCP fixtures in `test/fixtures` | Gateway behaviour only |
| `npm run test:e2e` (6 tests) | Real Ollama (`OLLAMA_URL`), real `claude` and `codex` binaries if installed | Real model tool cycle; real agent compatibility (their model side is the fixture) |
| `npm run typecheck` | `tsc` | Server, CLI and tests (not the UI) |
| `npm run build` | esbuild, Vite, `verify-build.mjs` | Fails if test files or fixture markers reach `dist/` |

## Recorded results, 2026-12-31, Linux, Node 22.24.0
- `npm test`: 29/29. `npm run test:e2e`: 6/6 with `qwen2.5:1.5b`, Claude Code 2.1.358, Codex 0.180.0.
- UI walked through in a browser with a real Ollama provider and two real requests; no console errors, no sideways scroll at desktop or mobile widths.
- Electron window loads and signs in (Linux, xvfb).
- Windows installer builds; packaged `--version`, `init`, `doctor` run under Wine. The silent installer itself timed out under Wine and is **not** verified.

## Not verified
Any cloud provider; anything on real Windows (DPAPI, installer, paths); Claude Desktop, Grok Build, Antigravity, Jael; a real agent with a real model; load, long-session and soak behaviour; TLS.
