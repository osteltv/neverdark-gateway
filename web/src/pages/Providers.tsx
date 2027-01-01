import { locale } from '../i18n/index.ts';
import { t } from '../i18n/index.ts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CircleSlash,
  KeyRound,
  Plus,
  RefreshCw,
  Server,
  Settings2,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  Spinner,
  StatusDot,
  Switch,
  Textarea,
  useToast,
  cn,
} from '../components/ui.tsx';
import { ApiRequestError, del, get, patch, post } from '../lib/api.ts';
import { relativeTime } from '../lib/format.ts';
import type { Circuit, Model, Preset, Provider } from '../lib/types.ts';

interface FormState {
  name: string;
  kind: 'openai' | 'anthropic' | 'google';
  baseUrl: string;
  apiKey: string;
  notes: string;
  syncModels: boolean;
}

const EMPTY_FORM: FormState = { name: '', kind: 'openai', baseUrl: '', apiKey: '', notes: '', syncModels: false };

export default function Providers() {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [circuits, setCircuits] = useState<Circuit[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Provider | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<Provider | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [providerRes, presetRes] = await Promise.all([
        get<{ providers: Provider[]; circuits: Circuit[] }>('/api/providers'),
        get<{ presets: Preset[] }>('/api/presets'),
      ]);
      setProviders(providerRes.providers);
      setCircuits(providerRes.circuits);
      setPresets(presetRes.presets);
      setError(null);
    } catch (loadError) {
      // Kept as visible state so a failed request is never shown as an empty
      // installation with no providers.
      setError(loadError instanceof Error ? loadError.message : 'Could not load providers');
      toast.push(loadError instanceof Error ? loadError.message : 'Could not load providers', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (provider: Provider) => {
    setEditing(provider);
    setForm({
      name: provider.name,
      kind: provider.kind,
      baseUrl: provider.baseUrl,
      apiKey: '',
      notes: provider.notes ?? '',
      syncModels: false,
    });
    setModalOpen(true);
  };

  const needsReplacement = editing?.hasApiKey && URL.canParse(editing.baseUrl) &&
    URL.canParse(form.baseUrl) && new URL(editing.baseUrl).origin !== new URL(form.baseUrl).origin;

  const closeForm = () => {
    setForm(EMPTY_FORM);
    setModalOpen(false);
  };

  const applyPreset = (preset: Preset) => {
    setForm((current) => ({ ...current, name: preset.name, kind: preset.kind, apiKey: '', baseUrl: preset.baseUrl }));
  };

  const save = async () => {
    setSaving(true);
    try {
      if (editing) {
        await patch(`/api/providers/${editing.id}`, {
          name: form.name,
          kind: form.kind,
          baseUrl: form.baseUrl,
          notes: form.notes,
          apiKey: form.apiKey || undefined,
        });
        toast.push('Provider updated.', 'success');
      } else {
        const result = await post<{ modelsSynced: number; syncError: string | null }>('/api/providers', form);
        if (!form.syncModels) {
          toast.push('Provider saved without contacting the endpoint.', 'success');
        } else if (result.syncError) {
          toast.push(`Provider saved, but model discovery failed: ${result.syncError}`, 'error');
        } else {
          toast.push(`Provider added with ${result.modelsSynced} models.`, 'success');
        }
      }
      closeForm();
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not save provider', 'error');
    } finally {
      setSaving(false);
    }
  };

  const test = async (provider: Provider) => {
    setTesting(provider.id);
    try {
      const result = await post<{ ok: boolean; latencyMs: number; error?: string }>(`/api/providers/${provider.id}/test`);
      if (result.ok) toast.push(`${provider.name} responded in ${result.latencyMs} ms.`, 'success');
      else toast.push(`${provider.name}: ${result.error ?? 'connection failed'}`, 'error');
      // The result is stored server-side, so the card and the setup checklist show it.
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Test failed', 'error');
    } finally {
      setTesting(null);
    }
  };

  const [changing,setChanging] = useState<string | null>(null);
  const toggle = async (provider: Provider, enabled: boolean) => {
    if (changing) return;
    setChanging(provider.id);
    try {
      const result = await patch<{provider:Provider}>('/api/providers/'+provider.id, { enabled });
      setProviders(current=>current.map(item=>item.id===provider.id ? result.provider : item));
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not update provider', 'error');
      await load();
    } finally { setChanging(null); }
  };

  const remove = async (provider: Provider) => {
    if (!window.confirm(`Delete ${provider.name}? Its models are removed too. If a route still uses it, you will be asked before anything is deleted.`)) return;
    try {
      await del(`/api/providers/${provider.id}`);
      toast.push('Provider deleted.', 'success');
      await load();
    } catch (error) {
      // The server refuses to leave a route pointing at a deleted provider. It
      // names the routes, so the consequence is stated before it happens.
      if (error instanceof ApiRequestError && error.status === 409) {
        const proceed = window.confirm(
          `${error.message}\n\nDelete ${provider.name} and remove it from those routes? A route left with no targets is disabled, not deleted.`,
        );
        if (!proceed) {
          toast.push('Nothing was deleted. The routes still use this provider.');
          return;
        }
        try {
          const result = await del<{ routesUpdated: number; routesDisabled: string[] }>(
            `/api/providers/${provider.id}?removeTargets=true`,
          );
          const parts = ['Provider deleted.'];
          if (result.routesUpdated > 0) parts.push(`${result.routesUpdated} route${result.routesUpdated === 1 ? '' : 's'} updated.`);
          if (result.routesDisabled.length > 0) parts.push(`Disabled: ${result.routesDisabled.join(', ')}.`);
          toast.push(parts.join(' '), 'success');
          await load();
        } catch (retryError) {
          toast.push(retryError instanceof Error ? retryError.message : 'Could not delete provider', 'error');
        }
        return;
      }
      toast.push(error instanceof Error ? error.message : 'Could not delete provider', 'error');
    }
  };

  const openCircuitFor = (providerId: string) => circuits.find((circuit) => circuit.target.startsWith(`${providerId}:`));

  return (
    <>
      <PageHeader
        eyebrow="Connections"
        title={t('Providers')}
        description="Upstream AI endpoints the gateway can call. Keys are encrypted at rest and never returned by the API."
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => void load()} loading={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t('Refresh')}
            </Button>
            <Button size="sm" variant="primary" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" />
              Add provider
            </Button>
          </>
        }
      />

      {loading && providers.length === 0 ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : error && providers.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Server className="h-5 w-5" />}
            title="Providers unavailable"
            description={`The provider list did not load, so this is not an empty installation: ${error}`}
            action={
              <Button variant="secondary" onClick={() => void load()}>
                <RefreshCw className="h-3.5 w-3.5" />
                {t('Retry')}
              </Button>
            }
          />
        </Card>
      ) : providers.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Server className="h-5 w-5" />}
            title="No providers yet"
            description="Connect Anthropic, OpenAI, Google, or any OpenAI-compatible endpoint such as Groq, DeepSeek, OpenRouter or a local Ollama runtime."
            action={
              <Button variant="primary" onClick={openCreate}>
                <Plus className="h-4 w-4" />
                Add provider
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {providers.map((provider) => {
            const circuit = openCircuitFor(provider.id);
            return (
              <Card key={provider.id} className="flex flex-col">
                <div className="flex items-start justify-between gap-3 px-5 pt-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-panel-2 text-[12px] font-semibold uppercase text-slate-300">
                      {provider.name.slice(0, 2)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate text-[14px] font-medium text-ink">{provider.name}</h3>
                        <Badge tone={provider.enabled && provider.lastTestOk ? 'success' : 'neutral'}>
                          <StatusDot tone={provider.enabled && provider.lastTestOk ? 'success' : 'neutral'} />
                          {provider.enabled ? t('Enabled') : t('Disabled')}
                        </Badge>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-slate-600">{provider.baseUrl}</div>
                      {provider.lastTestOk === null ? <span className="text-xs text-slate-500">{t('Not tested')}</span> : (
                        <div className={cn('mt-0.5 text-[11px]', provider.lastTestOk ? 'text-mint-400' : 'text-rose-400')}>
                          {provider.lastTestOk ? t('Last test passed') : t('Last test failed')} {relativeTime(provider.lastTestAt)}
                        </div>
                      )}
                    </div>
                  </div>
                  <Switch disabled={Boolean(changing)} checked={provider.enabled} onChange={(value) => void toggle(provider, value)} label={`Enable ${provider.name}`} />
                </div>

                <div className="mt-3 grid grid-cols-3 gap-px border-y border-line/70 bg-line/40 text-center">
                  <div className="bg-panel/80 px-2 py-2.5">
                    <div className="font-mono text-[13px] text-slate-200">{provider.modelCount}</div>
                    <div className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">{t('Models')}</div>
                  </div>
                  <div className="bg-panel/80 px-2 py-2.5">
                    <div className="text-[12px] text-slate-200">{provider.kind}</div>
                    <div className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">dialect</div>
                  </div>
                  <div className="bg-panel/80 px-2 py-2.5">
                    <div className="flex items-center justify-center gap-1 font-mono text-[12px] text-slate-200">
                      {provider.hasApiKey ? <KeyRound className="h-3 w-3 text-slate-500" /> : <CircleSlash className="h-3 w-3 text-amber-400" />}
                      {provider.apiKeyHint ?? 'none'}
                    </div>
                    <div className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">{t('Key')}</div>
                  </div>
                </div>

                {circuit ? (
                  <div className="border-b border-line/70 bg-rose-500/5 px-5 py-2 text-[11.5px] text-rose-400">
                    Circuit {circuit.state} for {circuit.target.split(':')[1]} · {circuit.failures} consecutive failures
                    {circuit.lastError ? ` · ${circuit.lastError}` : ''}
                  </div>
                ) : null}

                <div className="mt-auto flex items-center gap-1.5 px-3 py-2.5">
                  <Button size="sm" variant="ghost" onClick={() => void test(provider)} loading={testing === provider.id}>
                    <Zap className="h-3.5 w-3.5" />
                    Test
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDrawer(provider)}>
                    <Settings2 className="h-3.5 w-3.5" />
                    {t('Models')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => openEdit(provider)}>
                    {t('Edit')}
                  </Button>
                  <Button size="sm" variant="ghost" className="ml-auto text-slate-500 hover:text-rose-400" onClick={() => void remove(provider)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={closeForm}
        title={editing ? `Edit ${editing.name}` : t('Add a provider')}
        description={
          editing
            ? 'Leave the API key blank to keep the stored credential.'
            : 'Pick a preset to prefill the endpoint, then paste your API key. Model discovery runs immediately.'
        }
        width="max-w-xl"
        footer={
          <>
            <Button variant="ghost" onClick={closeForm}>
              {t('Cancel')}
            </Button>
            <Button variant="primary" onClick={() => void save()} loading={saving} disabled={!form.name || !form.baseUrl || Boolean(needsReplacement && !form.apiKey.trim())}>
              {editing ? 'Save changes' : 'Add provider'}
            </Button>
          </>
        }
      >
        {!editing ? (
          <div className="mb-5">
            <div className="mb-2 text-[12.5px] font-medium text-slate-300">Presets</div>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <button
                  key={preset.name}
                  onClick={() => applyPreset(preset)}
                  className={cn(
                    'rounded-lg border px-2.5 py-1.5 text-[12px] transition-colors',
                    form.name === preset.name
                      ? 'border-ember-500/50 bg-ember-500/10 text-ember-300'
                      : 'border-line bg-panel-2 text-slate-400 hover:border-slate-600 hover:text-slate-200',
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('Name')} hint="Used as the prefix in provider/model references.">
              <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="anthropic" />
            </Field>
            <Field label="Dialect">
              <Select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as FormState['kind'] })}>
                <option value="openai">OpenAI-compatible</option>
                <option value="anthropic">Anthropic Messages</option>
                <option value="google">Google Gemini</option>
              </Select>
            </Field>
          </div>

          <Field
            label={t('Base URL')}
            hint={
              form.kind === 'openai'
                ? 'Include the version path, e.g. https://api.openai.com/v1'
                : form.kind === 'anthropic'
                  ? 'Host only, e.g. https://api.anthropic.com'
                  : 'Host only, e.g. https://generativelanguage.googleapis.com'
            }
          >
            <Input value={form.baseUrl} onChange={(event) => setForm({ ...form, apiKey: '', baseUrl: event.target.value })} placeholder="https://api.openai.com/v1" />
          </Field>

          <Field label={t('API key')} hint={needsReplacement ? t('API key')+' → '+new URL(form.baseUrl).origin : t('Provider keys are encrypted on this device.')}>
            <Input
              type="password"
              value={form.apiKey}
              onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
              required={Boolean(needsReplacement)}
              placeholder={!needsReplacement && editing?.apiKeyHint ? `Stored: ${editing.apiKeyHint}` : 'sk-…'}
              autoComplete="off"
            />
          </Field>

          <Field label={t('Notes')} hint="Optional. Shown only in this dashboard.">
            <Textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className="min-h-[64px]" />
          </Field>

          {!editing ? (
            <label className="flex items-center gap-3 rounded-xl border border-line bg-panel-2 px-3.5 py-3">
              <Switch checked={form.syncModels} onChange={(value) => setForm({ ...form, syncModels: value })} />
              <span className="text-[12.5px] text-slate-300">
                Discover models now
                <span className="mt-0.5 block text-[11.5px] text-slate-500">Calls the provider's model list endpoint after saving.</span>
              </span>
            </label>
          ) : null}
        </div>
      </Modal>

      {drawer ? <ModelsDrawer provider={drawer} onClose={() => setDrawer(null)} onChanged={load} /> : null}
    </>
  );
}

function ModelsDrawer({ provider, onClose, onChanged }: { provider: Provider; onClose: () => void; onChanged: () => Promise<void> }) {
  const [models, setModels] = useState<Model[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [newModel, setNewModel] = useState('');
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await get<{ models: Model[] }>(`/api/providers/${provider.id}/models`);
      setModels(data.models);
      setError(null);
    } catch (loadError) {
      // Without this the drawer claimed "No models discovered" for a request
      // that never succeeded.
      setError(loadError instanceof Error ? loadError.message : t('Could not load models'));
    } finally {
      setLoading(false);
    }
  }, [provider.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const sync = async () => {
    setSyncing(true);
    try {
      const result = await post<{ count: number }>(`/api/providers/${provider.id}/sync`);
      toast.push(`Discovered ${result.count} models.`, 'success');
      await load();
      await onChanged();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Model discovery failed', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const addModel = async () => {
    if (!newModel.trim()) return;
    try {
      await post(`/api/providers/${provider.id}/models`, { modelId: newModel.trim() });
      setNewModel('');
      await load();
      await onChanged();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not add model', 'error');
    }
  };

  const update = async (model: Model, patchBody: Partial<Pick<Model, 'inputPrice' | 'outputPrice' | 'enabled' | 'endpoints'>>) => {
    setModels((current) => current.map((item) => (item.id === model.id ? { ...item, ...patchBody } : item)));
    try {
      const saved = await patch<{ model: Model }>('/api/models/' + model.id, patchBody);
      setModels(current => current.map(item => item.id === model.id ? saved.model : item));
      await onChanged();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not update model', 'error');
      await load();
    }
  };

  const remove = async (model: Model) => {
    try {
      await del(`/api/models/${model.id}`);
      await load();
      await onChanged();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not delete model', 'error');
    }
  };

  const totals = useMemo(() => models.filter((model) => model.enabled).length, [models]);

  return (
    <Drawer open onClose={onClose} title={`${provider.name} · models`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="text-[12.5px] text-slate-500">
          {totals} enabled of {models.length}. Prices are per 1M tokens and drive the spend estimate.
        </div>
        <Button size="sm" variant="secondary" onClick={() => void sync()} loading={syncing}>
          <RefreshCw className="h-3.5 w-3.5" />
          {t('Sync')}
        </Button>
      </div>

      <div className="mb-4 flex gap-2">
        <Input value={newModel} onChange={(event) => setNewModel(event.target.value)} placeholder="Add a model id manually" />
        <Button variant="secondary" onClick={() => void addModel()} disabled={!newModel.trim()}>
          <Plus className="h-4 w-4" />
        </Button>
      </div>

      {loading ? (
        <div className="flex h-24 items-center justify-center">
          <Spinner />
        </div>
      ) : error && models.length === 0 ? (
        <EmptyState
          icon={<XCircle className="h-5 w-5" />}
          title="Models unavailable"
          description={`The model list did not load, so this is not a provider without models: ${error}`}
          action={
            <Button size="sm" variant="secondary" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t('Retry')}
            </Button>
          }
        />
      ) : models.length === 0 ? (
        <EmptyState
          icon={<XCircle className="h-5 w-5" />}
          title={t('No models discovered')}
          description="Run a sync, or add a model id manually if the provider does not expose a model list."
        />
      ) : (
        <div className="space-y-2">
          {models.map((model) => (
            <div key={model.id} className="rounded-xl border border-line bg-panel-2/60 px-3.5 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate font-mono text-[12.5px] text-slate-200">{model.modelId}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-600">
                    {model.contextWindow ? <span>{model.contextWindow.toLocaleString(locale)} ctx</span> : null}
                    {model.enabled ? (
                      <span className="inline-flex items-center gap-1 text-mint-400">
                        <CheckCircle2 className="h-3 w-3" /> enabled
                      </span>
                    ) : (
                      <span className="text-slate-500">{t('Disabled')}</span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Switch checked={model.enabled} onChange={(value) => void update(model, { enabled: value })} />
                  <button onClick={() => void remove(model)} className="text-slate-600 transition-colors hover:text-rose-400">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <form key={String(model.priced) + ':' + model.inputPrice + ':' + model.outputPrice}
                className="mt-2 grid grid-cols-3 gap-2" onSubmit={event => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  void update(model, { inputPrice: Number(data.get('input')), outputPrice: Number(data.get('output')) });
                }}>
                <Input name="input" aria-label="Input USD per million" placeholder="Input USD / 1M" type="number" min="0" step="any" required defaultValue={model.priced ? model.inputPrice : ''} />
                <Input name="output" aria-label="Output USD per million" placeholder="Output USD / 1M" type="number" min="0" step="any" required defaultValue={model.priced ? model.outputPrice : ''} />
                <Button type="submit" size="sm">{t('Save prices')}</Button>
              </form>
              {provider.kind === 'openai' && <details className="mt-2 text-xs text-slate-500">
                <summary className="cursor-pointer">Additional API permissions</summary>
                <p>Enable only endpoints supported by this model. Unbudgeted keys can incur charges. No probe is sent.</p>
                {['responses', 'embeddings', 'images/generations', 'audio/speech', 'audio/transcriptions', 'audio/translations', 'images/edits', 'images/variations'].map(endpoint => {
                  const enabled = model.endpoints ?? [];
                  return <label key={endpoint} className="block py-1">
                    <input type="checkbox" checked={enabled.includes(endpoint)} onChange={e => void update(model, {
                      endpoints: e.target.checked ? [...enabled, endpoint] : enabled.filter(item => item !== endpoint),
                    })} /> /v1/{endpoint}
                  </label>;
                })}
              </details>}
              <div className="mt-1.5 text-right font-mono text-[10.5px] text-slate-600">
                {model.priced ? `$${model.inputPrice} in / $${model.outputPrice} out per 1M tokens` : 'no price set — usage is recorded as unpriced'}
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="mt-5 text-[11.5px] leading-relaxed text-slate-600">
        Last refreshed {relativeTime(provider.createdAt)} · keys are masked, model discovery is live.
      </p>
    </Drawer>
  );
}
