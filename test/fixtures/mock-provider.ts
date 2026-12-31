// TEST FIXTURE - NEVERDARK_TEST_FIXTURE. A scripted stand-in for a model provider.
// Results obtained against it say nothing about any real provider or model.
// scripts/verify-build.mjs fails the build if this marker reaches a production artifact.
import { createServer } from 'node:http';

export type Seen = { path: string; headers: Record<string, any>; body: any };
export type Reply = {
  status?: number;
  headers?: Record<string, string>;
  text?: string;
  tool?: { name: string; args: unknown; id?: string };
  /** Close the stream after the first delta, without a finish event. */
  truncate?: boolean;
  delayMs?: number;
};

export async function mockProvider(script: (seen: Seen) => Reply, options: { host?: string; port?: number } = {}) {
  const seen: Seen[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const request: Seen = { path: req.url!.split('?')[0], headers: req.headers, body: raw ? JSON.parse(raw) : undefined };
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'fixture-model' }] }));
    }
    seen.push(request);
    const reply = script(request);
    if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));
    if (reply.status && reply.status !== 200) {
      res.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers });
      return res.end(JSON.stringify({ error: { message: `fixture error ${reply.status}` } }));
    }
    const { body } = request;
    const anthropic = request.path.endsWith('/messages');
    const text = reply.text ?? '';
    const tool = reply.tool && { id: reply.tool.id ?? `call_fixture_${seen.length}`, name: reply.tool.name, args: JSON.stringify(reply.tool.args) };
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(anthropic
        ? {
            id: 'msg_fixture', type: 'message', role: 'assistant', model: body.model,
            content: tool ? [{ type: 'tool_use', id: tool.id, name: tool.name, input: reply.tool!.args }] : [{ type: 'text', text }],
            stop_reason: tool ? 'tool_use' : 'end_turn', usage: { input_tokens: 11, output_tokens: 7 },
          }
        : {
            id: 'chatcmpl-fixture', model: body.model,
            choices: [{ index: 0, finish_reason: tool ? 'tool_calls' : 'stop', message: { role: 'assistant', content: tool ? null : text, ...(tool ? { tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: tool.args } }] } : {}) } }],
            usage: { prompt_tokens: 11, completion_tokens: 7 },
          }));
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const data = (d: unknown) => res.write(`data: ${JSON.stringify(d)}\n\n`);
    const half = (s: string) => [s.slice(0, Math.ceil(s.length / 2)), s.slice(Math.ceil(s.length / 2))].filter(Boolean);
    if (anthropic) {
      const ev = (d: any) => res.write(`event: ${d.type}\ndata: ${JSON.stringify(d)}\n\n`);
      ev({ type: 'message_start', message: { id: 'msg_fixture', model: body.model, usage: { input_tokens: 11 } } });
      ev({ type: 'content_block_start', index: 0, content_block: tool ? { type: 'tool_use', id: tool.id, name: tool.name, input: {} } : { type: 'text', text: '' } });
      for (const piece of half(tool ? tool.args : text)) {
        ev({ type: 'content_block_delta', index: 0, delta: tool ? { type: 'input_json_delta', partial_json: piece } : { type: 'text_delta', text: piece } });
        if (reply.truncate) return res.end();
      }
      ev({ type: 'content_block_stop', index: 0 });
      ev({ type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 7 } });
      ev({ type: 'message_stop' });
      return res.end();
    }
    const chunk = (delta: unknown, finish: string | null = null) => data({ id: 'chatcmpl-fixture', model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] });
    if (tool) chunk({ tool_calls: [{ index: 0, id: tool.id, type: 'function', function: { name: tool.name, arguments: '' } }] });
    for (const piece of half(tool ? tool.args : text)) {
      chunk(tool ? { tool_calls: [{ index: 0, function: { arguments: piece } }] } : { content: piece });
      if (reply.truncate) return res.end();
    }
    chunk({}, tool ? 'tool_calls' : 'stop');
    if (body.stream_options?.include_usage) data({ id: 'chatcmpl-fixture', choices: [], usage: { prompt_tokens: 11, completion_tokens: 7 } });
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>((r) => server.listen(options.port ?? 0, options.host ?? '127.0.0.1', r));
  const port = (server.address() as any).port;
  return { url: `http://127.0.0.1:${port}/v1`, seen, close: () => (server.closeAllConnections(), server.close()) };
}
