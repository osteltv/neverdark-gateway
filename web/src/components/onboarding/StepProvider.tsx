import { t } from '../../i18n/index.ts';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, PlugZap, TriangleAlert } from 'lucide-react';
import { Badge, Button, Field, Input, Select, StatusDot, cn, useToast } from '../ui.tsx';
import { get, post } from '../../lib/api.ts';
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
  const [created, setCreated] = useState<{ modelsSynced: number; syncError: string | null } | null>(null);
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

  const create = async () => {
    setSaving(true);
    setCreated(null);
    try {
      const result = await post<{ provider: Provider; modelsSynced: number; syncError: string | null }>('/api/providers', {
        name: form.name.trim(),
        kind: form.kind,
        baseUrl: form.baseUrl.trim(),
        apiKey: form.apiKey.trim() || undefined,
      });
      setCreated({ modelsSynced: result.modelsSynced, syncError: result.syncError });
      setForm(EMPTY_FORM);
      setAdding(false);
      await refresh();
      // The provider is stored; ask it directly whether it answers.
      await test(result.provider);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not add the provider', 'error');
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
                        {lastOk === true ? <Badge tone="success">verified</Badge> : lastOk === false ? <Badge tone="danger">test failed</Badge> : <Badge tone="warning">not tested</Badge>}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-slate-600">{provider.baseUrl}</div>
                      <div className="mt-1 text-[11.5px] text-slate-500">
                        {provider.modelCount} model{provider.modelCount === 1 ? '' : 's'} stored
                        {provider.lastTestAt ? ` · last tested ${relativeTime(provider.lastTestAt)}` : ''}
                      </div>
                    </div>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => void test(provider)} loading={testing === provider.id}>
                    <PlugZap className="h-3.5 w-3.5" />
                    Test connection
                  </Button>
                </div>
                {result ? (
                  <div
                    className={cn(
                      'mt-2.5 flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11.5px] leading-relaxed',
                      result.ok ? 'border-mint-500/30 bg-mint-500/[0.07] text-mint-400' : 'border-rose-500/30 bg-rose-500/[0.07] text-rose-400',
                    )}
                  >
                    {result.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                    <span className="min-w-0 break-words">
                      {result.ok ? `The endpoint answered in ${formatMs(result.latencyMs)}.` : result.error ?? 'The endpoint did not answer.'}
                    </span>
                  </div>
                ) : null}
                {provider.lastTestOk === false && provider.lastTestError && !result ? (
                  <div className="mt-2.5 rounded-lg border border-rose-500/30 bg-rose-500/[0.07] px-2.5 py-2 text-[11.5px] leading-relaxed text-rose-400">
                    {provider.lastTestError}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {created ? (
        <div className="mt-3 rounded-xl border border-line bg-panel-2/60 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-slate-400">
          Provider stored.{' '}
          {created.syncError
            ? `Model discovery failed: ${created.syncError}. You can retry it on the next screen.`
            : `${created.modelsSynced} model${created.modelsSynced === 1 ? '' : 's'} discovered.`}
        </div>
      ) : null}

      {adding ? (
        <div className="mt-4 rounded-xl border border-line bg-sunken/40 px-4 py-4">
          <div className="text-[12px] font-medium text-slate-300">{t('Add a provider')}</div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">
            Pick a provider below, or enter any OpenAI-compatible endpoint — including a local server such as Ollama at{' '}
            <span className="font-mono text-slate-400">http://127.0.0.1:11434/v1</span> or LM Studio at{' '}
            <span className="font-mono text-slate-400">http://127.0.0.1:1234/v1</span>.
          </p>

          {presets.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <button
                  key={`${preset.name}-${preset.baseUrl}`}
                  onClick={() => setForm({ ...form, name: preset.name, kind: preset.kind, baseUrl: preset.baseUrl })}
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
            <Field label={t('Name')} hint="Letters, digits, hyphen or underscore. Used on the dashboard.">
              <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="openai" autoComplete="off" />
            </Field>
            <Field label="API shape">
              <Select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as Preset['kind'] })}>
                <option value="openai">OpenAI-compatible</option>
                <option value="anthropic">Anthropic</option>
                <option value="google">Google Gemini</option>
              </Select>
            </Field>
          </div>
          <div className="mt-3">
            <Field label={t('Base URL')} hint="The endpoint the gateway calls. Nothing is sent anywhere until you test it.">
              <Input
                value={form.baseUrl}
                onChange={(event) => setForm({ ...form, baseUrl: event.target.value })}
                placeholder="https://api.openai.com/v1"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
          </div>
          <div className="mt-3">
            <Field label={t('API key')} hint="Optional for a local endpoint. It is encrypted at rest and only ever shown as a masked hint.">
              <Input
                type="password"
                value={form.apiKey}
                onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
                placeholder="sk-… (optional)"
                autoComplete="off"
              />
            </Field>
          </div>

          <div className="mt-3.5 flex items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => void create()} loading={saving} disabled={!form.name.trim() || !form.baseUrl.trim()}>
              <PlugZap className="h-3.5 w-3.5" />
              Add and test
            </Button>
            {providers.length > 0 ? (
              <Button variant="ghost" size="sm" onClick={() => setAdding(false)} disabled={saving}>
                {t('Cancel')}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
            <PlugZap className="h-3.5 w-3.5" />
            Add another provider
          </Button>
        </div>
      )}

      <p className="mt-4 text-[11.5px] leading-relaxed text-slate-600">
        A provider is only useful once its endpoint answers: the test above is the gateway's own probe, and its result is stored with the provider so the
        dashboard can show it after a restart.
      </p>
    </div>
  );
}
