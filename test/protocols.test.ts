// Protocol compatibility, streaming and tool-call round trips against the scripted fixture.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mockProvider } from './fixtures/mock-provider.ts';
import { sseData, testGateway } from './helpers.ts';

let chat: Awaited<ReturnType<typeof mockProvider>>;
let claude: typeof chat;
let t: Awaited<ReturnType<typeof testGateway>>;
let script: Parameters<typeof mockProvider>[0] = () => ({ text: 'hello world' });

before(async () => {
  chat = await mockProvider((s) => script(s));
  claude = await mockProvider((s) => script(s));
  t = await testGateway((c) => {
    c.providers.oai = { type: 'openai', baseUrl: chat.url, local: true };
    c.providers.ant = { type: 'anthropic', baseUrl: claude.url };
  });
});
after(async () => {
  await t.close();
  chat.close();
  claude.close();
});

const weather = { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] };

test('chat is forwarded natively and reports the serving provider and model', async () => {
  script = () => ({ text: 'hello world' });
  const res = await t.post('/v1/chat/completions', { model: 'oai/m1', messages: [{ role: 'user', content: 'hi' }], vendor_extension: 1 });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-neverdark-provider'), 'oai');
  assert.equal(res.headers.get('x-neverdark-model'), 'm1');
  assert.equal((await res.json()).choices[0].message.content, 'hello world');
  assert.equal(chat.seen.at(-1)!.body.vendor_extension, 1);
  assert.equal(chat.seen.at(-1)!.body.model, 'm1');
  const log = await t.lastRequest();
  assert.deepEqual([log.requested_model, log.provider, log.model, log.input_tokens, log.output_tokens], ['oai/m1', 'oai', 'm1', 11, 7]);
});

test('native chat streaming hides the usage chunk the client did not ask for', async () => {
  const res = await t.post('/v1/chat/completions', { model: 'oai/m1', stream: true, messages: [{ role: 'user', content: 'hi' }] });
  const text = await res.text();
  const events = sseData(text);
  assert.equal(events.map((e) => e.choices[0]?.delta?.content ?? '').join(''), 'hello world');
  assert.ok(events.every((e) => !e.usage));
  assert.ok(text.endsWith('data: [DONE]\n\n'));
  assert.equal((await t.lastRequest()).input_tokens, 11);
});

test('Anthropic client -> OpenAI provider: full tool cycle keeps call ids', async () => {
  script = (s) => (s.body.messages.some((m: any) => m.role === 'tool') ? { text: 'It is sunny.' } : { tool: { name: 'get_weather', args: { city: 'Oslo' }, id: 'call_abc' } });
  const base = { model: 'oai/m1', max_tokens: 100, stream: true, tools: [{ name: 'get_weather', input_schema: weather }] };
  const user = { role: 'user', content: 'Weather in Oslo?' };
  const first = sseData(await (await t.post('/v1/messages', { ...base, messages: [user] })).text());
  const start = first.find((e) => e.type === 'content_block_start').content_block;
  assert.deepEqual([start.type, start.id, start.name], ['tool_use', 'call_abc', 'get_weather']);
  const args = first.filter((e) => e.delta?.type === 'input_json_delta').map((e) => e.delta.partial_json).join('');
  assert.deepEqual(JSON.parse(args), { city: 'Oslo' });
  assert.equal(first.find((e) => e.type === 'message_delta').delta.stop_reason, 'tool_use');
  assert.equal(first.at(-1).type, 'message_stop');

  const second = await t.post('/v1/messages', {
    ...base,
    messages: [user, { role: 'assistant', content: [{ type: 'tool_use', id: 'call_abc', name: 'get_weather', input: { city: 'Oslo' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_abc', content: 'sunny' }] }],
  });
  const answer = sseData(await second.text()).map((e) => e.delta?.text ?? '').join('');
  assert.equal(answer, 'It is sunny.');
  const sent = chat.seen.at(-1)!.body.messages;
  assert.equal(sent.find((m: any) => m.role === 'tool').tool_call_id, 'call_abc');
  assert.equal(sent.find((m: any) => m.tool_calls).tool_calls[0].id, 'call_abc');
});

test('OpenAI client -> Anthropic provider: tool call and images', async () => {
  script = () => ({ tool: { name: 'get_weather', args: { city: 'Rome' }, id: 'toolu_1' } });
  const res = await t.post('/v1/chat/completions', {
    model: 'ant/c1',
    messages: [{ role: 'system', content: 'Be brief' }, { role: 'user', content: [{ type: 'text', text: 'here' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }] }],
    tools: [{ type: 'function', function: { name: 'get_weather', parameters: weather } }],
  });
  const body = await res.json();
  assert.equal(body.choices[0].finish_reason, 'tool_calls');
  assert.equal(body.choices[0].message.tool_calls[0].id, 'toolu_1');
  const sent = claude.seen.at(-1)!.body;
  assert.equal(sent.system, 'Be brief');
  assert.equal(sent.messages[0].content[1].source.data, 'AAAA');
  assert.match(res.headers.get('x-neverdark-adaptations')!, /translated chat to anthropic/);
});

test('Responses client -> chat provider: function and custom tools', async () => {
  script = (s) => ({ tool: { name: s.body.tools[1].function.name, args: { input: '*** patch' }, id: 'call_custom' } });
  const res = await t.post('/v1/responses', {
    model: 'oai/m1', stream: true, instructions: 'code', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'edit' }] }],
    tools: [{ type: 'function', name: 'shell', parameters: weather }, { type: 'custom', name: 'apply_patch', description: 'patch' }, { type: 'web_search' }],
  });
  const events = sseData(await res.text());
  const done = events.find((e) => e.type === 'response.output_item.done').item;
  assert.deepEqual([done.type, done.call_id, done.name, done.input], ['custom_tool_call', 'call_custom', 'apply_patch', '*** patch']);
  assert.equal(events.at(-1).type, 'response.completed');
  assert.deepEqual(events.map((e) => e.sequence_number), events.map((_, i) => i));
  assert.match(res.headers.get('x-neverdark-adaptations')!, /web_search/);
});

test('features that cannot be translated are rejected, not dropped', async () => {
  const before = chat.seen.length;
  const res = await t.post('/v1/messages', { model: 'oai/m1', max_tokens: 10, messages: [{ role: 'user', content: [{ type: 'document', source: {} }] }] });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).type, 'error');
  const resumed = await t.post('/v1/responses', { model: 'oai/m1', input: 'x', previous_response_id: 'resp_1' });
  assert.equal(resumed.status, 400);
  assert.equal(chat.seen.length, before);
});

test('token counting is marked as an estimate when the provider cannot count', async () => {
  const res = await t.post('/v1/messages/count_tokens', { model: 'oai/m1', messages: [{ role: 'user', content: 'count me' }] });
  assert.equal(res.headers.get('x-neverdark-estimated'), 'true');
  assert.ok((await res.json()).input_tokens > 0);
});
