import { db, nowMs } from './db.ts';
import { readRetentionDays } from './settings.ts';

/**
 * Request-history retention.
 *
 * Only the request log is pruned. Providers, models, routes, keys and the spend
 * already charged to a key are configuration and accounting, not history, and
 * are never deleted here — a pruned log must not silently restore a key's budget.
 */
export function pruneRequests(now = nowMs()): number {
  const days = readRetentionDays();
  if (days <= 0) return 0;
  const cutoff = now - days * 24 * 60 * 60 * 1000;
  const result = db.prepare('DELETE FROM requests WHERE ts < ?').run(cutoff);
  return result.changes;
}

/**
 * Sweep once an hour. The timer is unref'd so it never keeps the process alive,
 * and a failing sweep is logged rather than thrown into the request path.
 */
export function startRetentionSweep(log: (message: string, removed: number) => void): NodeJS.Timeout {
  const timer = setInterval(() => {
    try {
      const removed = pruneRequests();
      if (removed > 0) log('retention sweep removed expired request records', removed);
    } catch (error) {
      log(`retention sweep failed: ${error instanceof Error ? error.message : String(error)}`, 0);
    }
  }, 60 * 60 * 1000);
  timer.unref();
  return timer;
}
