import { dialogText, t } from '../i18n/index.ts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, RefreshCw, Route as RouteIcon, Trash2, Waypoints } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import {
  Badge,
  Button,
  Card,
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
import { del, get, patch, post } from '../lib/api.ts';
import type { AutoScope, GatewayRoute, Model, Provider } from '../lib/types.ts';

import { strategies, strategyHint, strategyLabel, type Strategy } from '../i18n/strategy.ts';

interface DraftTarget {
  providerId: string;
  model: string;
}

export default function RoutesPage() {
  const [routes, setRoutes] = useState<GatewayRoute[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, Model[]>>({});
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<GatewayRoute | null>(null);
  const [alias, setAlias] = useState('');
  const [strategy, setStrategy] = useState<Strategy>('priority');
  const [description, setDescription] = useState('');
  const [targets, setTargets] = useState<DraftTarget[]>([]);
  const [options,setOptions]=useState<(AutoScope & {local:boolean; name:string; count:number})[]>([]);
  const [approved,setApproved]=useState<AutoScope[]>([]);
  const [saving, setSaving] = useState(false);
  // The route whose enable/disable is in flight, so its switch is not clicked twice.
  const [toggling, setToggling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [routeRes, providerRes] = await Promise.all([
        get<{ routes: GatewayRoute[]; automatic:typeof options }>('/api/routes'),
        get<{ providers: Provider[] }>('/api/providers'),
      ]);
      setRoutes(routeRes.routes);
      setOptions(routeRes.automatic ?? []);
      setProviders(providerRes.providers);
      const modelLists = await Promise.all(
        providerRes.providers.map(async (provider) => {
          const data = await get<{ models: Model[] }>(`/api/providers/${provider.id}/models`);
          return [provider.id, data.models] as const;
        }),
      );
      setModelsByProvider(Object.fromEntries(modelLists));
      setError(null);
    } catch (loadError) {
      // Kept visible: an empty route list after a failed request would look like
      // an installation with no routes at all.
      setError('failed');
      toast.push({subject:'Routes', message:'Loading failed', cause:loadError}, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const allModels = useMemo(
    () => Object.entries(modelsByProvider).flatMap(([providerId, models]) => models.map((model) => ({ providerId, model }))),
    [modelsByProvider],
  );

  const automatic=strategy==='auto';
  const scopes=options.filter(o=>approved.some(a=>a.providerId===o.providerId && a.destination===o.destination));
  const validAlias=/^[a-z0-9][a-z0-9._:-]{1,63}$/i.test(alias.trim());
  const invalid = !validAlias ? t('Alias')+' · 2–64 · A–Z a–z 0–9 . : - _'
    : !editing && routes.some(r=>r.alias===alias.trim()) ? t('Alias already in use.')
    : automatic ? (scopes.some(o=>o.count) ? '' : t('Verified')+' · '+t('Models')+' · $0 · '+t('Access control'))
    : !targets.length || targets.some(t=>!t.model.trim()) ? t('Add at least one target.') : '';
  const openCreate = () => {
    setEditing(null);
    setApproved(options.filter(o=>o.local && o.count));
    setAlias('');
    setStrategy('priority');
    setDescription('');
    const firstProvider = providers.find(p=>modelsByProvider[p.id]?.length);
    const firstModel = firstProvider ? modelsByProvider[firstProvider.id]?.[0] : undefined;
    setTargets(firstProvider && firstModel ? [{ providerId: firstProvider.id, model: firstModel.modelId }] : []);
    setModalOpen(true);
  };

  const openEdit = (route: GatewayRoute) => {
    setEditing(route);
    setApproved(route.scopes ?? []);
    setAlias(route.alias);
    setStrategy(route.strategy);
    setDescription(route.description ?? '');
    setTargets(route.targets.map((target) => ({ providerId: target.providerId, model: target.model })));
    setModalOpen(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      const body = { alias:alias.trim(), strategy, description, targets:automatic ?
        scopes.map(({providerId,model,destination})=>({providerId,model,destination})) : targets };
      if (editing) await patch(`/api/routes/${editing.id}`, body);
      else await post('/api/routes', body);
      toast.push({subject:'Routes',message:editing?'Saved':'Created'}, 'success');
      setModalOpen(false);
      await load();
    } catch (error) {
      toast.push({subject:'Routes', message:'Save failed', cause:error}, 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (route: GatewayRoute) => {
    if (!window.confirm(dialogText('Delete',route.alias,'Clients using this alias will fail.','Alias'))) return;
    try {
      await del(`/api/routes/${route.id}`);
      toast.push({subject:'Routes', message:'Deleted'}, 'success');
      await load();
    } catch (error) {
      toast.push({subject:'Routes', message:'Deletion failed', cause:error}, 'error');
    }
  };

  const toggle = async (route: GatewayRoute, enabled: boolean) => {
    // One toggle per route at a time, so a second click cannot race the first
    // and a re-read cannot resurrect an older value.
    if (toggling) return;
    const previous = route.enabled;
    setToggling(route.id);
    // Optimistic, but never left showing a state the server refused.
    setRoutes((current) => current.map((item) => (item.id === route.id ? { ...item, enabled } : item)));
    try {
      await patch(`/api/routes/${route.id}`, { enabled });
    } catch (error) {
      // Revert from the value this toggle started with, before any reload: the
      // switch must show the server's state even if the reload below also fails.
      setRoutes((current) => current.map((item) => (item.id === route.id ? { ...item, enabled: previous } : item)));
      toast.push({name:route.alias,subject:'Routes',message:'Save failed',cause:error}, 'error');
      await load();
    } finally {
      setToggling(null);
    }
  };

  const moveTarget = (index: number, direction: -1 | 1) => {
    setTargets((current) => {
      const next = [...current];
      const swap = index + direction;
      if (swap < 0 || swap >= next.length) return current;
      [next[index], next[swap]] = [next[swap], next[index]];
      return next;
    });
  };

  const updateTarget = (index: number, patchTarget: Partial<DraftTarget>) => {
    setTargets((current) => current.map((target, position) => (position === index ? { ...target, ...patchTarget } : target)));
  };

  return (
    <>
      <PageHeader
        eyebrow={t('Routing')}
        title={t('Routes')}
        description={t('Use an alias to route requests to selected models.')}
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => void load()} loading={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t('Refresh')}
            </Button>
            <Button size="sm" variant="primary" onClick={openCreate} disabled={providers.length === 0}>
              <Plus className="h-3.5 w-3.5" />
              {t('New route')}
            </Button>
          </>
        }
      />

      {error ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-[12px] text-rose-400">
          <span className="min-w-0 flex-1">
            {routes.length > 0 || providers.length > 0 ? t('Refresh failed. Displayed data may be outdated.') : t('Loading failed')}
          </span>
          <Button size="sm" variant="subtle" onClick={() => void load()} loading={loading}>
            {t('Retry')}
          </Button>
        </div>
      ) : null}

      {loading && routes.length === 0 && providers.length === 0 ? (
        <Card>
          <div className="flex h-40 items-center justify-center">
            <Spinner />
          </div>
        </Card>
      ) : error && routes.length === 0 && providers.length === 0 ? (
        <Card>
          <EmptyState
            icon={<RouteIcon className="h-5 w-5" />}
            title={t('Routes are unavailable')}
            description={t('Loading failed') + ' · ' + t('Retry')}
          />
        </Card>
      ) : providers.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Waypoints className="h-5 w-5" />}
            title={t('Add a provider')}
            description={t('Add a provider key or local server, then test the connection.')}
          />
        </Card>
      ) : routes.length === 0 ? (
        <Card>
          <EmptyState
            icon={<RouteIcon className="h-5 w-5" />}
            title={t('No routes yet')}
            description={t('Use an alias to route requests to selected models.')}
            action={
              <Button variant="primary" onClick={openCreate}>
                <Plus className="h-4 w-4" />
                {t('Create route')}
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {routes.map((route) => (
            <Card key={route.id}>
              <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-mono text-[14px] font-medium text-ink">{route.alias}</h3>
                    <Badge tone="iris">{strategyLabel(route.strategy)}</Badge>
                    <Badge tone={route.enabled ? 'success' : 'neutral'}>
                      <StatusDot tone={route.enabled ? 'success' : 'neutral'} />
                      {route.enabled ? t('Enabled') : t('Disabled')}
                    </Badge>
                  </div>
                  {route.description ? <p className="mt-1 text-[12.5px] text-slate-500">{route.description}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={route.enabled}
                    disabled={toggling === route.id}
                    onChange={(value) => void toggle(route, value)}
                    label={t('Enabled') + ' · ' + route.alias}
                  />
                  <Button size="sm" variant="ghost" onClick={() => openEdit(route)}>
                    {t('Edit')}
                  </Button>
                  <Button size="sm" variant="ghost" className="text-slate-500 hover:text-rose-400" onClick={() => void remove(route)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-line/70 px-5 py-3">
                {route.targets.map((target, index) => (
                  <div key={`${target.providerId}-${target.model}-${index}`} className="flex items-center gap-2">
                    {index > 0 ? <span className="text-[11px] text-slate-600">→</span> : null}
                    <div
                      className={cn(
                        'rounded-lg border px-2.5 py-1.5 text-[11.5px]',
                        target.circuit && target.circuit.state !== 'closed'
                          ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                          : 'border-line bg-panel-2 text-slate-300',
                      )}
                    >
                      <span className="text-slate-500">{target.providerName}/</span>
                      <span className="font-mono">{target.model}</span>
                      {target.circuit && target.circuit.state !== 'closed' ? (
                        <span className="ml-1.5 text-[10px] uppercase tracking-wide">{target.circuit.state}</span>
                      ) : null}
                    </div>
                  </div>
                ))}
                {route.targets.length === 0 ? <span className="text-[12px] text-amber-400">{t('Targets')} · {t('Unavailable')}</span> : null}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `${t('Edit')} ${editing.alias}` : t('New route')}
        description={t('Use an alias to route requests to selected models.')}
        width="max-w-2xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button variant="primary" onClick={() => void save()} loading={saving} disabled={Boolean(invalid)}>
              {editing ? t('Save') : t('Create route')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('Alias') + " *"} hint="A–Z a–z 0–9 . : - _">
              <Input value={alias} onChange={(event) => setAlias(event.target.value)} required minLength={2} maxLength={64} disabled={Boolean(editing)} />
            </Field>
            <Field label={t('Strategy')}>
              <Select value={strategy} onChange={(event) => {
                setStrategy(event.target.value as Strategy);
                if (!editing && !alias && event.target.value === "auto") setAlias("auto");
              }}>
                {strategies.map((id) => (
                  <option key={id} value={id}>
                    {strategyLabel(id)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <p className="text-[12px] leading-relaxed text-slate-500">{strategyHint(strategy)}</p>

          <Field label={t('Description')} hint={t('optional')}>
            <Textarea value={description} onChange={(event) => setDescription(event.target.value)} className="min-h-[56px]" />
          </Field>

          {automatic ? <div className="space-y-2">
            <p className="text-sm">{t('Access control')} · {t('Providers')} · /v1/chat/completions</p>
            {options.map(o=><label key={o.providerId} className="flex items-center gap-3 break-all rounded-xl border border-line p-3 text-sm">
              <input type="checkbox" checked={scopes.includes(o)} onChange={e=>setApproved(e.target.checked
                ? [...approved,o] : approved.filter(a=>a.providerId!==o.providerId))}/>
              <bdi>{o.name}</bdi> · {o.local ? t('Local AI gateway') : new URL(providers.find(p=>p.id===o.providerId)!.baseUrl).origin} · {t('Models')} ({o.count})
            </label>)}
            <p className="text-xs text-slate-400">{t('Providers')} → {t('Models')} → {t('Access control')} → {t('Auto-route')}</p>
          </div> : <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-slate-300">{t('Targets')}</span>
              <Button
                size="sm"
                variant="subtle"
                onClick={() => {
                  const firstProvider = providers.find(p=>modelsByProvider[p.id]?.length);
                  const firstModel = firstProvider ? modelsByProvider[firstProvider.id]?.[0] : undefined;
                  if (firstProvider && firstModel) setTargets((current) => [...current, { providerId: firstProvider.id, model: firstModel.modelId }]);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                {t('Add target')}
              </Button>
            </div>

            <div className="space-y-2">
              {targets.map((target, index) => {
                const providerModels = modelsByProvider[target.providerId] ?? [];
                return (
                  <div key={index} className="grid grid-cols-1 items-center gap-2 rounded-xl border border-line bg-panel-2/60 p-2 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,2fr)_auto]">
                    <span className="w-5 shrink-0 text-center font-mono text-[11px] text-slate-600">{index + 1}</span>
                    <Select
                      value={target.providerId}
                      onChange={(event) => {
                        const providerId = event.target.value;
                        const firstModel = modelsByProvider[providerId]?.[0]?.modelId ?? '';
                        updateTarget(index, { providerId, model: firstModel });
                      }}
                      aria-label={t("Provider")} className="min-w-0"
                    >
                      {providers.map((provider) => (
                        <option key={provider.id} value={provider.id}>
                          {provider.name}
                        </option>
                      ))}
                    </Select>
                    <Select
                      value={target.model}
                      aria-label={t("Model")} title={target.model}
                      onChange={(event) => updateTarget(index, { model: event.target.value })}
                      className="min-w-0"
                    >
                      {providerModels.length === 0 ? <option value={target.model}>{target.model || t('No models discovered')}</option> : null}
                      {providerModels.map((model) => (
                        <option key={model.id} value={model.modelId}>
                          {model.modelId}
                          {model.enabled ? '' : ' · ' + t('Disabled')}
                        </option>
                      ))}
                    </Select>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button onClick={() => moveTarget(index, -1)} className="rounded p-1 text-slate-600 hover:bg-ink/5 hover:text-slate-300" disabled={index === 0}>
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => moveTarget(index, 1)}
                        className="rounded p-1 text-slate-600 hover:bg-ink/5 hover:text-slate-300"
                        disabled={index === targets.length - 1}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => setTargets((current) => current.filter((_, position) => position !== index))}
                        className="rounded p-1 text-slate-600 hover:bg-rose-500/10 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
              {targets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-[12.5px] text-slate-600">
                  {t('Add at least one target.')} {allModels.length === 0 ? t('No models available yet') : ''}
                </div>
              ) : null}
            </div>
          </div>}
          {invalid && <p role="status" className="text-xs text-amber-400">{invalid}</p>}
        </div>
      </Modal>
    </>
  );
}
