import { UpstreamError, upstreamFailure } from './http.ts';

// Only the exact account endpoint has Workers AI semantics.
export function workersAI(base: string) {
  return /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-zA-Z0-9_-]+\/ai\/v1\/*$/.test(base.replace(/^https:\/\/api\.cloudflare\.com/i, 'https://api.cloudflare.com'));
}

export class EmptyWorkersCatalog extends Error {}

export function workersModelId(value: unknown): value is string {
  return typeof value === 'string' && /^@[\w.-]+\/[\w./:-]+$/.test(value);
}

export async function workersModels(base: string, headers: Record<string,string>, signal: AbortSignal, onSkipped?: () => void) {
  if (!headers.authorization) throw new UpstreamError('Workers AI credentials required.', 401, false);
  const url = new URL(base.replace(/\/v1\/*$/, '/models/search'));
  url.searchParams.set('task', 'Text Generation');
  url.searchParams.set('per_page', '100');
  let rows = 0;
  const names = new Set<string>();
  const seen = new Set<string>();
  const invalid = () => new UpstreamError('Invalid Workers AI catalogue.', 502, false);
  for (let page = 1; page <= 50; page++) {
    url.searchParams.set('page', String(page));
    const response = await fetch(url.toString(), { headers, redirect: 'error', signal }).catch(() => {
      if (signal.aborted) throw new UpstreamError('Workers AI discovery timed out.', 408, false);
      throw invalid();
    });
    if (!response.ok) throw await upstreamFailure(response);
    const data = await response.json().catch(() => null) as any;
    if (data?.success !== true || !Array.isArray(data.result)) throw invalid();
    const info = data.result_info;
    if (info?.page != null && info.page !== page && info.page !== String(page)) throw invalid();
    const before = seen.size;
    rows += data.result.length;
    for (const item of data.result) {
      // id is a catalogue UUID. Inference takes the full model name.
      const name = item?.name;
      if (typeof name !== 'string' || name.includes(headers.authorization.slice(7))) throw invalid();
      if (seen.has(name)) continue;
      seen.add(name);
      if (!workersModelId(name) || (item.task?.name && item.task.name !== 'Text Generation')) {
        onSkipped?.();
        continue;
      }
      names.add(name);
    }
    const more = Number.isSafeInteger(info?.total_pages) ? page < info.total_pages :
      Number.isSafeInteger(info?.total_count) ? rows < info.total_count :
      data.result.length >= (info?.per_page || 100);
    if (!more) {
      if (!names.size) throw new EmptyWorkersCatalog('No compatible Workers AI models.');
      return Array.from(names, id => ({ id }));
    }
    if (seen.size === before) throw invalid();
  }
  throw invalid();
}
