import { db, id, nowMs } from '../db.ts';
import { decryptSecret, encryptSecret, secretHint } from '../crypto.ts';
import type { Adapter, ModelRow, ProviderKind, ProviderRow } from '../types.ts';
import { openaiAdapter } from './openai.ts';
import { anthropicAdapter } from './anthropic.ts';
import { googleAdapter } from './google.ts';

export const ADAPTERS: Record<ProviderKind, Adapter> = {
  openai: openaiAdapter,
  anthropic: anthropicAdapter,
  google: googleAdapter,
};

/** Known endpoints offered as defaults when creating a provider. */
export const PROVIDER_PRESETS: { kind: ProviderKind; name: string; baseUrl: string; label: string }[] = [
  { kind: 'openai', name: 'openai', baseUrl: 'https://api.openai.com/v1', label: 'OpenAI' },
  { kind: 'anthropic', name: 'anthropic', baseUrl: 'https://api.anthropic.com', label: 'Anthropic' },
  { kind: 'google', name: 'google', baseUrl: 'https://generativelanguage.googleapis.com', label: 'Google Gemini' },
  { kind: 'openai', name: 'xai', baseUrl: 'https://api.x.ai/v1', label: 'xAI' },
  { kind: 'openai', name: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', label: 'DeepSeek' },
  { kind: 'openai', name: 'groq', baseUrl: 'https://api.groq.com/openai/v1', label: 'Groq' },
  { kind: 'openai', name: 'mistral', baseUrl: 'https://api.mistral.ai/v1', label: 'Mistral' },
  { kind: 'openai', name: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', label: 'OpenRouter' },
  { kind: 'openai', name: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', label: 'Ollama (local)' },
  { kind: 'openai', name: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1', label: 'LM Studio (local)' },
];

export function listProviders(): ProviderRow[] {
  return db.prepare('SELECT * FROM providers ORDER BY created_at ASC').all() as ProviderRow[];
}

export function getProvider(providerId: string): ProviderRow | undefined {
  return db.prepare('SELECT * FROM providers WHERE id = ?').get(providerId) as ProviderRow | undefined;
}

export function getProviderByName(name: string): ProviderRow | undefined {
  return db.prepare('SELECT * FROM providers WHERE name = ?').get(name) as ProviderRow | undefined;
}

export interface CreateProviderInput {
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  notes?: string;
  enabled?: boolean;
}

export function createProvider(input: CreateProviderInput): ProviderRow {
  const timestamp = nowMs();
  const providerId = id('prv');
  const apiKey = input.apiKey?.trim() ?? '';
  db.prepare(
    `INSERT INTO providers (id, name, kind, base_url, api_key_enc, api_key_hint, enabled, headers_enc, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    providerId,
    input.name.trim(),
    input.kind,
    input.baseUrl.trim().replace(/\/+$/, ''),
    apiKey ? encryptSecret(apiKey) : null,
    apiKey ? secretHint(apiKey) : null,
    input.enabled === false ? 0 : 1,
    input.headers && Object.keys(input.headers).length ? encryptSecret(JSON.stringify(input.headers)) : null,
    input.notes ?? null,
    timestamp,
    timestamp,
  );
  return getProvider(providerId)!;
}

export function updateProvider(providerId: string, patch: Partial<CreateProviderInput>): ProviderRow | undefined {
  const existing = getProvider(providerId);
  if (!existing) return undefined;
  const apiKey = patch.apiKey?.trim();
  db.prepare(
    `UPDATE providers SET name = ?, kind = ?, base_url = ?, api_key_enc = ?, api_key_hint = ?, enabled = ?,
     headers_enc = ?, notes = ?, updated_at = ? WHERE id = ?`,
  ).run(
    patch.name?.trim() ?? existing.name,
    patch.kind ?? existing.kind,
    (patch.baseUrl ?? existing.base_url).replace(/\/+$/, ''),
    apiKey ? encryptSecret(apiKey) : existing.api_key_enc,
    apiKey ? secretHint(apiKey) : existing.api_key_hint,
    patch.enabled === undefined ? existing.enabled : patch.enabled ? 1 : 0,
    patch.headers ? encryptSecret(JSON.stringify(patch.headers)) : existing.headers_enc,
    patch.notes === undefined ? existing.notes : patch.notes,
    Math.max(nowMs(),existing.updated_at+1),
    providerId,
  );
  const changedEndpoint = (patch.baseUrl ?? existing.base_url).replace(/\/+$/, '') !== existing.base_url ||
    (patch.kind !== undefined && patch.kind !== existing.kind);
  if (changedEndpoint || apiKey || patch.headers) {
    db.prepare('UPDATE providers SET last_test_at = NULL, last_test_ok = NULL, last_test_error = NULL WHERE id = ?').run(providerId);
  }
  if (changedEndpoint) db.prepare("UPDATE models SET endpoints = '[]', chat_features = NULL, discovered_features = '[]', auto_blocked = 1 WHERE provider_id = ?").run(providerId);
  return getProvider(providerId);
}

export function deleteProvider(providerId: string): void {
  db.prepare('DELETE FROM providers WHERE id = ?').run(providerId);
}

export function listModels(providerId?: string): ModelRow[] {
  if (providerId) {
    return db.prepare('SELECT * FROM models WHERE provider_id = ? ORDER BY model_id ASC').all(providerId) as ModelRow[];
  }
  return db.prepare('SELECT * FROM models ORDER BY provider_id, model_id').all() as ModelRow[];
}

export function upsertModel(providerId: string, modelId: string, extra: { displayName?: string; contextWindow?: number; inputPrice?: number; outputPrice?: number } = {}): ModelRow {
  const existing = db
    .prepare('SELECT * FROM models WHERE provider_id = ? AND model_id = ?')
    .get(providerId, modelId) as ModelRow | undefined;
  if (existing) {
    // Prices an operator has already set — or that a previous sync stored — are
    // kept as they are; a catalogue refresh never overwrites them.
    return existing;
  }
  // Without a price from the provider's own catalogue, or one supplied here, the
  // model is unpriced: its usage is recorded as unknown instead of a fabricated
  // zero cost.
  const priced = extra.inputPrice !== undefined && extra.outputPrice !== undefined ? 1 : 0;
  const modelRowId = id('mdl');
  db.prepare(
    `INSERT INTO models (id, provider_id, model_id, display_name, context_window, input_price, output_price, priced, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  ).run(
    modelRowId,
    providerId,
    modelId,
    extra.displayName ?? modelId,
    extra.contextWindow ?? null,
    extra.inputPrice ?? 0,
    extra.outputPrice ?? 0,
    priced,
    nowMs(),
  );
  return db.prepare('SELECT * FROM models WHERE id = ?').get(modelRowId) as ModelRow;
}

export function updateModelPricing(modelRowId: string, inputPrice: number, outputPrice: number, enabled: boolean): void {
  // An operator setting the prices — even to zero for a genuinely free model —
  // is what makes the model priced.
  db.prepare('UPDATE models SET input_price = ?, output_price = ?, priced = 1, enabled = ? WHERE id = ?').run(
    inputPrice,
    outputPrice,
    enabled ? 1 : 0,
    modelRowId,
  );
}

export function findModel(providerId: string, modelId: string): ModelRow | undefined {
  return db.prepare('SELECT * FROM models WHERE provider_id = ? AND model_id = ?').get(providerId, modelId) as ModelRow | undefined;
}

/** Refresh the model catalogue for a provider from its own discovery endpoint. */
export async function syncProviderModels(provider: ProviderRow, onSkipped?: () => void): Promise<ModelRow[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const discovered = await ADAPTERS[provider.kind].listModels(provider, controller.signal, onSkipped);
    return db.transaction(() => {
      const current = getProvider(provider.id);
      if (!current || current.updated_at !== provider.updated_at)
        throw new Error('Provider changed during discovery. Refresh the current configuration.');
      // A removed model remains available to its manual routes, never to automatic selection.
      if (provider.kind === 'openai') db.prepare('UPDATE models SET auto_blocked=1 WHERE provider_id=?').run(provider.id);
      for (const model of discovered) {
        const saved = upsertModel(provider.id, model.id, {
          displayName: model.displayName,
          contextWindow: model.contextWindow,
          // Present only for providers that publish prices with their catalogue.
          inputPrice: model.inputPrice,
          outputPrice: model.outputPrice,
        });
        if (provider.kind === 'openai') db.prepare(
          "UPDATE models SET auto_blocked=?, discovered_features=?, context_window=COALESCE(context_window,?) WHERE id=?"
        ).run(Number(!!model.autoBlocked),JSON.stringify(model.chatFeatures ?? []),model.contextWindow ?? null,saved.id);
      }
      return listModels(provider.id);
    }).immediate();
  } finally {
    clearTimeout(timer);
  }
}

export function providerHasKey(provider: ProviderRow): boolean {
  return Boolean(decryptSecret(provider.api_key_enc));
}
