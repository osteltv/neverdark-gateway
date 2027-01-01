import { t, locale, requestCount as formatRequests } from '../../i18n/index.ts';
import { useEffect, useState } from 'react';
import { EyeOff, Trash2 } from 'lucide-react';
import { Button, Card, CardHeader, Field, Input, Switch, useToast } from '../ui.tsx';
import { del } from '../../lib/api.ts';
import type { SettingsLimits, SettingsValues } from '../../lib/types.ts';

/**
 * Privacy controls. Both of these change what the gateway writes to disk:
 * "Record requests" stops new metadata rows being stored, and retention deletes
 * history older than the window. Message content is never stored either way.
 */
export function PrivacyCard({
  settings,
  limits,
  requestCount,
  onSave,
  onLogCleared,
}: {
  settings: SettingsValues;
  limits: SettingsLimits | null;
  requestCount: number;
  onSave: (patch: Partial<SettingsValues>) => Promise<boolean>;
  onLogCleared: () => void;
}) {
  const [days, setDays] = useState(String(settings.retentionDays));
  const [savingDays, setSavingDays] = useState(false);
  const [savingSwitch, setSavingSwitch] = useState(false);
  const [clearing, setClearing] = useState(false);
  const toast = useToast();

  useEffect(() => {
    setDays(String(settings.retentionDays));
  }, [settings.retentionDays]);

  const daysDirty = Number(days) !== settings.retentionDays;

  const toggleLogging = async (next: boolean) => {
    setSavingSwitch(true);
    await onSave({ requestLogging: next });
    setSavingSwitch(false);
  };

  const saveDays = async () => {
    setSavingDays(true);
    // Unsaved input survives a failed save so it can be corrected and retried.
    await onSave({ retentionDays: Number(days) });
    setSavingDays(false);
  };

  const clearLog = async () => {
    if (!window.confirm(t('Delete all requests? Spending recorded against keys will be kept.'))) return;
    setClearing(true);
    try {
      await del('/api/requests');
      toast.push({message:'Request log cleared.'}, 'success');
      onLogCleared();
    } catch (error) {
      toast.push({subject:'Clear log', message:'Error', cause:error}, 'error');
    } finally {
      setClearing(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title={t('Privacy and data')}
        subtitle={t('Record requests')+' · '+t('Retention')}
        action={<EyeOff className="h-4 w-4 text-slate-600" />}
      />
      <div className="space-y-4 px-5 py-4">
        <div className="flex items-start justify-between gap-4 rounded-xl border border-line px-4 py-3">
          <div className="min-w-0">
            <div className="text-[12.5px] text-slate-200">{t('Record requests')}</div>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-600">
              When off, no request metadata is written. Spend, request counts and budgets are still accounted, so nothing becomes
              unbudgeted. Prompt and completion text is never stored either way.
            </p>
          </div>
          <Switch checked={settings.requestLogging} onChange={(next) => void toggleLogging(next)} label={t('Record requests')} disabled={savingSwitch} />
        </div>

        <Field
          label={t('Retention')}
          hint={<>{t('0 keeps all history. Hourly cleanup removes only expired request records.')} {limits && <bdi>≤ {new Intl.NumberFormat(locale).format(limits.retentionMaxDays)} {t('Days')}</bdi>}</>}
        >
          <div className="flex gap-2">
            <Input type="number" min={0} max={limits?.retentionMaxDays ?? 3650} value={days} onChange={(event) => setDays(event.target.value)} className="max-w-[120px]" />
            <span className="self-center text-[12.5px] text-slate-500">{t('Days')}</span>
            <Button variant="secondary" onClick={() => void saveDays()} loading={savingDays} disabled={!daysDirty}>
              {t('Save')}
            </Button>
          </div>
        </Field>

        <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
          <Button variant="danger" onClick={() => void clearLog()} loading={clearing}>
            <Trash2 className="h-3.5 w-3.5" />
            {t('Clear log')}
          </Button>
          <span className="text-[11.5px] text-slate-600">{formatRequests(requestCount)}</span>
        </div>
      </div>
    </Card>
  );
}
