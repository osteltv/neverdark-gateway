import { decryptSecret } from '../crypto.ts';
import type { Adapter, ChatRequest, ChatResult, FinishReason, ProviderRow, StreamEvent, ToolCall } from '../types.ts';
import { describeUpstreamError, isRetryableStatus, joinUrl, readErrorBody, sseData, textOf, UpstreamError } from './http.ts';

function headers(provider: ProviderRow): Record<string, string> {
  const result: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
  const key = decryptSecret(provider.api_key_enc);
  if (key) result['x-goog-api-key'] = key;
  if (provider.headers_enc) {
    try {
      Object.assign(result, JSON.parse(decryptSecret(provider.headers_enc)) as Record<string, string>);
    } catch {
      /* ignore malformed extra headers */
    }
  }
  return result;
}

interface GooglePart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { name: string; args: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

function toContents(messages: ChatRequest['messages']): { contents: { role: string; parts: GooglePart[] }[]; systemInstruction?: { parts: GooglePart[] } } {
  const systemParts: string[] = [];
  const contents: { role: string; parts: GooglePart[] }[] = [];

  for (const message of messages) {
    if (message.role === 'system') {
      const text = textOf(message.content);
      if (text) systemParts.push(text);
      continue;
    }
    if (message.role === 'tool') {
      contents.push({
        role: 'user',
        parts: [{ functionResponse: { name: message.name ?? 'tool', response: { result: textOf(message.content) } } }],
      });
      continue;
    }
    const parts: GooglePart[] = [];
    if (typeof message.content === 'string') {
      if (message.content) parts.push({ text: message.content });
    } else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part.type === 'text' && part.text) parts.push({ text: part.text });
        if (part.type === 'image_url') {
          const match = /^data:([^;]+);base64,(.*)$/.exec(part.image_url.url);
          if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
        }
      }
    }
    if (message.role === 'assistant') {
      for (const call of message.tool_calls ?? []) {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(call.function.arguments);
        } catch {
          args = {};
        }
        parts.push({ functionCall: { name: call.function.name, args } });
      }
    }
    if (parts.length) contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts });
  }

  return {
    contents,
    systemInstruction: systemParts.length ? { parts: [{ text: systemParts.join('\n\n') }] } : undefined,
  };
}

function requestBody(req: ChatRequest): string {
  const { contents, systemInstruction } = toContents(req.messages);
  const generationConfig: Record<string, unknown> = {};
  if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
  if (req.top_p !== undefined) generationConfig.topP = req.top_p;
  if (req.max_tokens !== undefined) generationConfig.maxOutputTokens = req.max_tokens;
  if (req.stop !== undefined) generationConfig.stopSequences = Array.isArray(req.stop) ? req.stop : [req.stop];

  const payload: Record<string, unknown> = { contents };
  if (systemInstruction) payload.systemInstruction = systemInstruction;
  if (Object.keys(generationConfig).length) payload.generationConfig = generationConfig;
  if (req.tools?.length) {
    payload.tools = [{
      functionDeclarations: req.tools.map((tool) => ({
        name: tool.function.name,
        description: tool.function.description ?? '',
        parameters: tool.function.parameters ?? { type: 'object', properties: {} },
      })),
    }];
  }
  return JSON.stringify(payload);
}

function mapFinish(reason: string | undefined): FinishReason {
  switch (reason) {
    case 'MAX_TOKENS':
      return 'length';
    case 'SAFETY':
    case 'PROHIBITED_CONTENT':
      return 'content_filter';
    default:
      return 'stop';
  }
}

function readCandidate(json: any): { text: string; toolCalls: ToolCall[]; finish: FinishReason; prompt: number; completion: number } {
  const candidate = json?.candidates?.[0];
  let text = '';
  const toolCalls: ToolCall[] = [];
  for (const part of candidate?.content?.parts ?? []) {
    if (typeof part?.text === 'string') text += part.text;
    if (part?.functionCall) {
      toolCalls.push({
        id: `call_${toolCalls.length}`,
        type: 'function',
        function: { name: part.functionCall.name ?? '', arguments: JSON.stringify(part.functionCall.args ?? {}) },
      });
    }
  }
  const prompt = json?.usageMetadata?.promptTokenCount ?? 0;
  const completion = json?.usageMetadata?.candidatesTokenCount ?? 0;
  return {
    text,
    toolCalls,
    finish: toolCalls.length ? 'tool_calls' : mapFinish(candidate?.finishReason),
    prompt,
    completion,
  };
}

