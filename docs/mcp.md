# MCP

## As a server
`POST http://127.0.0.1:8787/mcp` (Streamable HTTP, stateless, Bearer token with `mcp` scope) or `gateway mcp-stdio` for stdio-only clients.

Tools: `gateway_status`, `list_models`, `usage_summary`, `ask_model` (also needs `inference` scope), plus `server__tool` for each connected server.

## As a client
In the config or on the Tools screen of the console ([docs/console.md](console.md)):
```json
"mcp": { "servers": {
  "files": { "transport": "stdio", "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:\\work"], "requireApproval": true },
  "remote": { "transport": "http", "url": "https://example.org/mcp", "headers": { "Authorization": "Bearer secret:remote-token" } }
} }
```
`secret:NAME` is read from the vault. `allow`, `deny` and `requireApproval` apply per server. Approval requests appear in the app and are refused after 120 seconds.

Only tools are exposed; MCP resources and prompts are not proxied. OAuth to remote servers is not implemented.
