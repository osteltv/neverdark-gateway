// stdio <-> Streamable HTTP. Messages are passed through unchanged; the token stays
// in the gateway's vault, so agent config files hold no secret.
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { agentSecret, gatewayUrl } from '../core/agents/wire.ts';
import type { Gateway } from '../core/gateway.ts';

export async function mcpStdio(gw: Gateway, agent: string | undefined) {
  const token = process.env.NEVERDARK_TOKEN ?? (agent ? gw.vault.get(agentSecret(agent)) : gw.adminToken());
  if (!token) throw new Error(`no token for "${agent}"; run: gateway wire ${agent}`);
  const local = new StdioServerTransport();
  const remote = new StreamableHTTPClientTransport(new URL(`${process.env.NEVERDARK_URL ?? gatewayUrl(gw)}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  local.onmessage = (message: any) => {
    remote.send(message).catch((e) => {
      console.error(`neverdark: ${e.message}`);
      if (message.id !== undefined) {
        void local.send({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: `Neverdark Gateway is not reachable (is it running?): ${e.message}` } });
      }
    });
  };
  remote.onmessage = (message: any) => {
    // The negotiated version must be echoed in HTTP headers after initialize.
    if (message.result?.protocolVersion) remote.setProtocolVersion(message.result.protocolVersion);
    void local.send(message);
  };
  remote.onerror = (e) => console.error(`neverdark: ${e.message}`);
  local.onclose = () => void remote.close();
  process.stdin.on('end', () => process.exit(0));
  await remote.start();
  await local.start();
}
