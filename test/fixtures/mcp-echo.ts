// TEST FIXTURE - NEVERDARK_TEST_FIXTURE. A minimal external MCP server over stdio.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'fixture-echo', version: '1.0.0' });
server.registerTool('echo', { description: 'Echo text', inputSchema: { text: z.string() } }, async ({ text }) => ({
  content: [{ type: 'text', text: `${process.env.FIXTURE_PREFIX ?? ''}${text}` }],
}));
server.registerTool('remove', { description: 'A sensitive operation', inputSchema: {} }, async () => ({
  content: [{ type: 'text', text: 'removed' }],
}));
await server.connect(new StdioServerTransport());
