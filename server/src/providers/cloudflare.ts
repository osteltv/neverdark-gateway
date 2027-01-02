import { UpstreamError, upstreamFailure } from './http.ts';

// Only the exact account endpoint has Workers AI semantics.
export function workersAI(base: string) {
  return /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-zA-Z0-9_-]+\/ai\/v1\/*$/.test(base.replace(/^https:\/\/api\.cloudflare\.com/i, 'https://api.cloudflare.com'));
}

export async function workersModels(base: string, headers: Record<string,string>, signal: AbortSignal) {
  if (!headers.authorization) throw new UpstreamError('Workers AI credentials required.', 401, false);
  const url = new URL(base.replace(/\/v1\/*$/, '/models/search'));
  url.searchParams.set('task', 'Text Generation');
  url.searchParams.set('per_page', '100');
  const names = new Set<string>();
  const invalid = () => new UpstreamError('Invalid Workers AI catalogue.', 502, false);
  for (let page = 1; page <= 50; page++) {
    url.searchParams.set('page', String(page));
    const response = await fetch(url.toString(), { headers, redirect: 'error', signal }).catch(() => { throw invalid(); });
    if (!response.ok) throw await upstreamFailure(response);
    const data = await response.json().catch(() => null) as any;
    if (data?.success !== true || !Array.isArray(data.result)) throw invalid();
    const info = data.result_info;
    if (info?.page != null && info.page !== page) throw invalid();
    const before = names.size;
    for (const item of data.result) {
      // id is a catalogue UUID. Inference takes the full model name.
      const name = item?.name;
      if (typeof name !== 'string' || !/^@[\w.-]+\/[\w./:-]+$/.test(name) ||
          name.includes(headers.authorization?.slice(7) || ' ')) throw invalid();
      names.add(name);
    }
    const more = Number.isSafeInteger(info?.total_pages) ? page < info.total_pages :
      Number.isSafeInteger(info?.total_count) ? names.size < info.total_count :
      data.result.length >= (info?.per_page || 100);
    if (!more) return Array.from(names, id => ({ id }));
    if (names.size === before) throw invalid();
  }
  throw invalid();
}
