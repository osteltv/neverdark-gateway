import { useState } from 'react';
import { t } from '../i18n/index.ts';
import { failureKey } from '../i18n/failures.ts';
import { post } from '../lib/api.ts';
import type { Provider } from '../lib/types.ts';
import { Button, Input, Select } from './ui.tsx';

export function WorkersTest({ provider, refresh }: { provider: Provider; refresh: () => Promise<unknown> }) {
  const saved = provider.testModels ?? [];
  const [choice, setChoice] = useState<string>();
  const [manual, setManual] = useState('');
  const selected = choice === '' || (choice && saved.includes(choice)) ? choice : saved[0] ?? '';
  const model = selected || manual;
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<number>();
  async function test() {
    if (!model.trim() || pending || !window.confirm([
      t('Send these arguments? This may change external data or incur charges.'),
      t('Test connection'), provider.baseUrl, JSON.stringify({ model: model.trim(), max_tokens: 1 })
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
    <label className="block text-xs">{t('Model')} · <bdi>{provider.name}</bdi>
      {saved.length > 0 && <Select dir="ltr" value={selected} disabled={pending} onChange={event => {
        setChoice(event.target.value);
        setStatus(undefined);
      }}>
        {saved.map(id => <option key={id} value={id}>{id}</option>)}
        <option value="">+ {t('Model')}</option>
      </Select>}
    </label>
    {!selected && <Input aria-label={t('Model')} placeholder="@cf/…" dir="ltr" value={manual} disabled={pending} onChange={event => {
        setManual(event.target.value);
        setStatus(undefined);
      }} />}
    <Button size="sm" loading={pending} disabled={!model.trim()} onClick={() => void test()}>{t('Test connection')}</Button>
    {status !== undefined && <p role="status" className="text-xs">{status === 200 ? t('Last test passed') :
      t('Last test failed') + ' · ' + (status === 400 || status === 404 ? t('Model') + ' · ' + t('Unavailable') : t(failureKey(status))) +
      (status ? ' · ' + status : '')}</p>}
  </div>;
}
