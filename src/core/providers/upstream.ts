import type { ProviderConfig } from '../config/schema.ts';
import type { Vault } from '../security/vault.ts';

export function providerHeaders(p: ProviderConfig, vault: Vault): Record<string, string> {
  const key = vault.resolve(p.keyRef);
  if (p.keyRef && !key) throw Object.assign(new Error(`no credential stored for "${p.keyRef}"`), { status: 401 });
  return {
    'content-type': 'application/json',
    ...(p.type === 'anthropic'
      ? { 'anthropic-version': '2023-06-01', ...(key ? { 'x-api-key': key } : {}) }
      : key ? { authorization: `Bearer ${key}` } : {}),
    ...p.headers,
  };
}

export const providerUrl = (p: ProviderConfig, path: string) => `${p.baseUrl.replace(/\/+$/, '')}${path}`;

export type Discovered = {
  id: string;
  meta: { contextWindow?: number; maxOutput?: number; capabilities?: Record<string, boolean>; pricing?: Record<string, number>; source: string };
};

async function getJson(url: string, init: RequestInit): Promise<any> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000), redirect: 'error' });
  if (!res.ok) throw Object.assign(new Error(`${res.status} from ${url}: ${(await res.text()).slice(0, 300)}`), { status: 502 });
  return res.json();
}

const perMTok = (v: unknown) => (v === undefined || v === null || Number(v) < 0 ? undefined : Math.round(Number(v) * 1e12) / 1e6);

/** Lists models and only the capabilities the provider actually reports; everything else stays unknown. */
export async function discoverModels(p: ProviderConfig, vault: Vault): Promise<Discovered[]> {
  const headers = providerHeaders(p, vault);
  const list = await getJson(providerUrl(p, p.type === 'anthropic' ? '/models?limit=1000' : '/models'), { headers });
  const entries: any[] = list.data ?? list.models ?? [];
  return Promise.all(
    entries.map(async (m): Promise<Discovered> => {
      const meta: Discovered['meta'] = { source: 'provider listing' };
      meta.contextWindow = m.context_length ?? m.context_window ?? m.max_context_length ?? m.max_input_tokens;
      meta.maxOutput = m.top_provider?.max_completion_tokens ?? m.max_completion_tokens ?? m.max_tokens ?? undefined;
      if (m.supported_parameters) {
        meta.capabilities = {
          tools: m.supported_parameters.includes('tools'),
          json: m.supported_parameters.includes('structured_outputs'),
          reasoning: m.supported_parameters.includes('reasoning'),
          vision: !!m.architecture?.input_modalities?.includes('image'),
        };
      }
      const price = { input: perMTok(m.pricing?.prompt), output: perMTok(m.pricing?.completion), read: perMTok(m.pricing?.input_cache_read) };
      if (price.input !== undefined && price.output !== undefined) {
        meta.pricing = { inputPerMTok: price.input, outputPerMTok: price.output, ...(price.read !== undefined ? { cacheReadPerMTok: price.read } : {}) };
      }
      if (p.preset === 'ollama') {
        const show = await getJson(providerUrl(p, '').replace(/\/v1$/, '') + '/api/show', {
          method: 'POST', headers, body: JSON.stringify({ model: m.id }),
        }).catch(() => undefined);
        if (show?.capabilities) {
          const has = (c: string) => show.capabilities.includes(c);
          meta.capabilities = { tools: has('tools'), vision: has('vision'), reasoning: has('thinking') };
          meta.source = 'ollama /api/show';
        }
        // The window Ollama actually serves depends on its num_ctx setting, so the model maximum is not used.
      }
      return { id: String(m.id ?? m.name), meta };
    }),
  );
}
