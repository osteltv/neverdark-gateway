import { locale } from '../../i18n/index.ts';
import { t } from '../../i18n/index.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { Badge, Button, Card, CardHeader, ProgressBar, Spinner, Switch, useToast } from '../ui.tsx';
import { get, post } from '../../lib/api.ts';
import { formatBytes, relativeTime } from '../../lib/format.ts';
import type { SettingsValues } from '../../lib/types.ts';
import { displayStatus, type UpdateState, type UpdateStatus } from '../../lib/update-types.ts';

/**
 * Version and updates.
 *
 * Everything shown here comes from the gateway: the installed version, the
 * version the signed manifest names, the bytes the download actually received
 * and the stage the update is really in. Nothing advances on a timer. Checking
 * is a separate action from downloading, and downloading is a separate action
 * from installing.
 */

const STAGE_LABEL: Record<UpdateState, import('../../i18n/messages.ts').Message> = {
  idle: 'Not checked yet',
  checking: 'Checking for updates',
  'up-to-date': 'Up to date',
  available: 'Update available',
  downloading: 'Downloading',
  downloaded: 'Download complete',
  verifying: 'Verifying the downloaded file',
  preparing: 'Preparing installation',
  installing: 'Installing',
  restarting: 'Restarting the application',
  updated: 'Successfully updated',
  failed: 'Update failed',
  unavailable: 'Update server unavailable',
  'not-configured': 'Updates cannot be verified',
};

/** The stages an update passes through, in order, for the tracker. */
const STAGES: { id: UpdateState; label: string }[] = [
  { id: 'checking', label: 'Checking for updates' },
  { id: 'available', label: 'Update available' },
  { id: 'downloading', label: 'Downloading the installer' },
  { id: 'downloaded', label: 'Download complete' },
  { id: 'verifying', label: 'Verifying the signed checksum' },
  { id: 'preparing', label: 'Preparing installation' },
  { id: 'installing', label: 'Installing' },
  { id: 'restarting', label: 'Restarting the application' },
  { id: 'updated', label: 'Successfully updated' },
];

const STAGE_ORDER: UpdateState[] = STAGES.map((stage) => stage.id);

const IN_FLIGHT: UpdateState[] = ['checking', 'downloading', 'verifying', 'preparing', 'installing'];

function stageIndex(state: UpdateState): number {
  return STAGE_ORDER.indexOf(state);
}

