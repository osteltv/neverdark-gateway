import { t, locale, metric } from '../../i18n/index.ts';
import { useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { Button, Card, CardHeader, Field, Input, useToast } from '../ui.tsx';
import { post } from '../../lib/api.ts';
import type { SettingsLimits, SettingsValues } from '../../lib/types.ts';

export function SecurityCard({
  settings,
  limits,
  sessions,
  onSave,
  onSessionsChanged,
}: {
  settings: SettingsValues;
  limits: SettingsLimits | null;
  sessions: number;
  onSave: (patch: Partial<SettingsValues>) => Promise<boolean>;
  onSessionsChanged: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [ttl, setTtl] = useState(String(settings.sessionTtlHours));
  const [savingTtl, setSavingTtl] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const toast = useToast();

  const ttlDirty = Number(ttl) !== settings.sessionTtlHours;

  const changePassword = async () => {
    if (newPassword !== confirmPassword) {
      toast.push({message:'Passwords do not match.'}, 'error');
      return;
    }
    setSaving(true);
    try {
      await post('/api/auth/password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.push({message:'Password changed. All sessions ended.'}, 'success');
      setTimeout(() => window.location.reload(), 1200);
    } catch (error) {
      toast.push({subject:'Password', message:'Error', cause:error}, 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveTtl = async () => {
    setSavingTtl(true);
    // Unsaved input survives a failed save so it can be corrected and retried.
    await onSave({ sessionTtlHours: Number(ttl) });
    setSavingTtl(false);
  };

  const revokeOthers = async () => {
    setRevoking(true);
    try {
      const result = await post<{ revoked: number }>('/api/auth/sessions/revoke-others');
      toast.push({message:'Sessions ended',count:result.revoked},'success');
      onSessionsChanged();
    } catch (error) {
      toast.push({subject:'Sign out other sessions', message:'Error', cause:error}, 'error');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title={t('Security and access')}
        subtitle={[t('Administrator'),t('Password'),t('Session duration')].join(' · ')}
        action={<ShieldCheck className="h-4 w-4 text-slate-600" />}
      />
      <div className="space-y-4 px-5 py-4">
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.1em] text-slate-500">
            <KeyRound className="h-3.5 w-3.5" />
            {t('Administrator')} · {t('Password')}
          </div>
          <Field label={t('Current password')}>
            <Input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" />
          </Field>
          <Field label={t('New password')} hint={t('At least 10 characters.')+' '+t('Resetting signs out everyone.')}>
            <Input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" />
          </Field>
          <Field label={t('Confirm password')}>
            <Input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" />
          </Field>
          <Button variant="secondary" onClick={() => void changePassword()} loading={saving} disabled={!currentPassword || newPassword.length < 10}>
            {t('Update password')}
          </Button>
        </div>

        <div className="space-y-3 border-t border-line/70 pt-4">
          <Field
            label={t('Session duration')}
            hint={<>{t('Only new sessions use this duration.')} {limits && <bdi>{new Intl.NumberFormat(locale).format(limits.sessionTtlMinHours)}–{new Intl.NumberFormat(locale).format(limits.sessionTtlMaxHours)} {t('Hours')}</bdi>}</>}
          >
            <div className="flex gap-2">
              <Input
                type="number"
                min={limits?.sessionTtlMinHours ?? 1}
                max={limits?.sessionTtlMaxHours ?? 720}
                value={ttl}
                onChange={(event) => setTtl(event.target.value)}
                className="max-w-[120px]"
              />
              <span className="self-center text-[12.5px] text-slate-500">{t('Hours')}</span>
              <Button variant="secondary" onClick={() => void saveTtl()} loading={savingTtl} disabled={!ttlDirty}>
                {t('Save')}
              </Button>
            </div>
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-4 py-3">
            <div>
              <div className="text-[12.5px] text-slate-300">{metric('Active sessions',sessions)}</div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void revokeOthers()} loading={revoking} disabled={sessions <= 1}>
              {t('Sign out other sessions')}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
