import type { ProviderConfig } from '../config/schema.ts';

export type Preset = Omit<ProviderConfig, 'keyRef' | 'enabled' | 'preset'> & { label: string; needsKey: boolean; note?: string };

const openai = (label: string, baseUrl: string, extra: Partial<Preset> = {}): Preset => ({
  label, type: 'openai', baseUrl, needsKey: true, protocols: ['chat'], ...extra,
});
const local = (label: string, baseUrl: string): Preset => openai(label, baseUrl, { needsKey: false, local: true });

/** Base URLs as documented by each vendor. None of the cloud entries has been exercised with a real key yet. */
export const PRESETS: Record<string, Preset> = {
  anthropic: { label: 'Anthropic', type: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', needsKey: true, protocols: ['anthropic'] },
  openai: openai('OpenAI', 'https://api.openai.com/v1', { protocols: ['chat', 'responses'], quirks: { maxCompletionTokens: true } }),
  xai: openai('xAI', 'https://api.x.ai/v1', { protocols: ['chat', 'responses'] }),
  google: openai('Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', { note: 'Uses Google\'s OpenAI-compatible endpoint.' }),
  deepseek: openai('DeepSeek', 'https://api.deepseek.com/v1', { quirks: { reasoningContent: true } }),
  groq: openai('Groq', 'https://api.groq.com/openai/v1'),
  openrouter: openai('OpenRouter', 'https://openrouter.ai/api/v1'),
  mistral: openai('Mistral', 'https://api.mistral.ai/v1', { quirks: { noStreamUsage: true } }),
  nvidia: openai('NVIDIA', 'https://integrate.api.nvidia.com/v1'),
  cerebras: openai('Cerebras', 'https://api.cerebras.ai/v1'),
  cloudflare: openai('Cloudflare Workers AI', 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1', {
    note: 'Replace {account_id} with your Cloudflare account ID.',
  }),
  ollama: local('Ollama', 'http://127.0.0.1:11434/v1'),
  lmstudio: local('LM Studio', 'http://127.0.0.1:1234/v1'),
  llamacpp: local('llama.cpp', 'http://127.0.0.1:8080/v1'),
  vllm: local('vLLM', 'http://127.0.0.1:8000/v1'),
  custom: openai('Custom OpenAI-compatible', '', { needsKey: false }),
};

export function providerFromPreset(preset: string, overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  const p = PRESETS[preset];
  if (!p) throw Object.assign(new Error(`unknown preset "${preset}"`), { status: 400 });
  const { label: _label, needsKey: _needsKey, note: _note, ...config } = p;
  return { ...structuredClone(config), preset, ...overrides };
}
