import { t } from '../i18n/index.ts';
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
import type { GatewayRoute, Model, Provider } from '../lib/types.ts';

const STRATEGIES = [
  { id: 'priority', label: 'Priority', hint: 'Try targets in the order listed, falling back on failure.' },
  { id: 'cheapest', label: 'Cheapest', hint: 'Prefer the lowest blended token price.' },
  { id: 'fastest', label: 'Fastest', hint: 'Prefer the lowest observed latency from the last 7 days.' },
  { id: 'balanced', label: 'Balanced', hint: 'Weigh cost, observed latency and reliability together.' },
] as const;

type Strategy = (typeof STRATEGIES)[number]['id'];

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
  const [saving, setSaving] = useState(false);
  // The route whose enable/disable is in flight, so its switch is not clicked twice.
  const [toggling, setToggling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [routeRes, providerRes] = await Promise.all([
        get<{ routes: GatewayRoute[] }>('/api/routes'),
        get<{ providers: Provider[] }>('/api/providers'),
      ]);
      setRoutes(routeRes.routes);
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
      setError(loadError instanceof Error ? loadError.message : 'Could not load routes');
      toast.push(loadError instanceof Error ? loadError.message : 'Could not load routes', 'error');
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

  const openCreate = () => {
    setEditing(null);
    setAlias('');
    setStrategy('priority');
    setDescription('');
    const firstProvider = providers[0];
    const firstModel = firstProvider ? modelsByProvider[firstProvider.id]?.[0] : undefined;
    setTargets(firstProvider && firstModel ? [{ providerId: firstProvider.id, model: firstModel.modelId }] : []);
    setModalOpen(true);
  };

  const openEdit = (route: GatewayRoute) => {
    setEditing(route);
    setAlias(route.alias);
    setStrategy(route.strategy);
    setDescription(route.description ?? '');
    setTargets(route.targets.map((target) => ({ providerId: target.providerId, model: target.model })));
    setModalOpen(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      const body = { alias, strategy, description, targets };
      if (editing) await patch(`/api/routes/${editing.id}`, body);
      else await post('/api/routes', body);
      toast.push(editing ? 'Route updated.' : 'Route created.', 'success');
      setModalOpen(false);
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not save route', 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (route: GatewayRoute) => {
    if (!window.confirm(`Delete the "${route.alias}" alias? Clients using it will start failing.`)) return;
    try {
      await del(`/api/routes/${route.id}`);
      toast.push('Route deleted.', 'success');
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not delete route', 'error');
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
      toast.push(
        error instanceof Error
          ? `Could not ${enabled ? 'enable' : 'disable'} "${route.alias}": ${error.message}`
          : `Could not ${enabled ? 'enable' : 'disable'} "${route.alias}".`,
        'error',
      );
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
        eyebrow="Routing"
        title={t('Routes')}
        description="Aliases give clients one stable model name. Each alias resolves to an ordered set of provider models with its own selection strategy."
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
            {routes.length > 0 || providers.length > 0 ? 'Showing routes loaded earlier — the last refresh failed: ' : 'Routes could not be loaded: '}
            {error}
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
            description="The gateway did not return this instance's routes, so this is not an empty configuration. Use Retry above."
          />
        </Card>
      ) : providers.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Waypoints className="h-5 w-5" />}
            title={t('Add a provider')}
            description="Routes point at models from connected providers. Connect one and its models become available here."
          />
        </Card>
      ) : routes.length === 0 ? (
        <Card>
          <EmptyState
            icon={<RouteIcon className="h-5 w-5" />}
            title={t('No routes yet')}
            description='Create an alias such as "fast" or "claude-sonnet" and point it at one or more provider models. Clients then request the alias instead of a provider-specific name.'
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
                    <Badge tone="iris">{route.strategy}</Badge>
                    <Badge tone={route.enabled ? 'success' : 'neutral'}>
                      <StatusDot tone={route.enabled ? 'success' : 'neutral'} />
                      {route.enabled ? 'active' : 'paused'}
                    </Badge>
                  </div>
                  {route.description ? <p className="mt-1 text-[12.5px] text-slate-500">{route.description}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={route.enabled}
                    disabled={toggling === route.id}
                    onChange={(value) => void toggle(route, value)}
                    label={`${route.enabled ? 'Disable' : 'Enable'} the ${route.alias} route`}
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
                {route.targets.length === 0 ? <span className="text-[12px] text-amber-400">No usable targets — all providers removed or disabled.</span> : null}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `${t('Edit')} ${editing.alias}` : t('New route')}
        description="The alias is the model name clients send. Targets are attempted in order, or ranked by the strategy you choose."
        width="max-w-2xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button variant="primary" onClick={() => void save()} loading={saving} disabled={!alias || targets.length === 0}>
              {editing ? t('Save') : t('Create route')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('Alias')} hint="Letters, digits, dot, colon, hyphen or underscore.">
              <Input value={alias} onChange={(event) => setAlias(event.target.value)} placeholder="fast" disabled={Boolean(editing)} />
            </Field>
            <Field label={t('Strategy')}>
              <Select value={strategy} onChange={(event) => setStrategy(event.target.value as Strategy)}>
                {STRATEGIES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <p className="text-[12px] leading-relaxed text-slate-500">{STRATEGIES.find((item) => item.id === strategy)?.hint}</p>

          <Field label={t('Description')} hint="Optional. Explains what the alias is for.">
            <Textarea value={description} onChange={(event) => setDescription(event.target.value)} className="min-h-[56px]" />
          </Field>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-slate-300">{t('Targets')}</span>
              <Button
                size="sm"
                variant="subtle"
                onClick={() => {
                  const firstProvider = providers[0];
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
                  <div key={index} className="flex items-center gap-2 rounded-xl border border-line bg-panel-2/60 p-2">
                    <span className="w-5 shrink-0 text-center font-mono text-[11px] text-slate-600">{index + 1}</span>
                    <Select
                      value={target.providerId}
                      onChange={(event) => {
                        const providerId = event.target.value;
                        const firstModel = modelsByProvider[providerId]?.[0]?.modelId ?? '';
                        updateTarget(index, { providerId, model: firstModel });
                      }}
                      className="w-40"
                    >
                      {providers.map((provider) => (
                        <option key={provider.id} value={provider.id}>
                          {provider.name}
                        </option>
                      ))}
                    </Select>
                    <Select
                      value={target.model}
                      onChange={(event) => updateTarget(index, { model: event.target.value })}
                      className="flex-1"
                    >
                      {providerModels.length === 0 ? <option value={target.model}>{target.model || 'no models'}</option> : null}
                      {providerModels.map((model) => (
                        <option key={model.id} value={model.modelId}>
                          {model.modelId}
                          {model.enabled ? '' : ' (disabled)'}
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
                  {t('Add at least one target.')} {allModels.length === 0 ? 'No provider models are available yet.' : ''}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}
