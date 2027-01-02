import { WorkersTest } from '../WorkersTest.tsx';
import { t, metric } from '../../i18n/index.ts';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, PlugZap, TriangleAlert } from 'lucide-react';
import { Badge, Button, Field, Input, Select, StatusDot, cn, useToast } from '../ui.tsx';
import { ApiRequestError, get, post } from '../../lib/api.ts';
import { formatMs, relativeTime } from '../../lib/format.ts';
import type { Preset, Provider } from '../../lib/types.ts';
import type { StepProps } from './shared.tsx';

interface TestResult {
  ok: boolean;
  latencyMs: number;
  error?: string;
}

const EMPTY_FORM = { name: '', kind: 'openai' as Preset['kind'], baseUrl: '', apiKey: '' };

/**
 * Step 3 — connect a provider.
 *
 * The form calls the same endpoint the Providers screen calls, and the
 * connection test is the adapter's own probe against the real endpoint, so a
 * green result means that endpoint answered this machine just now.
 */
export function StepProvider({ data, refresh }: StepProps) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [adding, setAdding] = useState(data.providers.length === 0);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, TestResult>>({});
  const toast = useToast();

  useEffect(() => {
    get<{ presets: Preset[] }>('/api/presets')
      .then((result) => setPresets(result.presets))
      .catch(() => setPresets([]));
  }, []);

  const test = useCallback(async (provider: Provider) => {
    setTesting(provider.id);
    try {
      const result = await post<TestResult>(`/api/providers/${provider.id}/test`);
      setResults((current) => ({ ...current, [provider.id]: result }));
      await refresh();
    } catch (error) {
      setResults((current) => ({
        ...current,
        [provider.id]: { ok: false, latencyMs: 0, error: error instanceof Error ? error.message : 'The test could not run.' },
      }));
    } finally {
      setTesting(null);
    }
  }, [refresh]);

  const workers = form.kind === 'openai' && /^https:\/\/api\.cloudflare\.com\//i.test(form.baseUrl.trim());
  const create = async () => {
    setSaving(true);
    try {
      const result = await post<{ provider: Provider; syncStatus?: number; skipped?: number }>('/api/providers', {
        name: form.name.trim(),
        syncModels: workers,
        kind: form.kind,
        baseUrl: form.baseUrl.trim(),
        apiKey: form.apiKey.trim() || undefined,
      });
      setForm(EMPTY_FORM);
      setAdding(false);
      await refresh();
      // The provider is stored; ask it directly whether it answers.
      if (!result.provider.workersAI) await test(result.provider);
      else if (result.syncStatus === 0) toast.push({subject:'Saved',message:'No models discovered'}, 'info');
      else if (result.syncStatus) toast.push({subject:'Saved',message:'Discovery failed',cause:new ApiRequestError('',result.syncStatus)}, 'error');
      else if (result.skipped) toast.push({message:'Skipped',count:result.skipped}, 'info');
    } catch (error) {
      toast.push({subject:'Providers', message:'Creation failed', cause:error}, 'error');
    } finally {
      setSaving(false);
    }
  };

  const providers = data.providers;

  return (
    <div>
      {providers.length > 0 ? (
        <div className="space-y-2">
          {providers.map((provider) => {
            const result = results[provider.id];
            const lastOk = provider.lastTestOk;
            return (
              <div key={provider.id} className="rounded-xl border border-line bg-sunken/50 px-3.5 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-1.5">
                      <StatusDot tone={!provider.enabled ? 'neutral' : lastOk === true ? 'success' : lastOk === false ? 'danger' : 'warning'} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] text-slate-200">{provider.name}</span>
                        <Badge tone="neutral">{provider.kind}</Badge>
                        {lastOk === true ? <Badge tone="success">{t('Last test passed')}</Badge> : lastOk === false ? <Badge tone="danger">{t('Last test failed')}</Badge> : <Badge tone="warning">{t('Not tested')}</Badge>}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-slate-600">{provider.baseUrl}</div>
                      <div className="mt-1 text-[11.5px] text-slate-500">
                        {metric('Models',provider.modelCount)}
                        {provider.lastTestAt ? ` · ${relativeTime(provider.lastTestAt)}` : ''}
                      </div>
                    </div>
                  </div>
                  {!provider.workersAI && <Button size="sm" variant="secondary" onClick={() => void test(provider)} loading={testing === provider.id}>
                    <PlugZap className="h-3.5 w-3.5" />
                    {t('Test connection')}
                  </Button>}
                </div>
                {provider.workersAI && <WorkersTest provider={provider} refresh={refresh} />}
                {result ? (
                  <div
                    className={cn(
                      'mt-2.5 flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11.5px] leading-relaxed',
                      result.ok ? 'border-mint-500/30 bg-mint-500/[0.07] text-mint-400' : 'border-rose-500/30 bg-rose-500/[0.07] text-rose-400',
                    )}
                  >
                    {result.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                    <span className="min-w-0 break-words">
                      {result.ok ? t('Last test passed') + ' · ' + formatMs(result.latencyMs) : t('Check the key and base URL.')}
                    </span>
                  </div>
                ) : null}
                {!provider.workersAI && provider.lastTestOk === false && provider.lastTestError && !result ? (
                  <div className="mt-2.5 rounded-lg border border-rose-500/30 bg-rose-500/[0.07] px-2.5 py-2 text-[11.5px] leading-relaxed text-rose-400">
                    {t('Check the key and base URL.')}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}


      {adding ? (
        <div className="mt-4 rounded-xl border border-line bg-sunken/40 px-4 py-4">
          <div className="text-[12px] font-medium text-slate-300">{t('Add a provider')}</div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">
            {t('Add a provider key or local server, then test the connection.')} · Ollama{' '}
            <span className="font-mono text-slate-400">http://127.0.0.1:11434/v1</span> · LM Studio{' '}
            <span className="font-mono text-slate-400">http://127.0.0.1:1234/v1</span>.
          </p>

          {presets.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <button
                  key={`${preset.name}-${preset.baseUrl}`}
                  onClick={() => setForm({ ...form, name: preset.name, kind: preset.kind, apiKey: '', baseUrl: preset.baseUrl })}
                  className={cn(
                    'rounded-lg border px-2.5 py-1 text-[11.5px] transition-colors',
                    form.baseUrl === preset.baseUrl && form.name === preset.name
                      ? 'border-ember-500/60 bg-ember-500/10 text-ember-400'
                      : 'border-line bg-panel-2 text-slate-400 hover:border-slate-600 hover:text-slate-200',
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          ) : null}

          <div className="mt-3.5 grid gap-3 sm:grid-cols-2">
            <Field label={t('Name')} hint="A–Z a–z 0–9 - _">
              <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="openai" autoComplete="off" />
            </Field>
            <Field label="API">
              <Select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as Preset['kind'] })}>
                <option value="openai">OpenAI API</option>
                <option value="anthropic">Anthropic</option>
                <option value="google">Google Gemini</option>
              </Select>
            </Field>
          </div>
          <div className="mt-3">
            <Field label={t('Base URL')} hint={t('Test connection')}>
              <Input
                value={form.baseUrl}
                onChange={(event) => setForm({ ...form, apiKey: '', baseUrl: event.target.value })}
                placeholder="https://api.openai.com/v1"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
          </div>
          <div className="mt-3">
            <Field label={t('API key')} hint={t('Provider keys are encrypted on this device.')}>
              <Input
                type="password"
                value={form.apiKey}
                onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
                placeholder={t('optional')}
                autoComplete="off"
              />
            </Field>
          </div>

          <div className="mt-3.5 flex items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => void create()} loading={saving} disabled={!form.name.trim() || !form.baseUrl.trim()}>
              <PlugZap className="h-3.5 w-3.5" />
              {workers ? t('Save') + ' · ' + t('Sync') : t('Add and test')}
            </Button>
            {providers.length > 0 ? (
              <Button variant="ghost" size="sm" onClick={() => {setForm(EMPTY_FORM); setAdding(false);}} disabled={saving}>
                {t('Cancel')}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
            <PlugZap className="h-3.5 w-3.5" />
            {t('Add a provider')}
          </Button>
        </div>
      )}

      <p className="mt-4 text-[11.5px] leading-relaxed text-slate-600">
        {t('Test connection')} → {t('Overview')} · {t('Provider health')}
      </p>
    </div>
  );
}
