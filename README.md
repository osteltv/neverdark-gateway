# Neverdark Gateway App

**A universal, local-first AI gateway for providers, models, coding agents and MCP tools.**

## Project overview

Neverdark Gateway App is an independently developed, local-first AI gateway designed to unify multiple AI providers, models, coding agents and tools through one central platform.

Its objective is to provide intelligent model routing, provider management, agent connectivity, authentication, observability, cost control, security and reliable execution.

## Product objectives

- Unified connectivity to major cloud and local AI providers.
- Centralised model discovery and management.
- Intelligent model routing, selection and fallback.
- First-class coding-agent integrations.
- MCP server and client capabilities.
- Secure credential and provider management.
- Usage, cost and reliability monitoring.
- Local-first operation.
- Windows-first desktop application.
- An extensible provider and agent ecosystem.

## Coding-agent integrations

Priority integrations include:

- Jael
- Claude Desktop
- Claude Code
- OpenAI Codex
- Grok Build
- Antigravity

The product is intended to support additional compatible coding agents and MCP hosts.

**Jael is a separate coding agent, not the gateway application.**

## Intended provider ecosystem

The intended provider ecosystem includes Anthropic, OpenAI, xAI, Google, DeepSeek, Groq, OpenRouter, Mistral, local model runtimes and custom OpenAI-compatible endpoints.

This list describes intended compatibility, not integrations already implemented or verified.

## Development status

Early MVP (0.1.0), **not production-ready**. See [HANDOVER.md](HANDOVER.md) for the current state and [docs/testing.md](docs/testing.md) for what has and has not been verified.

```
npm ci && npm run build
node dist/cli.js init
node dist/cli.js provider add ollama
node dist/cli.js provider test ollama
node dist/cli.js start
node dist/cli.js dashboard
```

Documentation: [requirements](docs/requirements.md) · [architecture](docs/architecture.md) · [security](docs/security.md) · [providers](docs/providers.md) · [agents](docs/agents.md) · [MCP](docs/mcp.md) · [install and troubleshooting](docs/install.md) · [testing](docs/testing.md) · [release](docs/release.md) · [assets](docs/assets.md)

No functionality or integration should be considered complete or verified without implementation evidence and appropriate testing.

## Development ownership

The independent AI developer is responsible for product discovery, research, requirements, user experience, design, architecture, technology selection, implementation, testing, security, documentation and delivery.

The product owner retains authority over externally consequential actions, including releases, distribution, production changes, expenditure and changes to the owner's environment.

## Project principle

Build a complete, dependable, secure and production-ready universal AI gateway — not merely an API proxy or demonstration.

**One gateway. Multiple providers. Multiple models. Multiple coding agents. Unified control.**