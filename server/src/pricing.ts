/**
 * Reference list prices in USD per 1M tokens, used to estimate spend.
 *
 * These are published list prices captured as sensible defaults, not a billing
 * source of truth: providers change prices and offer discounts. Every value is
 * editable per model in the UI, and the UI labels all cost figures as estimates.
 */
export interface Price {
  input: number;
  output: number;
}

export const REFERENCE_PRICES: Record<string, Price> = {
  // OpenAI
  'gpt-4o': { input: 2.5, output: 10 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4.1': { input: 2, output: 8 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4.1-nano': { input: 0.1, output: 0.4 },
  'o3': { input: 2, output: 8 },
  'o4-mini': { input: 1.1, output: 4.4 },
  // Anthropic
  'claude-opus-4-1': { input: 15, output: 75 },
  'claude-opus-4': { input: 15, output: 75 },
  'claude-sonnet-4': { input: 3, output: 15 },
  'claude-3-7-sonnet': { input: 3, output: 15 },
  'claude-3-5-haiku': { input: 0.8, output: 4 },
  // Google
  'gemini-2.5-pro': { input: 1.25, output: 10 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5 },
  'gemini-2.0-flash': { input: 0.1, output: 0.4 },
  // Groq / open weights
  'llama-3.3-70b-versatile': { input: 0.59, output: 0.79 },
  'llama-3.1-8b-instant': { input: 0.05, output: 0.08 },
  // DeepSeek
  'deepseek-chat': { input: 0.27, output: 1.1 },
  'deepseek-reasoner': { input: 0.55, output: 2.19 },
  // Mistral
  'mistral-large-latest': { input: 2, output: 6 },
  'mistral-small-latest': { input: 0.2, output: 0.6 },
  // xAI
  'grok-4': { input: 3, output: 15 },
  'grok-3-mini': { input: 0.3, output: 0.5 },
};

/** Match `claude-sonnet-4-20250514` style suffixes against the reference table. */
export function referencePrice(modelId: string): Price | null {
  const direct = REFERENCE_PRICES[modelId];
  if (direct) return direct;
  const keys = Object.keys(REFERENCE_PRICES).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (modelId.startsWith(key)) return REFERENCE_PRICES[key];
  }
  return null;
}

export function estimateCostUsd(price: Price, promptTokens: number, completionTokens: number): number {
  return (promptTokens / 1_000_000) * price.input + (completionTokens / 1_000_000) * price.output;
}