function modelPath(model: string): string {
  return model.startsWith('models/') ? model : `models/${model}`;
}

export const googleAdapter: Adapter = {
  async chat(provider, req, signal): Promise<ChatResult> {
    const url = joinUrl(provider.base_url, `v1beta/${modelPath(req.model)}:generateContent`);
    const res = await fetch(url, { method: 'POST', headers: headers(provider), body: requestBody(req), signal });
    if (!res.ok) {
      const text = await readErrorBody(res);
      throw new UpstreamError(describeUpstreamError(res.status, text), res.status, isRetryableStatus(res.status));
    }
    const json = (await res.json()) as any;
    const parsed = readCandidate(json);
    return {
      text: parsed.text,
      toolCalls: parsed.toolCalls,
      finishReason: parsed.finish,
      usage: { prompt_tokens: parsed.prompt, completion_tokens: parsed.completion, total_tokens: parsed.prompt + parsed.completion },
    };
  },

  async *stream(provider, req, signal): AsyncGenerator<StreamEvent> {
    const url = joinUrl(provider.base_url, `v1beta/${modelPath(req.model)}:streamGenerateContent?alt=sse`);
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers(provider), accept: 'text/event-stream' },
      body: requestBody(req),
      signal,
    });
    if (!res.ok || !res.body) {
      const text = await readErrorBody(res);
      throw new UpstreamError(describeUpstreamError(res.status, text), res.status, isRetryableStatus(res.status));
    }
    let finish: FinishReason = 'stop';
    let promptTokens = 0;
    let completionTokens = 0;
    let toolIndex = 0;

    for await (const data of sseData(res.body)) {
      if (!data) continue;
      let chunk: any;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      const candidate = chunk?.candidates?.[0];
      for (const part of candidate?.content?.parts ?? []) {
        if (typeof part?.text === 'string' && part.text) yield { type: 'text', text: part.text };
        if (part?.functionCall) {
          yield { type: 'tool_start', index: toolIndex, id: `call_${toolIndex}`, name: part.functionCall.name ?? '' };
          yield { type: 'tool_args', index: toolIndex, args: JSON.stringify(part.functionCall.args ?? {}) };
          toolIndex += 1;
          finish = 'tool_calls';
        }
      }
      if (candidate?.finishReason) finish = toolIndex ? 'tool_calls' : mapFinish(candidate.finishReason);
      promptTokens = chunk?.usageMetadata?.promptTokenCount ?? promptTokens;
      completionTokens = chunk?.usageMetadata?.candidatesTokenCount ?? completionTokens;
    }
    if (promptTokens || completionTokens) {
      yield { type: 'usage', usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens } };
    }
    yield { type: 'finish', reason: finish };
  },

  async listModels(provider, signal) {
    const res = await fetch(joinUrl(provider.base_url, 'v1beta/models?pageSize=200'), { headers: headers(provider), signal });
    if (!res.ok) {
      const text = await readErrorBody(res);
      throw new UpstreamError(describeUpstreamError(res.status, text), res.status, isRetryableStatus(res.status));
    }
    const json = (await res.json()) as any;
    return (json?.models ?? [])
      .filter((model: any) => (model?.supportedGenerationMethods ?? []).includes('generateContent'))
      .map((model: any) => ({
        id: String(model?.name ?? '').replace(/^models\//, ''),
        displayName: model?.displayName,
        contextWindow: model?.inputTokenLimit,
      }))
      .filter((model: { id: string }) => model.id.length > 0);
  },

  async probe(provider, signal) {
    await this.listModels(provider, signal);
  },
};
