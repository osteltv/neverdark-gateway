import { t, metric } from '../../i18n/index.ts';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Server, TriangleAlert } from 'lucide-react';
import { Badge, Button, cn, useToast } from '../ui.tsx';
import { post } from '../../lib/api.ts';
import { priceLabel, type StepProps } from './shared.tsx';

/**
 * Step 4 — model discovery.
 *
 * The list is whatever the provider answered the last time its catalogue was
 * refreshed. Pricing is shown as it is stored: a model with no configured price
 * is unknown, not free.
 */
export function StepModels({ data, refresh }: StepProps) {
  const [syncing, setSyncing] = useState<string | null>(null);
  const [notice, setNotice] = useState<{providerName:string;count:number} | null>(null);
  const toast = useToast();

  const sync = async (providerId: string, providerName: string) => {
    setSyncing(providerId);
    setNotice(null);
    try {
      const result = await post<{ count: number }>(`/api/providers/${providerId}/sync`);
      setNotice({providerName,count:result.count});
      await refresh();
    } catch (error) {
      toast.push({subject:'Models', message:'Discovery failed', cause:error}, 'error');
    } finally {
      setSyncing(null);
    }
  };

  const providers = data.providers.filter((provider) => provider.enabled);
  const unpriced = data.models.filter((model) => !model.priced).length;

  if (providers.length === 0) {
    return (
      <div className="rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-4 py-3.5">
        <div className="flex items-center gap-2 text-[12.5px] font-medium text-amber-400">
          <TriangleAlert className="h-4 w-4" />
          No provider to ask
        </div>
        <p className="mt-1.5 text-[12px] leading-relaxed text-slate-400">
          Model discovery reads the catalogue of a provider you have connected. Go back a step and connect one, or finish it later from{' '}
          <Link to="/providers" className="text-slate-300 underline decoration-line hover:text-ember-400">
            {t('Providers')}
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-400">
        <Badge tone={data.models.length > 0 ? 'success' : 'warning'}>{metric('Models',data.models.length)}</Badge>
        {unpriced > 0 ? <Badge tone="neutral">{metric('Price unknown',unpriced)}</Badge> : null}
        <span className="text-slate-600">
          Prices are per 1M tokens and only ever set by you — the gateway never invents one.
        </span>
      </div>

      <div className="mt-3 space-y-2.5">
        {providers.map((provider) => {
          const models = data.models.filter((model) => model.providerId === provider.id);
          return (
            <div key={provider.id} className="rounded-xl border border-line bg-sunken/50">
              <div className="flex items-center justify-between gap-3 border-b border-line/60 px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <Server className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                  <span className="truncate text-[12.5px] text-slate-200">{provider.name}</span>
                  <span className="font-mono text-[11px] text-slate-600">
                    {metric('Models',models.length)}
                  </span>
                </div>
                <Button size="sm" variant="secondary" onClick={() => void sync(provider.id, provider.name)} loading={syncing === provider.id}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t('Refresh')}
                </Button>
              </div>

              {models.length === 0 ? (
                <div className="px-3.5 py-3 text-[11.5px] leading-relaxed text-slate-500">
                  This provider has not returned a catalogue yet. Refresh it, or check the base URL and key on the provider.
                </div>
              ) : (
                <ul className="divide-y divide-line/40">
                  {models.map((model) => (
                    <li key={model.id} className="flex items-center justify-between gap-3 px-3.5 py-2">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[12px] text-slate-300">{model.modelId}</div>
                        <div className={cn('mt-0.5 text-[11px]', model.priced ? 'text-slate-500' : 'text-amber-400')}>{priceLabel(model)}</div>
                      </div>
                      <Badge tone={model.enabled ? 'success' : 'neutral'}>{model.enabled ? t('Enabled') : t('Disabled')}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {notice ? <div className="mt-3 rounded-xl border border-line bg-panel-2/60 px-3.5 py-2.5 text-[11.5px] text-slate-400"><bdi>{notice.providerName}</bdi> · {metric('Models',notice.count)}</div> : null}

      <p className="mt-4 text-[11.5px] leading-relaxed text-slate-600">
        A model without a price is recorded as unpriced: its cost is unknown, not zero, and a key that carries a spend budget refuses it until you set a
        price. Prices and enablement live on{' '}
        <Link to="/providers" className="text-slate-400 underline decoration-line hover:text-ember-400">
          {t('Providers')}
        </Link>
        , and can be changed at any time.
      </p>
    </div>
  );
}
