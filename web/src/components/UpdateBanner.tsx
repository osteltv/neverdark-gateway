import { t, locale } from '../i18n/index.ts';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpCircle, X } from 'lucide-react';
import { get } from '../lib/api.ts';
import { displayStatus, type UpdateStatus } from '../lib/update-types.ts';

/**
 * The update notification.
 *
 * It appears only when the gateway itself reports a verified, newer, compatible
 * version — never from a client-side guess, and never for a feed that could not
 * be verified. It is dismissible for this session and points at the update card,
 * where the download is an explicit action.
 */
export function UpdateBanner() {
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let pending = false;
    let timer: number;
    let revision = 0;
    const accept = (event: Event) => {
      revision++;
      setUnreachable(false);
      setUpdate((event as CustomEvent<UpdateStatus>).detail);
    };
    window.addEventListener('ndg:update-status', accept);
    const refresh = async () => {
      if (pending || document.hidden) return;
      window.clearTimeout(timer);
      pending = true;
      const started = revision;
      let delay = 5000;
      try {
        const result = await get<{ update: UpdateStatus }>('/api/system/updates');
        if (!cancelled && revision === started) {
          setUnreachable(false);
          setUpdate(displayStatus(result.update));
        }
        if (result.update.state === 'checking') delay = 750;
        else if (!result.update.autoCheck) delay = 30000;
      } catch {
        if (!cancelled && revision === started) {
          setUpdate(null);
          setUnreachable(true);
        }
      } finally {
        pending = false;
        if (!cancelled) timer = window.setTimeout(refresh, delay);
      }
    };
    // Read cached local status only. Checking the remote feed remains opt-in.
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('ndg:update-status', accept);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  if (unreachable) return (
    <div role="status" className="mb-4 text-sm text-amber-400">
      {locale==='en' ? 'Update status unavailable. Retrying automatically.' : t('Update server unavailable')} <Link className="underline" to="/settings?section=system">{t('Update settings')}</Link>
    </div>
  );
  if (!update) return null;
  const available = update.state === 'available' ? update.available : null;
  const failure = update.state === 'failed' || update.state === 'unavailable';
  const checking = update.state === 'checking';
  if (!available && !failure && !checking) return null;
  const notice = available?.version ?? [update.state, update.lastCheckedAt, update.error?.code].join(':');
  if (dismissed === notice) return null;

  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-ember-500/30 bg-ember-500/10 px-4 py-2.5 text-[12px] text-ember-400"
    >
      <ArrowUpCircle className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">
        {available
          ? <>{t('Update available')} · Neverdark Gateway <bdi>{update.installedVersion}</bdi> → <bdi>{available.version}</bdi></>
          : checking ? t('Checking for updates')+'…' : update.error?.message || t('Update failed')}
      </span>
      <Link to="/settings?section=system" className="rounded-md border border-ember-500/40 px-2 py-1 font-medium hover:bg-ember-500/15">
        {available ? t('View update') : t('Update settings')}
      </Link>
      <button
        type="button"
        aria-label="Dismiss the update notification"
        className="text-ember-400/70 hover:text-ember-400"
        onClick={() => setDismissed(notice)}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
