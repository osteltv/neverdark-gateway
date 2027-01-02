import { useState } from 'react';
import { t } from '../i18n/index.ts';
import { failureKey } from '../i18n/failures.ts';
import { post } from '../lib/api.ts';
import type { Provider } from '../lib/types.ts';
import { Button, Input } from './ui.tsx';

export function WorkersTest({ provider, refresh }: { provider: Provider; refresh: () => Promise<unknown> }) {
  const [model, setModel] = useState('');
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<number>();
  async function test() {
    if (!model.trim() || pending || !window.confirm([
      t('Send these arguments? This may change external data or incur charges.'),
      provider.baseUrl, JSON.stringify({ model: model.trim(), messages: [{ role: 'user', content: 'Reply OK' }], max_tokens: 1 })
    ].join('\n'))) return;
    setPending(true);
    setStatus(undefined);
    try {
      const result = await post<{ ok: boolean; status?: number }>('/api/providers/' + provider.id + '/test',
        { model: model.trim(), confirmInference: true });
      setStatus(result.ok ? 200 : result.status ?? 502);
      await refresh();
    } catch {
      setStatus(0);
    } finally {
      setPending(false);
    }
  }
  return <div className="min-w-0 space-y-2 p-3">
    <label className="block text-xs">{t('Model')} · Cloudflare Workers AI
      <Input dir="ltr" value={model} disabled={pending} placeholder="@cf/…" onChange={event => {
        setModel(event.target.value);
        setStatus(undefined);
      }} />
    </label>
    <Button size="sm" loading={pending} disabled={!model.trim()} onClick={() => void test()}>{t('Test connection')}</Button>
    {status !== undefined && <p role="status" className="text-xs">{status === 200 ? t('Last test passed') :
      t('Last test failed') + ' · ' + (status === 400 || status === 404 ? t('Model') + ' · ' + t('Unavailable') : t(failureKey(status))) +
      (status ? ' · HTTP ' + status : '')}</p>}
  </div>;
}