export function UpdateCard({
  settings,
  onSave,
  onStatusChange,
}: {
  settings: SettingsValues;
  onSave: (values: Partial<SettingsValues>) => Promise<boolean>;
  /** Lets the shell's notification reflect a check made here. */
  onStatusChange?: (status: UpdateStatus) => void;
}) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const timer = useRef<number | null>(null);
  // Set when the operator chose "Download and Install", so the install step
  // follows the download they asked for — and never runs without that choice.
  const installWhenReady = useRef<string | null>(null);
  const revision = useRef(0);
  const reading = useRef(false);
  const changing = useRef(false);

  const apply = useCallback(
    (next: UpdateStatus) => {
      setStatus(next);
      window.dispatchEvent(new CustomEvent('ndg:update-status', { detail: next }));
      onStatusChange?.(next);
    },
    [onStatusChange],
  );

  const refresh = useCallback(async () => {
    if (reading.current || changing.current) return;
    reading.current = true;
    const start = revision.current;
    try {
      const result = await get<{ update: UpdateStatus }>('/api/system/updates');
      if (start !== revision.current) return;
      apply(displayStatus(result.update));
      setLoadError(null);
    } catch (error) {
      if (start !== revision.current) return;
      installWhenReady.current = null;
      setLoadError(error instanceof Error ? error.message : 'Could not read the update status');
    } finally {
      reading.current = false;
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A delayed startup check may begin after Settings has already opened.
  // Read status only. Never start a check or infer consent from a banner event.
  useEffect(() => {
    const active = status && IN_FLIGHT.includes(status.state);
    const readVisible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener('visibilitychange', readVisible);
    timer.current = window.setInterval(readVisible, active ? 700 : status?.autoCheck ? 5000 : 30000);
    return () => {
      document.removeEventListener('visibilitychange', readVisible);
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
    };
  }, [status, refresh]);

  const call = async (path: string, offer?:UpdateStatus['available']): Promise<UpdateStatus | null> => {
    if (changing.current) return null;
    changing.current = true;
    revision.current++;
    installWhenReady.current = null;
    setBusy(true);
    try {
      const result = await post<{ update: UpdateStatus }>(path, offer ? {version:offer.version,sha256:offer.sha256} : undefined);
      setLoadError(null);
      const next = displayStatus(result.update);
      apply(next);
      return next;
    } catch (error) {
      toast.push({subject:'Version and updates', message:'Update failed', cause:error}, 'error');
      changing.current = false;
      await refresh();
      return null;
    } finally {
      changing.current = false;
      setBusy(false);
    }
  };

  const checkNow = async () => {
    const next = await call('/api/system/updates/check');
    if (next?.state === 'up-to-date') toast.push({message:'Up to date'}, 'success');
    if (next?.state === 'available' && next.available) toast.push({name:next.available.version,message:'Update available'}, 'info');
  };

  /**
   * The operator's single explicit action: download the verified installer and,
   * once it is on disk and verified, install it. The download runs on the
   * gateway and is followed by polling, so the progress shown is the real one.
   */
  const downloadAndInstall = async () => {
    const offer = status?.available;
    if (!offer) return;
    const started = await call('/api/system/updates/download',offer);
    if (started?.canInstall && started.available?.version===offer.version && started.available.sha256===offer.sha256 &&
        ['downloading','verifying','downloaded'].includes(started.state)) {
      installWhenReady.current = offer.version + '/' + offer.sha256;
    }
  };

  // A manual download or a recovered artifact never inherits an earlier install action.
  useEffect(() => {
    if (!status || !installWhenReady.current) return;
    const offer = status.available;
    if (!status.canInstall || !offer || installWhenReady.current !== offer.version + '/' + offer.sha256 ||
        !['downloading','verifying','downloaded'].includes(status.state)) {
      installWhenReady.current = null;
      return;
    }
    if (status.state==='downloaded') void call('/api/system/updates/install',offer);
  }, [status]);

  const available = status?.available ?? null;
  const progress = status?.progress ?? null;
  const state = status?.state ?? 'idle';
  const currentStage = stageIndex(state);
  const showStages = currentStage >= 0 || state === 'failed';

  return (
    <Card>
      <CardHeader
        title={t('Version and updates')}
        subtitle="The build you are running, and how a newer one is discovered, downloaded and installed."
        action={
          <div className="flex items-center gap-2">
            <Badge tone="neutral">{status ? `v${status.installedVersion}` : '—'}</Badge>
            {status?.testFeed ? <Badge tone="warning">Test feed</Badge> : null}
            {loading ? <Spinner /> : null}
          </div>
        }
      />
      <div className="space-y-4 px-5 py-4">
        {loadError ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-400">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">{t('Update status unavailable. Retrying automatically.')}</span>
            <Button size="sm" variant="subtle" onClick={() => void refresh()} loading={loading}>
              {t('Retry')}
            </Button>
          </div>
        ) : null}

        {status ? (
          <>
            <div className="grid gap-x-6 gap-y-2 text-[12px] leading-relaxed sm:grid-cols-2">
              <Fact label={t('Installed version')} value={`v${status.installedVersion}`} mono />
              <Fact label={t('Available version')} value={available ? `v${available.version}` : state === 'up-to-date' ? t('Up to date') : '—'} mono />
              <Fact label={t('Status')} value={t(STAGE_LABEL[state])} />
              <Fact
                label={t('Last checked')}
                value={status.lastCheckedAt ? relativeTime(status.lastCheckedAt) : t('Never')}
              />
              {available?.releasedAt ? <Fact label="Released" value={relativeTime(Date.parse(available.releasedAt))} /> : null}
              {available?.size ? <Fact label="Installer size" value={formatBytes(available.size)} mono /> : null}
              <Fact
                label="Update signing key"
                value={
                  status.trustKeyConfigured
                    ? `Configured · ${status.trustKeyFingerprint ?? 'unknown'}`
                    : 'No signing key configured in this build'
                }
              />
              <Fact label="Platform" value={status.platform} mono />
            </div>

            {state === 'not-configured' ? (
              <div className="flex gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[12px] leading-relaxed text-amber-400">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  This build has no update signing key, so it will not trust any update manifest. Updates stay disabled until the
                  public half of the signing key is included in the build. Nothing has been downloaded.
                </span>
              </div>
            ) : null}

            {available ? (
              <div className="rounded-lg border border-line/70 bg-ink/[0.02] px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                  <span className="font-medium text-ink">Version {available.version} is available</span>
                  <Badge tone="accent">Signed</Badge>
                  <Badge tone="neutral">SHA-256 {available.sha256.slice(0, 12)}…</Badge>
                </div>
                {available.notes ? <p className="mt-1 text-[12px] leading-relaxed text-slate-500">{available.notes}</p> : null}
                <p className="mt-1 text-[11.5px] leading-relaxed text-slate-600">
                  This update can be applied over {available.minimumVersion} or newer. Your database, encryption key, administrator
                  account, providers, keys, routes and history stay where they are — they are never part of the installer.
                </p>
              </div>
            ) : null}

            {state === 'downloading' || state === 'verifying' || state === 'preparing' || state === 'installing' || state === 'restarting' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-ink">{t(STAGE_LABEL[state])}</span>
                  {progress && progress.percent !== null ? (
                    <span className="font-mono text-slate-400">{progress.percent.toLocaleString(locale, {minimumFractionDigits:1, maximumFractionDigits:1})}%</span>
                  ) : (
                    <span className="text-slate-500">size unknown</span>
                  )}
                </div>
                {progress && progress.percent !== null ? (
                  <ProgressBar value={progress.percent / 100} />
                ) : (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink/8">
                    <div className="h-full w-1/3 animate-pulse rounded-full bg-ember-500" />
                  </div>
                )}
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-slate-500">
                  {progress ? (
                    <>
                      <span className="font-mono">
                        {formatBytes(progress.receivedBytes)}
                        {progress.totalBytes ? ` of ${formatBytes(progress.totalBytes)}` : ''}
                      </span>
                      {progress.bytesPerSecond ? (
                        <span className="font-mono">{formatBytes(progress.bytesPerSecond)}/s</span>
                      ) : null}
                    </>
                  ) : null}
                  {state === 'verifying' ? <span>Checking the SHA-256 against the signed manifest…</span> : null}
                  {state === 'installing' || state === 'restarting' ? (
                    <span>The application closes and the installer takes over; it shows its own progress.</span>
                  ) : null}
                </div>
              </div>
            ) : null}

            {showStages ? (
              <ol className="space-y-1.5 border-t border-line/70 pt-3">
                {STAGES.map((stage, index) => {
                  const reached = currentStage >= index && state !== 'failed';
                  const active = currentStage === index && IN_FLIGHT.includes(state);
                  const failed = state === 'failed' && index === Math.max(0, currentStage);
                  return (
                    <li key={stage.id} className="flex items-center gap-2 text-[12px]">
                      {failed ? (
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                      ) : reached ? (
                        <CheckCircle2 className={active ? 'h-3.5 w-3.5 shrink-0 text-ember-400' : 'h-3.5 w-3.5 shrink-0 text-mint-400'} />
                      ) : (
                        <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-line" />
                      )}
                      <span className={reached || failed ? 'text-slate-300' : 'text-slate-600'}>{locale==='en' ? stage.label : t(STAGE_LABEL[stage.id])}</span>
                      {active ? <Spinner className="h-3 w-3" /> : null}
                    </li>
                  );
                })}
              </ol>
            ) : null}

            {state === 'updated' && status.confirmed ? (
              <div className="flex gap-2 rounded-lg border border-mint-500/30 bg-mint-500/10 px-3 py-2 text-[12px] leading-relaxed text-mint-400">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Updated and confirmed: this application restarted on version {status.confirmed.version} on{' '}
                  {new Date(status.confirmed.at).toLocaleString(locale)}.
                </span>
              </div>
            ) : null}

            {status.error && state !== 'not-configured' ? (
              <div className="flex gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] leading-relaxed text-rose-400">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {t('Update failed')}
                  {status.error.code === 'download_cancelled' ? ' · ' + t('Update available') : ''}
                </span>
              </div>
            ) : null}

            {state === 'downloaded' && status.downloadPath && !status.canInstall ? (
              <div className="flex gap-2 rounded-lg border border-line/70 bg-ink/[0.02] px-3 py-2 text-[12px] leading-relaxed text-slate-500">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mint-400" />
                <span>
                  Verified and kept at <span className="font-mono text-[11.5px] text-slate-400">{status.downloadPath}</span>. Installing
                  from inside the interface needs the Neverdark Gateway desktop application; this gateway was started from a terminal or a
                  browser.
                </span>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-3">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void checkNow()}
                loading={busy || state === 'checking'}
                disabled={IN_FLIGHT.includes(state) && state !== 'checking'}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t('Check for updates')}
              </Button>

              {available && state === 'available' ? (
                <Button variant="primary" size="sm" onClick={() => void downloadAndInstall()} loading={busy}>
                  <Download className="h-3.5 w-3.5" />
                  {status.canInstall ? t('Download and Install') : t('Download installer')}
                </Button>
              ) : null}

              {state === 'downloaded' && status.canInstall && available && !installWhenReady.current ? (
                <Button variant="primary" size="sm" loading={busy} onClick={() => void call('/api/system/updates/install',available)}>
                  {t('Install verified update')}
                </Button>
              ) : null}

              {state === 'downloading' ? (
                <Button variant="secondary" size="sm" onClick={() => void call('/api/system/updates/cancel')}>
                  {t('Cancel download')}
                </Button>
              ) : null}

              {state === 'failed' || state === 'unavailable' ? (
                <Button variant="subtle" size="sm" onClick={() => void checkNow()} loading={busy}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t('Retry')}
                </Button>
              ) : null}
            </div>

            <div className="flex items-start justify-between gap-4 border-t border-line/70 pt-3">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-ink">{t('Check for updates automatically')}</div>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500">
                  Off by default. When on, the gateway asks the release feed once a day and on startup, and shows a notification when a
                  newer signed version exists. It never downloads or installs anything on its own.
                </p>
              </div>
              <Switch
                checked={settings.updateAutoCheck}
                onChange={(value) => void onSave({ updateAutoCheck: value })}
                label={t('Check for updates automatically')}
              />
            </div>

            <p className="text-[11px] leading-relaxed text-slate-600">
              Updates come from a signed manifest at{' '}
              <span className="font-mono break-all text-[10.5px] text-slate-500">{status.feedUrl}</span>. The signature and the
              installer's SHA-256 are checked before anything is run; an unsigned, tampered or incomplete download is discarded.
            </p>
          </>
        ) : loading ? (
          <div className="flex h-24 items-center justify-center">
            <Spinner />
          </div>
        ) : null}
      </div>
    </Card>
  );
}

function Fact({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 sm:justify-start sm:gap-2">
      <span className="shrink-0 text-slate-600">{label}</span>
      <span className={mono ? 'truncate font-mono text-[11.5px] text-slate-300' : 'truncate text-slate-300'}>{value}</span>
    </div>
  );
}
