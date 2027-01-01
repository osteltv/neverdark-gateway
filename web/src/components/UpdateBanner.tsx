import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpCircle, X } from 'lucide-react';
import { get } from '../lib/api.ts';
import type { UpdateStatus } from '../lib/update-types.ts';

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
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await get<{ update: UpdateStatus }>('/api/system/updates');
        if (!cancelled) setUpdate(result.update);
      } catch {
        // No notification is the correct outcome when the status cannot be read.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (dismissed || !update || update.state !== 'available' || !update.available) return null;

  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-ember-500/30 bg-ember-500/10 px-4 py-2.5 text-[12px] text-ember-400"
    >
      <ArrowUpCircle className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">
        Version {update.available.version} of Neverdark Gateway is available — you are running {update.installedVersion}.
      </span>
      <Link to="/settings?section=system" className="rounded-md border border-ember-500/40 px-2 py-1 font-medium hover:bg-ember-500/15">
        View update
      </Link>
      <button
        type="button"
        aria-label="Dismiss the update notification"
        className="text-ember-400/70 hover:text-ember-400"
        onClick={() => setDismissed(true)}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
