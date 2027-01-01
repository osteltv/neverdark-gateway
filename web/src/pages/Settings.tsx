import { dialogText, t } from '../i18n/index.ts';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import { Button, Card, Spinner, useToast } from '../components/ui.tsx';
import { del, get, patch as patchApi, post } from '../lib/api.ts';
import type { BackupEntry, Diagnostics, SettingsLimits, SettingsValues, SystemInfo } from '../lib/types.ts';
import { AppearanceCard } from '../components/settings/AppearanceCard.tsx';
import { GatewayCard } from '../components/settings/GatewayCard.tsx';
import { SecurityCard } from '../components/settings/SecurityCard.tsx';
import { PrivacyCard } from '../components/settings/PrivacyCard.tsx';
import { LimitsCard } from '../components/settings/LimitsCard.tsx';
import { StorageCard } from '../components/settings/StorageCard.tsx';
import { DiagnosticsCard } from '../components/settings/DiagnosticsCard.tsx';
import { UpdateCard } from '../components/settings/UpdateCard.tsx';
import { AboutCard } from '../components/settings/AboutCard.tsx';
import {
  DEFAULT_SETTINGS_CATEGORY,
  SETTINGS_CATEGORIES,
  SettingsNav,
  SettingsSection,
  isSettingsCategory,
} from '../components/settings/SettingsNav.tsx';

const SECTION_PARAM = 'section';

/**
 * Settings is the configuration centre: appearance, gateway runtime, security,
 * privacy, usage limits, storage and diagnostics. Every control here writes a
 * setting the server reads when it matters, and each card says what that effect
 * is. Controls the architecture cannot honour are shown as facts, not toggles.
 *
 * The controls are grouped into five categories and the selected one lives in
 * the URL, so a category can be bookmarked and survives a refresh. Every
 * category stays mounted: switching away and back keeps an unsaved field.
 */
export default function Settings() {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [settings, setSettings] = useState<SettingsValues | null>(null);
  const [limits, setLimits] = useState<SettingsLimits | null>(null);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [deletingBackup, setDeletingBackup] = useState<string | null>(null);
  const toast = useToast();
  const [params, setParams] = useSearchParams();

  // An unknown or missing value in the URL shows General instead of failing.
  const requested = params.get(SECTION_PARAM);
  const active = isSettingsCategory(requested) ? requested : DEFAULT_SETTINGS_CATEGORY;

  const selectCategory = (id: string) => {
    const next = new URLSearchParams(params);
    next.set(SECTION_PARAM, id);
    setParams(next, { replace: true });
  };

  const loadDiagnostics = useCallback(async () => {
    setDiagnosticsLoading(true);
    try {
      setDiagnostics(await get<Diagnostics>('/api/system/diagnostics'));
      setDiagnosticsError(null);
    } catch (error) {
      // Kept as a visible error: an empty diagnostics panel would read as a
      // healthy instance with no failures rather than a failed request.
      const message = error instanceof Error ? error.message : 'Could not load diagnostics';
      setDiagnosticsError(message);
      toast.push({subject:'System and diagnostics',message:'Loading failed',cause:error}, 'error');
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
      setLoadError(null);
    } catch (error) {
      // Anything already on screen stays: a failed refresh must not wipe the
      // settings the operator is looking at, it is reported above them.
      const message = error instanceof Error ? error.message : 'Could not load settings';
      setLoadError(message);
      toast.push({subject:'Settings',message:'Loading failed',cause:error}, 'error');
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
          toast.push({subject:'Settings',message:'Saved',countLabel:'Requests',count:result.pruned,note:'Deleted'}, 'success');
        } else {
          toast.push({message:'Saved'}, 'success');
        }
        void loadDiagnostics();
        return true;
      } catch (error) {
        toast.push({subject:'Settings', message:'Save failed', cause:error}, 'error');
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
      toast.push({subject:'Backups', message:'Created'}, 'success');
      void refreshInfo();
    } catch (error) {
      toast.push({subject:'Backups', message:'Creation failed', cause:error}, 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const removeBackup = async (name: string) => {
    if (!window.confirm(dialogText('Delete',name,'The live database will be unchanged.','Backups'))) return;
    setDeletingBackup(name);
    try {
      const result = await del<{ backups: BackupEntry[] }>(`/api/system/backups/${encodeURIComponent(name)}`);
      setBackups(result.backups);
      toast.push({subject:'Backups', message:'Deleted'}, 'success');
      void refreshInfo();
    } catch (error) {
      toast.push({subject:'Backups', message:'Deletion failed', cause:error}, 'error');
    } finally {
      setDeletingBackup(null);
    }
  };

  const category = (id: string) => SETTINGS_CATEGORIES.find((entry) => entry.id === id)!;

  return (
    <>
      <PageHeader
        eyebrow={t('Configuration')}
        title={t('Settings')}
        description="Appearance, gateway runtime, security, privacy, usage limits, storage and diagnostics for this instance."
      />

      {loading && !settings ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : !settings ? (
        <Card>
          <div className="flex flex-col items-start gap-3 px-5 py-6">
            <div className="flex items-center gap-2 text-[13px] font-medium text-rose-400">
              <AlertTriangle className="h-4 w-4" />
              {t('Settings could not be loaded')}
            </div>
            <p className="max-w-2xl text-[12.5px] leading-relaxed text-slate-500">
              The gateway API did not return this instance's settings, so nothing is shown rather than defaults that are not
              actually stored. {loadError ? <span className="font-mono text-[11.5px] text-slate-400">{loadError}</span> : null}
            </p>
            <Button variant="secondary" onClick={() => void load()} loading={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t('Retry')}
            </Button>
          </div>
        </Card>
      ) : (
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-6">
          <SettingsNav active={active} onSelect={selectCategory} />

          <div className="min-w-0 flex-1">
            {loadError ? (
              <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-[12px] text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1">These settings were loaded earlier and may be out of date — the last refresh failed: {loadError}</span>
                <Button size="sm" variant="subtle" onClick={() => void load()} loading={loading}>
                  {t('Retry')}
                </Button>
              </div>
            ) : null}

            <SettingsSection category={category('general')} active={active === 'general'}>
              <AppearanceCard />
              <GatewayCard info={info} settings={settings} onSave={saveSettings} />
            </SettingsSection>

            <SettingsSection category={category('security')} active={active === 'security'}>
              <SecurityCard
                settings={settings}
                limits={limits}
                sessions={info?.counts.sessions ?? 0}
                onSave={saveSettings}
                onSessionsChanged={() => void refreshInfo()}
              />
            </SettingsSection>

            <SettingsSection category={category('privacy')} active={active === 'privacy'}>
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
              <StorageCard
                settings={settings}
                onSave={saveSettings}
                onRestore={setSettings}
                info={info}
                backups={backups}
                creating={creatingBackup}
                deleting={deletingBackup}
                onCreate={createBackup}
                onDelete={removeBackup}
              />
            </SettingsSection>

            <SettingsSection category={category('usage')} active={active === 'usage'}>
              <LimitsCard settings={settings} limits={limits} onSave={saveSettings} />
            </SettingsSection>

            <SettingsSection category={category('system')} active={active === 'system'}>
              <UpdateCard settings={settings} onSave={saveSettings} />
              <DiagnosticsCard
                diagnostics={diagnostics}
                loading={diagnosticsLoading}
                error={diagnosticsError}
                onRefresh={() => void loadDiagnostics()}
              />
              <AboutCard info={info} />
            </SettingsSection>
          </div>
        </div>
      )}
    </>
  );
}
