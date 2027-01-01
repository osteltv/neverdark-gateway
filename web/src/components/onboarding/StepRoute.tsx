import { t } from '../../i18n/index.ts';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Trash2, TriangleAlert, Waypoints } from 'lucide-react';
import { Badge, Button, Field, Input, Select, useToast } from '../ui.tsx';
import { post } from '../../lib/api.ts';
import { modelChoices, type StepProps } from './shared.tsx';

const STRATEGIES = [
  { id: 'priority', label: 'Priority', hint: 'Try the targets in the order listed, falling back when one fails.' },
  { id: 'cheapest', label: 'Cheapest', hint: 'Prefer the target with the lowest configured price per token.' },
  { id: 'fastest', label: 'Fastest', hint: 'Prefer the target with the best recent latency.' },
  { id: 'balanced', label: 'Balanced', hint: 'Weigh price against latency and recent failures.' },
] as const;

type Strategy = (typeof STRATEGIES)[number]['id'];

/**
 * Step 5 — the first route.
 *
 * An alias is what a client sends as its model name; the gateway chooses which
 * provider model serves it. The alias is stored by the same endpoint the Routes
 * screen uses, so the checklist and the Playground see it immediately.
 */
export function StepRoute({ data, refresh }: StepProps) {
  const [alias, setAlias] = useState('default');
  const [strategy, setStrategy] = useState<Strategy>('priority');
  const [targets, setTargets] = useState<{ providerId: string; model: string }[]>([]);
  const [pick, setPick] = useState('');
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  const choices = modelChoices(data);

  const addTarget = () => {
    if (!pick) return;
    const [providerId, ...rest] = pick.split('::');
    const model = rest.join('::');
    if (!providerId || !model) return;
    if (targets.some((target) => target.providerId === providerId && target.model === model)) return;
    setTargets([...targets, { providerId, model }]);
    setPick('');
  };

  const create = async () => {
    setSaving(true);
    try {
      await post('/api/routes', { alias: alias.trim(), strategy, targets });
      toast.push({name:alias.trim(),subject:'Routes',message:'Created'}, 'success');
      await refresh();
      setTargets([]);
    } catch (error) {
      toast.push({subject:'Routes', message:'Creation failed', cause:error}, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      {data.routes.length > 0 ? (
        <div className="space-y-2">
          {data.routes.map((route) => (
            <div key={route.id} className="rounded-xl border border-line bg-sunken/50 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Waypoints className="h-3.5 w-3.5 text-slate-500" />
                <span className="font-mono text-[12.5px] text-ink">{route.alias}</span>
                <Badge tone="iris">{route.strategy}</Badge>
                {route.enabled ? null : <Badge tone="neutral">{t('Disabled')}</Badge>}
              </div>
              <div className="mt-1 text-[11.5px] text-slate-500">
                {route.targets.length === 0
                  ? 'No usable targets.'
                  : route.targets.map((target) => `${target.providerName} · ${target.model}`).join(' → ')}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {choices.length === 0 ? (
        <div className="mt-3 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-4 py-3.5">
          <div className="flex items-center gap-2 text-[12.5px] font-medium text-amber-400">
            <TriangleAlert className="h-4 w-4" />
            No models to route to
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-slate-400">
            A route needs at least one discovered, enabled model. Finish provider setup first, or add it later from{' '}
            <Link to="/routes" className="text-slate-300 underline decoration-line hover:text-ember-400">
              {t('Routes')}
            </Link>
            .
          </p>
        </div>
      ) : (
        <div className="mt-4 rounded-xl border border-line bg-sunken/40 px-4 py-4">
          <div className="text-[12px] font-medium text-slate-300">{t('Create route')}</div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label={t('Alias')} hint="The model name clients send, e.g. “default” or “fast”.">
              <Input value={alias} onChange={(event) => setAlias(event.target.value)} placeholder="default" autoComplete="off" spellCheck={false} />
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
          <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-500">{STRATEGIES.find((item) => item.id === strategy)?.hint}</p>

          <div className="mt-3">
            <div className="mb-1.5 text-[12.5px] font-medium text-slate-300">{t('Targets')}</div>
            <div className="flex gap-2">
              <Select value={pick} onChange={(event) => setPick(event.target.value)} className="min-w-0 flex-1">
                <option value="">Choose a discovered model…</option>
                {choices.map((choice) => (
                  <option key={`${choice.providerId}::${choice.modelId}`} value={`${choice.providerId}::${choice.modelId}`}>
                    {choice.label}
                  </option>
                ))}
              </Select>
              <Button variant="secondary" size="sm" onClick={addTarget} disabled={!pick} className="shrink-0">
                <Plus className="h-3.5 w-3.5" />
                Add
              </Button>
            </div>

            {targets.length > 0 ? (
              <ol className="mt-2 space-y-1">
                {targets.map((target, index) => {
                  const choice = choices.find((item) => item.providerId === target.providerId && item.modelId === target.model);
                  return (
                    <li key={`${target.providerId}::${target.model}`} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-panel-2/60 px-2.5 py-1.5">
                      <span className="min-w-0 truncate font-mono text-[11.5px] text-slate-300">
                        {index + 1}. {choice?.label ?? `${target.providerId} · ${target.model}`}
                      </span>
                      <button
                        onClick={() => setTargets(targets.filter((entry) => entry !== target))}
                        className="shrink-0 rounded p-1 text-slate-600 transition-colors hover:text-rose-400"
                        aria-label={t('Remove target')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="mt-1.5 text-[11.5px] text-slate-600">Add at least one target — the model that should answer this alias.</p>
            )}
          </div>

          <div className="mt-3.5">
            <Button
              variant="primary"
              size="sm"
              onClick={() => void create()}
              loading={saving}
              disabled={!alias.trim() || targets.length === 0 || data.routes.some((route) => route.alias === alias.trim())}
            >
              <Waypoints className="h-3.5 w-3.5" />
              {t('Create route')}
            </Button>
            {data.routes.some((route) => route.alias === alias.trim()) ? (
              <span className="ml-2 text-[11.5px] text-amber-400">That alias already exists.</span>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
