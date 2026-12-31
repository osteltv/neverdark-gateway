# Requirements and feature inventory

Status: **T** automated test with scripted fixtures · **R** checked with a real external program or model · **I** implemented, untested · **—** not built.

| Area | Feature | Status |
|---|---|---|
| API | OpenAI Chat Completions, incl. streaming | R (Ollama) |
| API | OpenAI Responses (native forward or translated) | R (Ollama, Codex CLI) |
| API | Anthropic Messages (native forward or translated) | R (Ollama, Claude Code) |
| API | `/v1/models`, `/v1/messages/count_tokens` (estimate is flagged) | T |
| Providers | Ollama | R |
| Providers | Anthropic, OpenAI, xAI, Google, DeepSeek, Groq, OpenRouter, Mistral, NVIDIA, Cerebras, Cloudflare, LM Studio, llama.cpp, vLLM, custom | I — presets only, never called |
| Models | Discovery and reported capabilities | R (Ollama), T |
| Routing | Exact manual selection, aliases, routes, fallback, retry, circuit breaker | T |
| Routing | Cheapest / fastest / round-robin, price limits, local-only | cheapest and local-only T; others I |
| MCP | Server (Streamable HTTP, stdio bridge), `tools/list`, `tools/call` | T (official SDK client) |
| MCP | Client to stdio servers; approval, allow/deny | T |
| MCP | Client to Streamable HTTP and SSE servers | I |
| Security | Scoped tokens, rate limits, encrypted vault, redaction, host/origin checks, audit | T |
| Security | Windows DPAPI key protection, mutual TLS | I |
| Usage | Requests, tokens, latency, retries, tool calls, cost estimate, budgets, CSV/JSONL export | T |
| Usage | OpenTelemetry export | — (evaluate: map the request log to OTel GenAI spans) |
| Desktop | UI served by the gateway | R (browser preview), Electron window on Linux |
| Desktop | Windows installer | Built; packaged CLI run under Wine. Install/upgrade/uninstall not tested |
| Desktop | Start with Windows, tray icon, auto-update | — |
| Agents | See [agents.md](agents.md) | |

## Not in v1
IDE, prompt store, hosted multi-tenant service, silent model substitution. Managed credentials, provider OAuth, multi-user workspaces and horizontal scaling were evaluated and left out: the product is a single-user local app.
