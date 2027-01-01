import { locale } from '../../i18n/index.ts';
import { t, metric } from '../../i18n/index.ts';
import { Database, Download, HardDrive, Trash2 } from 'lucide-react';
import { Button, Card, CardHeader, EmptyState } from '../ui.tsx';
import { formatBytes, relativeTime } from '../../lib/format.ts';
import type { BackupEntry, SystemInfo } from '../../lib/types.ts';

import { useState } from 'react';
import { post } from '../../lib/api.ts';
import type { SettingsValues } from '../../lib/types.ts';
import { Input, Select } from '../ui.tsx';

export function StorageCard({
  settings, onSave, onRestore,
  info,
  backups,
  creating,
  deleting,
  onCreate,
  onDelete,
}: {
  settings: SettingsValues;
  onSave: (patch: Partial<SettingsValues>) => Promise<boolean>;
  onRestore: (settings: SettingsValues) => void;
  info: SystemInfo | null;
  backups: BackupEntry[];
  creating: boolean;
  deleting: string | null;
  onCreate: () => Promise<void>;
  onDelete: (name: string) => Promise<void>;
}) {
  const [target, setTarget] = useState('');
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const restore = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await post<{ settings: SettingsValues }>('/api/system/restore', {
        name: settings.pendingRestore ? '' : target, confirm: settings.pendingRestore ? '' : confirm, password,
      });
      onRestore(result.settings);
      setTarget('');
      setConfirm('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore request failed');
    } finally {
      setPassword('');
      setBusy(false);
    }
  };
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
        <div className="space-y-2 text-sm">
          <label>{t('Scheduled backups')}
            <Select value={settings.backupIntervalHours} onChange={e => void onSave({ backupIntervalHours: Number(e.target.value) })}>
              <option value={0}>{t('Disabled')}</option><option value={6}>{t('Every 6 hours')}</option>
              <option value={24}>{t('Daily')}</option><option value={168}>{t('Weekly')}</option>
            </Select>
          </label>
          <p>Runs while the gateway is open. Keeps seven scheduled copies. Manual and recovery copies stay until deleted.</p>
          <p>Last scheduled copy: {settings.lastScheduledBackup ? new Date(settings.lastScheduledBackup).toLocaleString(locale) : 'None'}</p>
          {settings.scheduledBackupError && <p role="alert">{settings.scheduledBackupError}</p>}
        </div>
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
            <span className="text-[12px] font-medium uppercase tracking-[0.1em] text-slate-500">{t('Backups')}</span>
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
                {metric('Backups',backups.length)} · {formatBytes(totalBackups)}
              </div>
            </div>
          )}
          <div className="mt-4 space-y-2 text-sm">
            <h3>{t('Restore on next start')}</h3>
            <p>Restores providers, routes, client registrations, MCP servers, settings and history.
              Your current administrator, API keys and spend stay in place. All sessions end.
              Restoring can re-enable earlier connections. A recovery copy is made first.</p>
            <p>Keep the local database and its authentication file together. Downloaded database files alone cannot be restored here.</p>
            {settings.restoreStatus && <p role="status">{settings.restoreStatus}</p>}
            {settings.pendingRestore ? <p>Pending: {settings.pendingRestore}</p> : (
              <Select aria-label="Backup to restore" value={target} onChange={e => { setTarget(e.target.value); setConfirm(''); }}>
                <option value="">{t('Choose local backup')}</option>
                {backups.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}
              </Select>
            )}
            {target && !settings.pendingRestore && <Input placeholder="Type the exact filename to confirm" value={confirm} onChange={e => setConfirm(e.target.value)} />}
            {(target || settings.pendingRestore) && <>
              <Input type="password" autoComplete="current-password" placeholder={t('Administrator')+' · '+t('Current password')} aria-label={t('Administrator')+' · '+t('Current password')} value={password} onChange={e => setPassword(e.target.value)} />
              <Button loading={busy} disabled={!password || (!settings.pendingRestore && target !== confirm)} onClick={() => void restore()}>
                {settings.pendingRestore ? t('Cancel pending restore') : t('Restore on next start')}
              </Button>
            </>}
            {error && <p role="alert">{error}</p>}
          </div>
        </div>
      </div>
    </Card>
  );
}
