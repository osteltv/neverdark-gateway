import { Database, Download, HardDrive, Trash2 } from 'lucide-react';
import { Button, Card, CardHeader, EmptyState } from '../ui.tsx';
import { formatBytes, relativeTime } from '../../lib/format.ts';
import type { BackupEntry, SystemInfo } from '../../lib/types.ts';

/**
 * Storage and backups.
 *
 * Backups are real copies of the SQLite file taken through the database's online
 * backup API. Restoration is deliberately not a button: it means stopping the
 * gateway and replacing the file, which is documented here instead of being
 * simulated by a control that could lose writes.
 */
export function StorageCard({
  info,
  backups,
  creating,
  deleting,
  onCreate,
  onDelete,
}: {
  info: SystemInfo | null;
  backups: BackupEntry[];
  creating: boolean;
  deleting: string | null;
  onCreate: () => Promise<void>;
  onDelete: (name: string) => Promise<void>;
}) {
  const runtime = info?.runtime;
  const totalBackups = backups.reduce((sum, entry) => sum + entry.bytes, 0);

  return (
    <Card>
      <CardHeader
        title="Storage"
        subtitle="The local database and the copies you can take of it."
        action={<HardDrive className="h-4 w-4 text-slate-600" />}
      />
      <div className="space-y-4 px-5 py-4">
        <div className="divide-y divide-line/60 rounded-xl border border-line">
          <div className="flex items-start gap-3 px-4 py-3">
            <Database className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" />
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-[0.1em] text-slate-600">Database file</div>
              <div className="break-all font-mono text-[11.5px] text-slate-300">{runtime?.dbPath ?? '—'}</div>
              <div className="mt-0.5 text-[11.5px] text-slate-600">
                {runtime ? `${formatBytes(runtime.dbBytes)} database · ${formatBytes(runtime.walBytes)} write-ahead log` : '—'}
              </div>
            </div>
          </div>
          <div className="flex items-start gap-3 px-4 py-3">
            <HardDrive className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" />
            <div className="min-w-0">
              <div className="text-[11px] uppercase tracking-[0.1em] text-slate-600">Data directory</div>
              <div className="break-all font-mono text-[11.5px] text-slate-300">{runtime?.dataDir ?? '—'}</div>
              <div className="mt-0.5 text-[11.5px] text-slate-600">
                Move it with NDG_DATA_DIR. The master key lives here too — without it, stored provider keys cannot be decrypted.
              </div>
            </div>
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12px] font-medium uppercase tracking-[0.1em] text-slate-500">Backups</span>
            <Button size="sm" variant="secondary" onClick={() => void onCreate()} loading={creating}>
              Create backup
            </Button>
          </div>
          {backups.length === 0 ? (
            <div className="rounded-xl border border-line">
              <EmptyState title="No backups yet" description="A backup is a consistent copy of the database you can keep anywhere." />
            </div>
          ) : (
            <div className="divide-y divide-line/60 rounded-xl border border-line">
              {backups.map((entry) => (
                <div key={entry.name} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-[11.5px] text-slate-300">{entry.name}</div>
                    <div className="text-[11px] text-slate-600">
                      {formatBytes(entry.bytes)} · {relativeTime(entry.createdAt)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <a
                      href={`/api/system/backups/${encodeURIComponent(entry.name)}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-ink/5 px-2.5 text-[12px] text-slate-200 transition-colors hover:bg-ink/10"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </a>
                    <Button size="sm" variant="ghost" onClick={() => void onDelete(entry.name)} loading={deleting === entry.name} aria-label={`Delete ${entry.name}`}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
              <div className="px-4 py-2 text-[11px] text-slate-600">
                {backups.length} file{backups.length === 1 ? '' : 's'} · {formatBytes(totalBackups)} in total
              </div>
            </div>
          )}
          <p className="mt-2 text-[11.5px] leading-relaxed text-slate-600">
            To restore: stop the gateway, copy a backup over the database file, and start it again. Restoring from here is not
            offered because replacing a live database could discard writes made in the meantime.
          </p>
        </div>
      </div>
    </Card>
  );
}
