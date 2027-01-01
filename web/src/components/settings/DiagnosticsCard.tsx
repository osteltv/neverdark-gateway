import { t, metric, requestCount } from '../../i18n/index.ts';
import { Activity, AlertTriangle, RefreshCw, ShieldAlert } from 'lucide-react';
import { Badge, Button, Card, CardHeader, CopyButton, EmptyState } from '../ui.tsx';
import { formatBytes, formatDateTime, formatDuration, relativeTime } from '../../lib/format.ts';
import type { Diagnostics } from '../../lib/types.ts';

/**
 * Diagnostics.
 *
 * Read-only, and built from the same state the gateway runs on: nothing here is
 * a synthetic health indicator. It is what to attach when something goes wrong.
 */
export function DiagnosticsCard({
  diagnostics,
  loading,
  error = null,
  onRefresh,
}: {
  diagnostics: Diagnostics | null;
  loading: boolean;
  /** Set when the last diagnostics request failed, so an empty panel is never mistaken for a healthy instance. */
  error?: string | null;
  onRefresh: () => void;
}) {
  const openCircuits = diagnostics?.circuits.filter((circuit) => circuit.state !== 'closed') ?? [];
  const report = diagnostics
    ? JSON.stringify(
        {
          version: diagnostics.version,
          node: diagnostics.node,
          platform: diagnostics.platform,
          uptimeMs: diagnostics.uptimeMs,
          startedAt: diagnostics.startedAt,
          counts: diagnostics.counts,
          database: { bytes: diagnostics.database.bytes, walBytes: diagnostics.database.walBytes },
          backups: diagnostics.backups,
          circuits: diagnostics.circuits.map(({ target, state, failures, openUntil }) => ({ target, state, failures, openUntil })),
          recentErrors: diagnostics.recentErrors.map(({ ts, endpoint, httpStatus }) => ({ ts, endpoint, httpStatus })),
          settings: { requestLogging: diagnostics.settings.requestLogging },
        },
        null,
        2,
      )
    : '';

  return (
    <Card>
      <CardHeader
        title={t('Diagnostics')}
        subtitle={t('System') + ' · ' + t('Errors')}
        action={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={onRefresh} loading={loading} aria-label={t('Refresh') + ' · ' + t('Diagnostics')}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
            {diagnostics ? <CopyButton value={report} label={t('Copy') + ' · ' + t('Diagnostics')} /> : null}
          </div>
        }
      />
      <div className="space-y-4 px-5 py-4">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line/40 text-center sm:grid-cols-4">
          {[
            { label: t('Installed version'), value: diagnostics ? `v${diagnostics.version}` : '—' },
            { label: 'Node.js', value: diagnostics?.node ?? '—' },
            { label: t('Uptime'), value: diagnostics ? formatDuration(diagnostics.uptimeMs) : '—' },
            { label: t('Data'), value: diagnostics ? formatBytes(diagnostics.database.bytes + diagnostics.database.walBytes) : '—' },
          ].map((stat) => (
            <div key={stat.label} className="bg-panel px-2 py-2.5">
              <div className="truncate font-mono text-[12.5px] text-slate-200">{stat.value}</div>
              <div className="text-[10px] uppercase tracking-[0.1em] text-slate-600">{stat.label}</div>
            </div>
          ))}
        </div>

        <div className="space-y-1 text-[11.5px] text-slate-600">
          <div>{t('Start')} · {diagnostics ? formatDateTime(diagnostics.startedAt) : '—'}</div>
          <div>
            {metric('Active sessions',diagnostics?.counts.sessions ?? 0)} ·{' '}
            {requestCount(diagnostics?.counts.requests ?? 0)} · {metric('Backups',diagnostics?.backups.count ?? 0)}
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.1em] text-slate-500">
            <Activity className="h-3.5 w-3.5" />
            {t('Provider health')}
          </div>
          {!diagnostics ? (
            <p className="text-[12px] text-slate-600">
              {error ? t('Loading failed') : t('Loading')}
            </p>
          ) : openCircuits.length === 0 ? (
            <p className="text-[12px] text-slate-600">{metric('Circuit open', 0)}</p>
          ) : (
            <div className="space-y-1.5">
              {openCircuits.map((circuit) => (
                <div key={circuit.target} className="flex items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2">
                  <span className="truncate font-mono text-[11.5px] text-amber-400">{circuit.target}</span>
                  <Badge tone="warning">{circuit.state}</Badge>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="mb-1.5 flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.1em] text-slate-500">
            <ShieldAlert className="h-3.5 w-3.5" />
            {t('Recent requests')} · {t('Failed')}
          </div>
          {error ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-[12px] text-rose-400">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1">{t('Diagnostics')} · {t('Loading failed')}</span>
              <Button size="sm" variant="subtle" onClick={onRefresh} loading={loading}>
                {t('Retry')}
              </Button>
            </div>
          ) : !diagnostics ? (
            <div className="rounded-xl border border-line">
              <EmptyState title={t('Diagnostics') + ' · ' + t('Unavailable')} description={t('Refresh')} />
            </div>
          ) : diagnostics.recentErrors.length === 0 ? (
            <div className="rounded-xl border border-line">
              <EmptyState title={metric('Failed', 0)} description={t('Recent requests')} />
            </div>
          ) : (
            <div className="divide-y divide-line/60 rounded-xl border border-line">
              {diagnostics.recentErrors.slice(0, 6).map((entry, index) => (
                <div key={`${entry.ts}-${index}`} className="px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11.5px] text-slate-300">
                      {entry.endpoint} · {entry.model ?? '—'}
                    </span>
                    <span className="shrink-0 text-[11px] text-slate-600">{relativeTime(entry.ts)}</span>
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-[11.5px] text-rose-400">
                    {entry.httpStatus ? `${entry.httpStatus} · ` : ''}
                    {entry.httpStatus === 401 || entry.httpStatus === 403 ? t('Check the key and base URL.') : entry.httpStatus === 402 ? t('Budget reached') : entry.httpStatus === 429 ? t('Usage and limits') : entry.httpStatus === 504 ? t('Timed out') : t('Failed')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
