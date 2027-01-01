import { t } from '../i18n/index.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Activity, ArrowRight, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import {
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  Input,
  Spinner,
  StatusDot,
  Tabs,
  useToast,
  cn,
} from '../components/ui.tsx';
import { del, get } from '../lib/api.ts';
import { formatDateTime, formatMs, formatNumber, formatUsd } from '../lib/format.ts';
import type { GatewayRequest } from '../lib/types.ts';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'success', label: 'Succeeded' },
  { id: 'error', label: 'Failed' },
];

const PAGE_SIZE = 100;

export default function Requests() {
  const [requests, setRequests] = useState<GatewayRequest[]>([]);
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  // How many requests exist at all, ignoring the filters. Without it an empty
  // page cannot say whether the log is empty or the filter excluded everything.
  const [total, setTotal] = useState(0);
  // Which page generation the list belongs to. A response from a superseded
  // filter never lands in the table.
  const pageSeq = useRef(0);
  const nextOffsetRef = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<GatewayRequest | null>(null);
  // A client's card links here with ?client=<id>, so its own traffic is one click away.
  const [params, setParams] = useSearchParams();
  const clientFilter = params.get('client') ?? '';
  const toast = useToast();

  const clearClient = () => {
    const next = new URLSearchParams(params);
    next.delete('client');
    setParams(next, { replace: true });
  };

  const clearFilters = () => {
    setStatus('all');
    setSearch('');
    clearClient();
  };

  const filtered = status !== 'all' || search.trim().length > 0 || clientFilter.length > 0;

  const fetchPage = useCallback(
    async (offset: number) => {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (status !== 'all') query.set('status', status);
      if (search.trim()) query.set('search', search.trim());
      if (clientFilter) query.set('client', clientFilter);
      if (offset > 0) query.set('offset', String(offset));
      return get<{ requests: GatewayRequest[]; hasMore?: boolean; total?: number; offset?: number }>(`/api/requests?${query.toString()}`);
    },
    [status, search, clientFilter],
  );

  const load = useCallback(async () => {
    const seq = ++pageSeq.current;
    setLoading(true);
    try {
      const data = await fetchPage(0);
      // A newer filter or refresh has taken over: this answer is stale.
      if (seq !== pageSeq.current) return;
      setRequests(data.requests);
      setHasMore(Boolean(data.hasMore));
      setTotal(data.total ?? data.requests.length);
      nextOffsetRef.current = (data.offset ?? 0) + data.requests.length;
      setError(null);
    } catch (loadError) {
      if (seq !== pageSeq.current) return;
      // The rows already on screen stay: a failed request is not an empty log.
      setError(loadError instanceof Error ? loadError.message : 'Could not load requests');
      toast.push(loadError instanceof Error ? loadError.message : 'Could not load requests', 'error');
    } finally {
      if (seq === pageSeq.current) setLoading(false);
    }
  }, [fetchPage, toast]);

  const loadMore = useCallback(async () => {
    // The page this list belongs to; a filter change while it is in flight
    // invalidates the answer instead of appending rows from another filter.
    const seq = pageSeq.current;
    const offset = nextOffsetRef.current;
    setLoadingMore(true);
    try {
      const data = await fetchPage(offset);
      if (seq !== pageSeq.current) return;
      setRequests((current) => {
        const seen = new Set(current.map((request) => request.id));
        return [...current, ...data.requests.filter((request) => !seen.has(request.id))];
      });
      setHasMore(Boolean(data.hasMore));
      setTotal(data.total ?? total);
      // The offset the server actually consumed, not the number of rows on
      // screen: de-duplication must never make the next page skip records.
      nextOffsetRef.current = (data.offset ?? offset) + data.requests.length;
      setError(null);
    } catch (loadError) {
      if (seq !== pageSeq.current) return;
      setError(loadError instanceof Error ? loadError.message : 'Could not load more requests');
      toast.push(loadError instanceof Error ? loadError.message : 'Could not load more requests', 'error');
    } finally {
      if (seq === pageSeq.current) setLoadingMore(false);
    }
  }, [fetchPage, toast, total]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  const clearAll = async () => {
    if (!window.confirm('Delete every recorded request? Spend totals already charged to API keys are kept.')) return;
    try {
      await del('/api/requests');
      toast.push(t('Request log cleared.'), 'success');
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not clear the log', 'error');
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Observability"
        title={t('Requests')}
        description="Every proxied call, with the routing decision that produced it, token usage and estimated cost."
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => void load()} loading={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t('Refresh')}
            </Button>
            <Button size="sm" variant="danger" onClick={() => void clearAll()} disabled={requests.length === 0}>
              <Trash2 className="h-3.5 w-3.5" />
              {t('Clear log')}
            </Button>
          </>
        }
      />

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Tabs tabs={FILTERS} value={status} onChange={setStatus} />
          {clientFilter ? (
            <button
              onClick={clearClient}
              className="inline-flex items-center gap-1.5 rounded-lg border border-ember-500/40 bg-ember-500/10 px-2.5 py-1 text-[11.5px] text-ember-400 transition-colors hover:bg-ember-500/15"
              title="Show requests from every client"
            >
              client: {requests[0]?.clientName ?? clientFilter}
              <X className="h-3 w-3" />
            </button>
          ) : null}
        </div>
        <div className="relative sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-600" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('Filter')+' · '+[t('Model'),t('Provider'),'API',t('Client')].join(', ')}
            className="pl-9"
          />
        </div>
      </div>

      {error ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-[12px] text-rose-400">
          <span className="min-w-0 flex-1">
            {requests.length > 0 ? 'These records were loaded earlier and may be out of date — ' : ''}
            {error}
          </span>
          <Button size="sm" variant="subtle" onClick={() => void load()} loading={loading}>
            {t('Retry')}
          </Button>
        </div>
      ) : null}

      <Card>
        {loading && requests.length === 0 ? (
          <div className="flex h-40 items-center justify-center">
            <Spinner />
          </div>
        ) : requests.length === 0 && error ? (
          <EmptyState
            icon={<Activity className="h-5 w-5" />}
            title={t('Requests')+' · '+t('Unavailable')}
            description="The request log did not load, so this is not an empty log. Use Retry above."
          />
        ) : requests.length === 0 && total > 0 && filtered ? (
          <EmptyState
            icon={<Activity className="h-5 w-5" />}
            title={t('No matching requests')}
            description={`This gateway has recorded ${formatNumber(total)} request${total === 1 ? '' : 's'}, but none match this search or filter. Clear it to see the whole log.`}
            action={
              <Button size="sm" variant="secondary" onClick={clearFilters}>
                {t('Clear filters')}
              </Button>
            }
          />
        ) : requests.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-5 w-5" />}
            title={t('No requests yet')}
            description="Requests appear here as soon as a client calls /v1/chat/completions, /v1/messages or the playground."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-[12.5px]">
              <thead>
                <tr className="border-b border-line/70 text-[10.5px] uppercase tracking-[0.12em] text-slate-600">
                  <th className="px-4 py-2.5 font-medium">{t('Time')}</th>
                  <th className="px-3 py-2.5 font-medium">{t('Model')}</th>
                  <th className="px-3 py-2.5 font-medium">{t('Provider')}</th>
                  <th className="hidden px-3 py-2.5 font-medium lg:table-cell">{t('Client')}</th>
                  <th className="hidden px-3 py-2.5 font-medium xl:table-cell">{t('Key')}</th>
                  <th className="hidden px-3 py-2.5 text-right font-medium md:table-cell">{t('Tokens')}</th>
                  <th className="px-3 py-2.5 text-right font-medium">{t('Latency')}</th>
                  <th className="px-3 py-2.5 text-right font-medium">{t('Cost')}</th>
                  <th className="px-4 py-2.5 text-right font-medium">{t('Status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {requests.map((request) => (
                  <tr
                    key={request.id}
                    onClick={() => setSelected(request)}
                    className="cursor-pointer transition-colors hover:bg-ink/[0.025]"
                  >
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{formatDateTime(request.ts)}</td>
                    <td className="max-w-[200px] truncate px-3 py-2.5 font-mono text-[12px] text-slate-300">
                      {request.alias ? <span className="text-ember-400">{request.alias}</span> : request.model ?? '—'}
                      {request.alias && request.model ? <span className="ml-1.5 text-slate-600">→ {request.model}</span> : null}
                    </td>
                    <td className="px-3 py-2.5 text-slate-400">{request.providerName ?? '—'}</td>
                    <td className="hidden px-3 py-2.5 lg:table-cell">
                      {request.clientName ? (
                        <Link to={`/requests?client=${encodeURIComponent(request.clientId ?? '')}`} className="text-slate-300 hover:text-ember-400">
                          {request.clientName}
                        </Link>
                      ) : (
                        <span className="text-slate-600">{request.clientLabel ?? '—'}</span>
                      )}
                    </td>
                    <td className="hidden px-3 py-2.5 text-slate-500 xl:table-cell">{request.keyName ?? 'dashboard'}</td>
                    <td className="hidden px-3 py-2.5 text-right font-mono text-slate-500 md:table-cell">
                      {request.usageReported ? <>{formatNumber(request.promptTokens)}/{formatNumber(request.completionTokens)}</> : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-400">{formatMs(request.latencyMs)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-400">
                      {!request.usageReported ? '—' : request.unpriced ? <span className="text-amber-400/80">{t('Price unknown')}</span> : formatUsd(request.costUsd)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 text-[11.5px]',
                          request.status === 'success' ? 'text-mint-400' : 'text-rose-400',
                        )}
                      >
                        <StatusDot tone={request.status === 'success' ? 'success' : 'danger'} />
                        {request.status === 'success' ? 'ok' : request.httpStatus ?? 'error'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {requests.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-500">
          <span>
            {formatNumber(requests.length)} record{requests.length === 1 ? '' : 's'} shown
            {filtered ? ` of ${formatNumber(total)} matching` : ''}
            {hasMore ? ' · older records are available' : ' · end of the log'}
          </span>
          {hasMore ? (
            <Button size="sm" variant="secondary" onClick={() => void loadMore()} loading={loadingMore}>
              {t('Load older requests')}
            </Button>
          ) : null}
        </div>
      ) : null}

      <Drawer open={Boolean(selected)} onClose={() => setSelected(null)} title={selected ? selected.id : ''}>
        {selected ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={selected.status === 'success' ? 'success' : 'danger'}>{selected.status}</Badge>
              <Badge tone="neutral">{selected.endpoint}</Badge>
              {selected.stream ? <Badge tone="iris">streamed</Badge> : null}
              {selected.alias ? <Badge tone="accent">alias {selected.alias}</Badge> : null}
            </div>

            <div className="grid grid-cols-2 gap-3">
              {[
                { label: 'Model', value: selected.model ?? '—' },
                { label: 'Provider', value: selected.providerName ?? '—' },
                { label: 'Strategy', value: selected.strategy ?? '—' },
                { label: 'Client', value: selected.clientName ?? 'no client bound' },
                { label: 'Observed client', value: selected.clientLabel ?? '—' },
                { label: 'Prompt tokens', value: selected.usageReported ? formatNumber(selected.promptTokens) : t('Unavailable') },
                { label: 'Completion tokens', value: selected.usageReported ? formatNumber(selected.completionTokens) : t('Unavailable') },
                { label: 'Latency', value: formatMs(selected.latencyMs) },
                { label: 'Time to first token', value: selected.ttftMs ? formatMs(selected.ttftMs) : '—' },
                { label: 'Estimated cost', value: !selected.usageReported ? t('Unavailable') : selected.unpriced ? t('Price unknown') : formatUsd(selected.costUsd) },
                { label: 'API key', value: selected.keyName ?? 'dashboard' },
              ].map((item) => (
                <div key={item.label} className="rounded-lg border border-line bg-panel-2/60 px-3 py-2">
                  <div className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">{item.label}</div>
                  <div className="mt-0.5 truncate font-mono text-[12.5px] text-slate-200">{item.value}</div>
                </div>
              ))}
            </div>

            <div>
              <div className="mb-2 text-[12.5px] font-medium text-slate-300">{t('Routing attempts')}</div>
              {selected.attempts.length === 0 ? (
                <p className="text-[12px] text-slate-500">No attempts were recorded — the request failed before reaching a provider.</p>
              ) : (
                <ol className="space-y-2">
                  {selected.attempts.map((attempt, index) => (
                    <li key={index} className="flex items-start gap-3 rounded-lg border border-line bg-panel-2/60 px-3 py-2.5">
                      <span className="mt-0.5 font-mono text-[11px] text-slate-600">{index + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[12.5px]">
                          <span className="text-slate-300">{attempt.provider}</span>
                          <ArrowRight className="h-3 w-3 text-slate-600" />
                          <span className="font-mono text-slate-400">{attempt.model}</span>
                        </div>
                        <div className="mt-0.5 text-[11.5px] text-slate-500">
                          {attempt.skipped
                            ? `skipped — ${attempt.skipped}`
                            : attempt.ok
                              ? `succeeded in ${formatMs(attempt.latencyMs)}`
                              : `failed in ${formatMs(attempt.latencyMs)}${attempt.status ? ` (${attempt.status})` : ''}`}
                        </div>
                        {attempt.error ? <div className="mt-1 break-words font-mono text-[11px] text-rose-400">{attempt.error}</div> : null}
                      </div>
                      <StatusDot tone={attempt.ok ? 'success' : attempt.skipped ? 'warning' : 'danger'} />
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {selected.error ? (
              <div>
                <div className="mb-2 text-[12.5px] font-medium text-slate-300">{t('Error')}</div>
                <pre className="overflow-x-auto rounded-lg border border-rose-500/25 bg-rose-500/5 px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-rose-400">
                  {selected.error}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </>
  );
}
