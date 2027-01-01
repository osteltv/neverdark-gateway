import { t, locale, metric, requestCount, type Message } from '../i18n/index.ts';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleDollarSign, Clock3, Gauge, ListChecks, RefreshCw, Server, Sparkles, Waypoints } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import { Badge, Button, Card, CardHeader, EmptyState, ProgressBar, Spinner, StatusDot, Tabs, cn } from '../components/ui.tsx';
import { AreaChart, BarList, StatTile } from '../components/charts.tsx';
import { OnboardingCard } from '../components/OnboardingCard.tsx';
import { get, patch } from '../lib/api.ts';
import { formatClock, formatMs, formatNumber, formatPercent, formatUsd, relativeTime } from '../lib/format.ts';
import type { GatewayRequest, OnboardingState, Overview as OverviewData, Provider, SystemInfo } from '../lib/types.ts';

const RANGES = ['1h', '24h', '7d', '30d'];

export default function Overview() {
  const [range, setRange] = useState('24h');
  const [data, setData] = useState<OverviewData | null>(null);
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null);
  const [onboardingLoading, setOnboardingLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Message | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setOnboardingLoading(true);
    try {
      const [stats, system, providerList, onboardingState] = await Promise.all([
        get<OverviewData>(`/api/stats/overview?range=${range}`),
        get<SystemInfo>('/api/system/info'),
        get<{ providers: Provider[] }>('/api/providers'),
        get<OnboardingState>('/api/system/onboarding'),
      ]);
      setData(stats);
      setInfo(system);
      setProviders(providerList.providers);
      setOnboarding(onboardingState);
      setError(null);
    } catch (loadError) {
      // Whatever was on screen stays: an API failure must not read as an
      // installation with no traffic.
      setError('Loading failed');
    } finally {
      setLoading(false);
      setOnboardingLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);

  const setOnboardingDismissed = async (dismissed: boolean) => {
    try {
      await patch('/api/system/settings', { onboardingDismissed: dismissed });
      setOnboarding((current) => (current ? { ...current, dismissed } : current));
    } catch {
      // The checklist stays as it was, and the load error above reports the
      // failure — a swallowed rejection would look like a successful dismissal.
      setError('Save failed');
    }
  };

  const openCircuits = info?.circuits.filter((circuit) => circuit.state !== 'closed') ?? [];
  // Zero requests is not 100% success and not zero latency: both measurements
  // simply do not exist yet, so they read as unavailable. A window whose requests
  // all failed has a success rate but still no latency sample.
  const hasRequests = (data?.totals.requests ?? 0) > 0;
  const hasLatency = data?.totals.p95LatencyMs !== null && data?.totals.p95LatencyMs !== undefined;
  // Distinguishes "still loading" from "the request failed": both have no data,
  // but only one of them is about to be filled in.
  const missing = loading ? t('Loading')+'…' : t('Unavailable');

  return (
    <>
      <PageHeader
        eyebrow={t('Control plane')}
        title={t('Overview')}
        description={[t('Traffic'), t('Provider health'), t('Estimated spend')].join(' · ')}
        actions={
          <>
            {onboarding?.wizard.resumable ? (
              <Link to="/setup">
                <Button size="sm" variant="secondary">
                  <Sparkles className="h-3.5 w-3.5" />
                  {onboarding.wizard.completedAt === null && onboarding.wizard.dismissedAt !== null ? t('Continue') + ' · ' + t('Guided setup') : t('Guided setup')}
                </Button>
              </Link>
            ) : null}
            {onboarding?.dismissed ? (
              <Button size="sm" variant="ghost" onClick={() => void setOnboardingDismissed(false)}>
                <ListChecks className="h-3.5 w-3.5" />
                {t('Checklist')}
              </Button>
            ) : null}
            <Tabs tabs={RANGES.map((id) => ({ id, label: new Intl.NumberFormat(locale, {
              style: 'unit', unit: id.endsWith('h') ? 'hour' : 'day', unitDisplay: 'short',
            }).format(parseInt(id, 10)) }))} value={range} onChange={setRange} />
            <Button size="sm" variant="secondary" onClick={() => void load()} loading={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t('Refresh')}
            </Button>
          </>
        }
      />

      <OnboardingCard
        state={onboarding}
        loading={onboardingLoading}
        onDismiss={() => setOnboardingDismissed(true)}
        error={error ? t(error) : null}
        onRetry={() => void load()}
      />

      {error ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-[12px] text-rose-400">
          <span className="min-w-0 flex-1">
            {error === 'Loading failed' && data ? t('Refresh failed. Displayed data may be outdated.') : t(error)}
          </span>
          <Button size="sm" variant="subtle" onClick={() => void load()} loading={loading}>
            {t('Retry')}
          </Button>
        </div>
      ) : null}

      {data && (data.totals.missingUsage > 0 || data.totals.unpriced > 0) && (
        <p role="status" className="mb-3 text-xs text-amber-400">
          {t('Successful requests')} · {t('Tokens')} · {metric('Unavailable', data.totals.missingUsage)}
          {' · '}{metric('Price unknown', data.totals.unpriced)} · {t('Estimated spend')} · {t('Unavailable')}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label={t('Requests')}
          value={data ? formatNumber(data.totals.requests) : '—'}
          hint={data?.totals.missingUsage ? t('Tokens') + ' · ' + t('Unavailable') : data ? metric('Input', data.totals.promptTokens) + ' · ' + metric('Output', data.totals.completionTokens) : missing}
          icon={<Waypoints className="h-4 w-4" />}
        />
        <StatTile
          label={t('Success rate')}
          value={hasRequests && data?.totals.successRate != null ? formatPercent(data.totals.successRate) : '—'}
          hint={hasRequests ? t('Errors')+' · '+formatNumber(data!.totals.errors) : data ? t('No requests yet') : missing}
          tone={
            !hasRequests || data?.totals.successRate == null
              ? 'default'
              : (data!.totals.successRate ?? 0) < 0.95
                ? 'danger'
                : (data!.totals.successRate ?? 0) < 0.995
                  ? 'accent'
                  : 'success'
          }
          icon={<Gauge className="h-4 w-4" />}
        />
        <StatTile
          label={t('Estimated spend')}
          value={data && data.totals.requests && !data.totals.missingUsage && !data.totals.unpriced ? formatUsd(data.totals.costUsd) : '—'}
          hint={data && (data.totals.unpriced || data.totals.missingUsage) ? t('Unavailable') : t('Estimated spend')}
          tone="accent"
          icon={<CircleDollarSign className="h-4 w-4" />}
        />
        <StatTile
          label={'p95 · '+t('Latency')}
          value={hasLatency ? formatMs(data!.totals.p95LatencyMs) : '—'}
          hint={
            hasLatency
              ? t('First token') + ' · μ ' + formatMs(data!.totals.avgTtftMs)
              : data
                ? metric('Successful requests', 0)
                : missing
          }
          icon={<Clock3 className="h-4 w-4" />}
        />
      </div>

      <Card className="mt-4">
        <CardHeader
          title={t('Traffic')}
          subtitle={t('Requests') + ' · ' + t('Errors')}
          action={
            <div className="flex items-center gap-3 text-[11.5px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-3 rounded-full bg-ember-500" /> {t('Requests')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-3 rounded-full bg-rose-400" /> {t('Errors')}
              </span>
            </div>
          }
        />
        <div className="px-5 pb-9 pt-6">
          {loading && !data ? (
            <div className="flex h-[190px] items-center justify-center">
              <Spinner />
            </div>
          ) : !data ? (
            <div className="flex h-[190px] items-center justify-center text-[12.5px] text-slate-500">
              {t('Traffic')} · {t('Unavailable')}
            </div>
          ) : (
            <AreaChart
              points={(data?.series ?? []).map((point) => ({
                label: formatClock(point.t, range),
                value: point.requests,
                secondary: point.errors,
              }))}
              primaryLabel={t('Requests')}
              secondaryLabel={t('Errors')}
            />
          )}
        </div>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={t('Provider health')}
            subtitle={info ? t('Circuit open')+' · '+formatNumber(openCircuits.length) : missing}
            action={
              <Link to="/providers" className="text-[12px] text-slate-500 transition-colors hover:text-ember-400">
                {t('Providers')}
              </Link>
            }
          />
          <div className="divide-y divide-line/60">
            {providers.length === 0 && error ? (
              <EmptyState
                icon={<Server className="h-5 w-5" />}
                title={t('Providers')+' · '+t('Unavailable')}
                description={t('Loading failed') + ' · ' + t('Retry')}
              />
            ) : providers.length === 0 ? (
              <EmptyState icon={<Server className="h-5 w-5" />} title={t('No providers connected')} description={t('Add a provider key or local server, then test the connection.')} />
            ) : (
              providers.map((provider) => {
                const circuit = openCircuits.find((item) => item.target.startsWith(`${provider.id}:`));
                const health = !provider.enabled ? t('Disabled') : circuit ? t('Circuit open') :
                  provider.lastTestOk == null ? t('Not tested') : provider.lastTestOk ? t('Last test passed') : t('Last test failed');
                return (
                  <div key={provider.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <StatusDot tone={!provider.enabled ? 'neutral' : circuit || provider.lastTestOk === false ? 'danger' : provider.lastTestOk ? 'success' : 'neutral'} pulse={Boolean(circuit)} />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] text-slate-200">{provider.name}</div>
                        <div className="text-xs text-slate-400">{health}</div>
                        <div dir="ltr" className="truncate font-mono text-[11px] text-slate-600">{provider.baseUrl}</div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge tone="neutral">{provider.kind}</Badge>
                      <span className="font-mono text-[11.5px] text-slate-500">{t('Models')} · {provider.modelCount}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title={t('Top models')} subtitle={t('Requests')} />
          <div className="px-5 py-4">
            {data ? (
              <BarList
                items={data.models.map((model) => ({
                  label: model.model,
                  sublabel: model.providerName,
                  value: model.requests,
                }))}
                valueFormatter={(value) => `${formatNumber(value)} req`}
              />
            ) : (
              <p className="px-5 py-8 text-center text-[13px] text-slate-600">{missing}</p>
            )}
          </div>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader
          title={t('Recent requests')}
          subtitle={t('Routing') + ' · ' + t('Status')}
          action={
            <Link to="/requests" className="text-[12px] text-slate-500 transition-colors hover:text-ember-400">
              {t('All')}
            </Link>
          }
        />
        {data && data.recent.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-line/60 text-[11px] uppercase tracking-[0.12em] text-slate-600">
                  <th className="px-5 py-2.5 font-medium">{t('Time')}</th>
                  <th className="px-3 py-2.5 font-medium">{t('Model')}</th>
                  <th className="px-3 py-2.5 font-medium">{t('Provider')}</th>
                  <th className="px-3 py-2.5 font-medium">{t('Status')}</th>
                  <th className="px-3 py-2.5 text-right font-medium">{t('Latency')}</th>
                  <th className="px-5 py-2.5 text-right font-medium">{t('Cost')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {data.recent.map((request: GatewayRequest) => (
                  <tr key={request.id} className="transition-colors hover:bg-ink/[0.02]">
                    <td className="whitespace-nowrap px-5 py-2.5 text-slate-500">{relativeTime(request.ts)}</td>
                    <td className="max-w-[220px] truncate px-3 py-2.5 font-mono text-[12px] text-slate-300">{request.model ?? '—'}</td>
                    <td className="px-3 py-2.5 text-slate-400">{request.providerName ?? '—'}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5',
                          request.status === 'success' ? 'text-mint-400' : 'text-rose-400',
                        )}
                      >
                        <StatusDot tone={request.status === 'success' ? 'success' : 'danger'} />
                        {request.status === 'success' ? t('Succeeded') : t('Error') + ' ' + (request.httpStatus ?? '')}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-400">{formatMs(request.latencyMs)}</td>
                    <td className="px-5 py-2.5 text-right font-mono text-slate-400">{formatUsd(request.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : data ? (
          <EmptyState
            icon={<Waypoints className="h-5 w-5" />}
            title={t('No requests yet')}
            description={t('Playground') + ' · ' + t('Clients') + ' → /v1'}
            action={
              <Link to="/playground">
                <Button size="sm" variant="secondary">
                  {t('Playground')}
                </Button>
              </Link>
            }
          />
        ) : (
          <EmptyState
            icon={<Waypoints className="h-5 w-5" />}
            title={t('Requests')+' · '+t('Unavailable')}
            description={t('Loading failed') + ' · ' + t('Retry')}
          />
        )}
      </Card>

      {data && data.providers.length > 0 ? (
        <Card className="mt-4">
          <CardHeader title={t('Provider health')} subtitle={t('Traffic') + ' · ' + t('Provider')} />
          <div className="divide-y divide-line/60">
            {data.providers.map((provider) => (
              <div key={provider.providerName} className="flex items-center gap-4 px-5 py-3">
                <div className="w-32 shrink-0 truncate text-[12.5px] text-slate-300">{provider.providerName}</div>
                <div className="flex-1">
                  {/* A provider with no request has no rate: an empty bar, not a full one. */}
                  <ProgressBar
                    value={provider.successRate ?? 0}
                    tone={
                      provider.successRate === null
                        ? 'accent'
                        : provider.successRate < 0.9
                          ? 'danger'
                          : provider.successRate < 0.99
                            ? 'accent'
                            : 'success'
                    }
                  />
                </div>
                <div className="w-16 shrink-0 text-right font-mono text-[12px] text-slate-400">
                  {provider.successRate === null ? '—' : formatPercent(provider.successRate)}
                </div>
                <div className="min-w-0 break-words text-end font-mono text-[12px] text-slate-500">{requestCount(provider.requests)}</div>
                <div className="hidden w-24 shrink-0 text-right font-mono text-[12px] text-slate-500 sm:block">{formatMs(provider.avgLatencyMs)}</div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </>
  );
}
