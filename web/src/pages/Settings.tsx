import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../components/Shell.tsx';
import { Spinner, useToast } from '../components/ui.tsx';
import { del, get, patch as patchApi, post } from '../lib/api.ts';
import type { BackupEntry, Diagnostics, SettingsLimits, SettingsValues, SystemInfo } from '../lib/types.ts';
import { AppearanceCard } from '../components/settings/AppearanceCard.tsx';
import { GatewayCard } from '../components/settings/GatewayCard.tsx';
import { SecurityCard } from '../components/settings/SecurityCard.tsx';
import { PrivacyCard } from '../components/settings/PrivacyCard.tsx';
import { LimitsCard } from '../components/settings/LimitsCard.tsx';
import { StorageCard } from '../components/settings/StorageCard.tsx';
import { DiagnosticsCard } from '../components/settings/DiagnosticsCard.tsx';
import { AboutCard } from '../components/settings/AboutCard.tsx';

/**
 * Settings is the configuration centre: appearance, gateway runtime, security,
 * privacy, usage limits, storage and diagnostics. Every control here writes a
 * setting the server reads when it matters, and each card says what that effect
 * is. Controls the architecture cannot honour are shown as facts, not toggles.
 */
export default function Settings() {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [settings, setSettings] = useState<SettingsValues | null>(null);
  const [limits, setLimits] = useState<SettingsLimits | null>(null);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [deletingBackup, setDeletingBackup] = useState<string | null>(null);
  const toast = useToast();

  const loadDiagnostics = useCallback(async () => {
    setDiagnosticsLoading(true);
    try {
      setDiagnostics(await get<Diagnostics>('/api/system/diagnostics'));
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not load diagnostics', 'error');
    } finally {
      setDiagnosticsLoading(false);
    }
  }, [toast]);

  const refreshInfo = useCallback(async () => {
    try {
      setInfo(await get<SystemInfo>('/api/system/info'));
    } catch {
      // The visible cards already show what loaded; a silent refresh failure is not worth a toast.
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [infoData, settingsData, backupData] = await Promise.all([
        get<SystemInfo>('/api/system/info'),
        get<{ settings: SettingsValues; limits: SettingsLimits }>('/api/system/settings'),
        get<{ backups: BackupEntry[] }>('/api/system/backups'),
      ]);
      setInfo(infoData);
      setSettings(settingsData.settings);
      setLimits(settingsData.limits);
      setBackups(backupData.backups);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not load settings', 'error');
    } finally {
      setLoading(false);
    }
    void loadDiagnostics();
  }, [loadDiagnostics, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveSettings = useCallback(
    async (values: Partial<SettingsValues>): Promise<boolean> => {
      try {
        const result = await patchApi<{ settings: SettingsValues; pruned?: number }>('/api/system/settings', values);
        setSettings(result.settings);
        void refreshInfo();
        if (result.pruned && result.pruned > 0) {
          toast.push(`Saved. ${result.pruned} request record${result.pruned === 1 ? '' : 's'} older than the window were removed.`, 'success');
        } else {
          toast.push('Saved.', 'success');
        }
        void loadDiagnostics();
        return true;
      } catch (error) {
        toast.push(error instanceof Error ? error.message : 'Could not save the setting', 'error');
        return false;
      }
    },
    [loadDiagnostics, refreshInfo, toast],
  );

  const createBackup = async () => {
    setCreatingBackup(true);
    try {
      const result = await post<{ backups: BackupEntry[] }>('/api/system/backups');
      setBackups(result.backups);
      toast.push('Backup created.', 'success');
      void refreshInfo();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not create a backup', 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const removeBackup = async (name: string) => {
    if (!window.confirm(`Delete ${name}? The live database is not affected.`)) return;
    setDeletingBackup(name);
    try {
      const result = await del<{ backups: BackupEntry[] }>(`/api/system/backups/${encodeURIComponent(name)}`);
      setBackups(result.backups);
      toast.push('Backup deleted.', 'success');
      void refreshInfo();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not delete the backup', 'error');
    } finally {
      setDeletingBackup(null);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        description="Appearance, gateway runtime, security, privacy, storage and diagnostics for this instance."
      />

      {loading && !settings ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : settings ? (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <AppearanceCard />
          <GatewayCard info={info} settings={settings} onSave={saveSettings} />
          <SecurityCard
            settings={settings}
            limits={limits}
            sessions={info?.counts.sessions ?? 0}
            onSave={saveSettings}
            onSessionsChanged={() => void refreshInfo()}
          />
          <PrivacyCard
            settings={settings}
            limits={limits}
            requestCount={info?.counts.requests ?? 0}
            onSave={saveSettings}
            onLogCleared={() => {
              void refreshInfo();
              void loadDiagnostics();
            }}
          />
          <LimitsCard settings={settings} limits={limits} onSave={saveSettings} />
          <StorageCard
            info={info}
            backups={backups}
            creating={creatingBackup}
            deleting={deletingBackup}
            onCreate={createBackup}
            onDelete={removeBackup}
          />
          <div className="lg:col-span-2">
            <DiagnosticsCard diagnostics={diagnostics} loading={diagnosticsLoading} onRefresh={() => void loadDiagnostics()} />
          </div>
          <div className="lg:col-span-2">
            <AboutCard info={info} />
          </div>
        </div>
      ) : null}
    </>
  );
}
