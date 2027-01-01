import { t } from '../../i18n/index.ts';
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
      toast.push('The new passwords do not match.', 'error');
      return;
    }
    setSaving(true);
    try {
      await post('/api/auth/password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.push('Password changed. All sessions were signed out.', 'success');
      setTimeout(() => window.location.reload(), 1200);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not change password', 'error');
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
      toast.push(
        result.revoked > 0 ? `Signed out ${result.revoked} other session${result.revoked === 1 ? '' : 's'}.` : 'No other sessions were active.',
        'success',
      );
      onSessionsChanged();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not sign out other sessions', 'error');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Security"
        subtitle="Administrator credentials and how long a signed-in session lasts."
        action={<ShieldCheck className="h-4 w-4 text-slate-600" />}
      />
      <div className="space-y-4 px-5 py-4">
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.1em] text-slate-500">
            <KeyRound className="h-3.5 w-3.5" />
            Administrator password
          </div>
          <Field label="Current password">
            <Input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="New password" hint="At least 10 characters. Changing it signs out every session.">
            <Input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" />
          </Field>
          <Field label="Confirm new password">
            <Input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" />
          </Field>
          <Button variant="secondary" onClick={() => void changePassword()} loading={saving} disabled={!currentPassword || newPassword.length < 10}>
            Update password
          </Button>
        </div>

        <div className="space-y-3 border-t border-line/70 pt-4">
          <Field
            label="Session lifetime"
            hint={`Applies to sessions created from now on; existing sessions keep their expiry. ${limits ? `${limits.sessionTtlMinHours}–${limits.sessionTtlMaxHours} hours.` : ''}`}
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
              <span className="self-center text-[12.5px] text-slate-500">hours</span>
              <Button variant="secondary" onClick={() => void saveTtl()} loading={savingTtl} disabled={!ttlDirty}>
                {t('Save')}
              </Button>
            </div>
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-4 py-3">
            <div>
              <div className="text-[12.5px] text-slate-300">{sessions} active session{sessions === 1 ? '' : 's'}</div>
              <div className="text-[11.5px] text-slate-600">Sign out every session except this one.</div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void revokeOthers()} loading={revoking} disabled={sessions <= 1}>
              Sign out others
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
