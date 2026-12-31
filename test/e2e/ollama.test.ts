// REAL provider check against a running Ollama. Skipped unless OLLAMA_URL is set.
//   OLLAMA_URL=http://127.0.0.1:11434 OLLAMA_MODEL=qwen2.5:1.5b npm run test:e2e
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { providerFromPreset } from '../../src/core/providers/presets.ts';
import { discover } from '../../src/core/server/admin.ts';
import { sseData, testGateway } from '../helpers.ts';

const url = process.env.OLLAMA_URL;
const model = `ollama/${process.env.OLLAMA_MODEL ?? 'qwen2.5:1.5b'}`;
const skip = url ? false : 'set OLLAMA_URL to run';
let t: Awaited<ReturnType<typeof testGateway>>;

before(async () => {
  if (skip) return;
  t = await testGateway((c) => void (c.providers.ollama = providerFromPreset('ollama', { baseUrl: `${url}/v1` })));
});
after(async () => t?.close());

const tool = { name: 'get_weather', description: 'Get the current weather for a city', input_schema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } };

test('discovery reports the capabilities Ollama declares', { skip }, async () => {
  const result = await discover(t.gw, 'ollama');
  assert.ok(result.models > 0);
  const listed = t.gw.modelList().find((m) => m.id === model);
  assert.equal(listed.capabilities.tools, true);
});

test('OpenAI chat streaming from a real model', { skip, timeout: 180_000 }, async () => {
  const res = await t.post('/v1/chat/completions', { model, stream: true, temperature: 0, messages: [{ role: 'user', content: 'Reply with the single word: pong' }] });
  assert.equal(res.status, 200);
  const text = sseData(await res.text()).map((e) => e.choices[0]?.delta?.content ?? '').join('');
  assert.match(text.toLowerCase(), /pong/);
  const log = await t.lastRequest();
  assert.ok(log.input_tokens! > 0 && log.output_tokens! > 0);
  assert.equal(log.cost_source, 'local');
});

for (const protocol of ['anthropic', 'responses'] as const) {
  test(`${protocol} client: real tool call, result returned, conversation continues`, { skip, timeout: 300_000 }, async () => {
    const question = 'What is the weather in Oslo right now? Use the get_weather tool.';
    const result = 'It is 7 degrees and raining in Oslo.';
    if (protocol === 'anthropic') {
      const base = { model, max_tokens: 200, temperature: 0, tools: [tool] };
      const first = await (await t.post('/v1/messages', { ...base, messages: [{ role: 'user', content: question }] })).json();
      const call = first.content.find((b: any) => b.type === 'tool_use');
      assert.ok(call, JSON.stringify(first));
      assert.equal(call.input.city, 'Oslo');
      const second = await (await t.post('/v1/messages', {
        ...base,
        messages: [{ role: 'user', content: question }, { role: 'assistant', content: first.content },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: result }] }],
      })).json();
      assert.match(second.content.map((b: any) => b.text ?? '').join(''), /7|rain/i);
    } else {
      const base = { model, temperature: 0, tools: [{ type: 'function', name: tool.name, description: tool.description, parameters: tool.input_schema }] };
      const input: any[] = [{ role: 'user', content: question }];
      const first = await (await t.post('/v1/responses', { ...base, input })).json();
      const call = first.output.find((i: any) => i.type === 'function_call');
      assert.ok(call, JSON.stringify(first));
      input.push(call, { type: 'function_call_output', call_id: call.call_id, output: result });
      const second = await (await t.post('/v1/responses', { ...base, input })).json();
      assert.match(JSON.stringify(second.output), /7|rain/i);
    }
  });
}
