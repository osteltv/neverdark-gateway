import { getSetting, setSetting } from './db.ts';
import { config } from './env.ts';

/**
 * Operator settings that genuinely change behaviour.
 *
 * Everything here is stored in the `settings` table, so it survives a restart,
 * and each value is read at the moment it matters — there is no cached copy to
 * go stale. Defaults reproduce the behaviour the gateway had before this screen
 * existed: recording every request, keeping it forever, 12-hour sessions and no
 * default budget on new keys.
 */
export interface SettingsValues {
  /** Base URL clients should use; also what the UI shows in its copy buttons. */
  baseUrl: string;
  /** When false, request metadata is not stored (spend is still accounted). */
  requestLogging: boolean;
  /** Days of request history to keep. 0 keeps everything. */
  retentionDays: number;
  /** Lifetime of a new admin session, in hours. */
  sessionTtlHours: number;
  /** Budget applied to a new gateway key when none is given, in USD. 0 = none. */
  defaultKeyBudgetUsd: number | 'unlimited';
  requestsPerMinute: number;
  backupIntervalHours: number;
  pendingRestore: string | null;
  restoreStatus: string | null;
  lastScheduledBackup: number | null;
  scheduledBackupError: string | null;
  /** Whether the first-run checklist has been dismissed. */
  onboardingDismissed: boolean;
  /**
   * Whether the gateway checks the release feed for a newer version by itself.
   * Off unless the operator turns it on; a check never downloads or installs
   * anything, and the manual "Check for updates" action works regardless.
   */
  updateAutoCheck: boolean;
  /**
   * Where the guided setup wizard was left. It records only the operator's own
   * decisions — which screen they were on, what they deferred, whether they
   * finished — never whether a step is complete: completion is always derived
   * from the configuration the gateway actually stores.
   */
  onboardingWizard: OnboardingWizardProgress;
}

export const WIZARD_STEP_IDS = [
  'welcome',
  'administrator',
  'provider',
  'models',
  'route',
  'client',
  'request',
  'complete',
] as const;

export type OnboardingWizardStepId = (typeof WIZARD_STEP_IDS)[number];

/** Steps an operator may defer. A skipped step is never reported as complete. */
export const SKIPPABLE_WIZARD_STEPS: OnboardingWizardStepId[] = ['provider', 'models', 'route', 'client', 'request'];

export interface OnboardingWizardProgress {
  /** The screen the wizard resumes on. */
  step: OnboardingWizardStepId;
  /** Steps the operator chose to leave for later. */
  skipped: OnboardingWizardStepId[];
  /** When the operator finished the wizard; null until then. */
  completedAt: number | null;
  /** When the operator closed the wizard to come back later; null if never. */
  dismissedAt: number | null;
}

const WIZARD_DEFAULT: OnboardingWizardProgress = { step: 'welcome', skipped: [], completedAt: null, dismissedAt: null };

export const SESSION_TTL_DEFAULT_HOURS = 12;
export const SESSION_TTL_MIN_HOURS = 1;
export const SESSION_TTL_MAX_HOURS = 720;
export const RETENTION_MAX_DAYS = 3650;
export const DEFAULT_KEY_BUDGET_MAX_USD = 10_000;

function readNumber(key: string, fallback: number): number {
  const raw = getSetting(key);
  if (raw === null) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function gatewayBaseUrl(): string {
  return getSetting('publicBaseUrl') ?? `http://localhost:${config.port}`;
}

export function readRequestLogging(): boolean {
  return getSetting('requestLogging') !== '0';
}

export function readRetentionDays(): number {
  return clamp(Math.floor(readNumber('retentionDays', 0)), 0, RETENTION_MAX_DAYS);
}

export function readSessionTtlHours(): number {
  return clamp(Math.floor(readNumber('sessionTtlHours', SESSION_TTL_DEFAULT_HOURS)), SESSION_TTL_MIN_HOURS, SESSION_TTL_MAX_HOURS);
}

export function readDefaultKeyBudgetUsd(): number {
  const raw = getSetting('defaultKeyBudgetUsd');
  if (raw == null || raw === 'unlimited') return -1;
  return parseBudget(Number(raw)) ?? 0;
}

export function parseBudget(value: unknown) {
  if (value === 'unlimited') return -1;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function publicBudget(value: number) {
  return value === -1 ? 'unlimited' as const : value;
}

export function readOnboardingDismissed(): boolean {
  return getSetting('onboardingDismissed') === '1';
}

/** Only new databases seed this preference. Missing or invalid values stay off. */
export function readUpdateAutoCheck(): boolean {
  return getSetting('updateAutoCheck') === '1';
}

function isWizardStep(value: unknown): value is OnboardingWizardStepId {
  return typeof value === 'string' && (WIZARD_STEP_IDS as readonly string[]).includes(value);
}

export function readOnboardingWizard(): OnboardingWizardProgress {
  const raw = getSetting('onboardingWizard');
  if (!raw) return { ...WIZARD_DEFAULT, skipped: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<OnboardingWizardProgress>;
    return {
      step: isWizardStep(parsed.step) ? parsed.step : 'welcome',
      skipped: Array.isArray(parsed.skipped) ? parsed.skipped.filter((id) => SKIPPABLE_WIZARD_STEPS.includes(id)) : [],
      completedAt: typeof parsed.completedAt === 'number' && Number.isFinite(parsed.completedAt) ? parsed.completedAt : null,
      dismissedAt: typeof parsed.dismissedAt === 'number' && Number.isFinite(parsed.dismissedAt) ? parsed.dismissedAt : null,
    };
  } catch {
    // A hand-edited or truncated value must not stop the gateway from starting.
    return { ...WIZARD_DEFAULT, skipped: [] };
  }
}

export function readRateLimit(): number {
  return Math.floor(clamp(readNumber('requestsPerMinute', 120), 1, 60000));
}

export function readSettings(): SettingsValues {
  return {
    requestsPerMinute: readRateLimit(),
    backupIntervalHours: readNumber('backupIntervalHours', 0),
    pendingRestore: getSetting('pendingRestore') || null,
    restoreStatus: getSetting('restoreStatus') || null,
    lastScheduledBackup: readNumber('lastScheduledBackup', 0) || null,
    scheduledBackupError: getSetting('scheduledBackupError') || null,
    baseUrl: gatewayBaseUrl(),
    requestLogging: readRequestLogging(),
    retentionDays: readRetentionDays(),
    sessionTtlHours: readSessionTtlHours(),
    defaultKeyBudgetUsd: publicBudget(readDefaultKeyBudgetUsd()),
    onboardingDismissed: readOnboardingDismissed(),
    updateAutoCheck: readUpdateAutoCheck(),
    onboardingWizard: readOnboardingWizard(),
  };
}

/**
 * Validate a partial update. Returns the accepted keys plus a message for the
 * first field that was rejected, so a bad value never half-applies.
 */
export function validateSettingsPatch(body: unknown): { values: Partial<SettingsValues>; error: string | null } {
  const input = (body ?? {}) as Record<string, unknown>;
  const values: Partial<SettingsValues> = {};

  if (input.requestsPerMinute !== undefined) {
    const rpm = input.requestsPerMinute;
    if (typeof rpm !== 'number' || !Number.isInteger(rpm) || rpm < 1 || rpm > 60000)
      return { values, error: 'Enter 1 to 60000 requests per minute.' };
    values.requestsPerMinute = rpm;
  }
  if (input.backupIntervalHours !== undefined) {
    const hours = input.backupIntervalHours;
    if (typeof hours !== 'number' || ![0, 6, 24, 168].includes(hours))
      return { values, error: 'Choose off, 6 hours, daily or weekly.' };
    values.backupIntervalHours = hours;
  }
  if (input.baseUrl !== undefined) {
    if (typeof input.baseUrl !== 'string') return { values, error: 'Base URL must be a string.' };
    const value = input.baseUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s]+$/.test(value)) return { values, error: 'Base URL must start with http:// or https://' };
    values.baseUrl = value;
  }

  if (input.requestLogging !== undefined) {
    if (typeof input.requestLogging !== 'boolean') return { values, error: 'Request recording must be true or false.' };
    values.requestLogging = input.requestLogging;
  }

  if (input.retentionDays !== undefined) {
    const value = Number(input.retentionDays);
    if (!Number.isFinite(value) || value < 0 || value > RETENTION_MAX_DAYS) {
      return { values, error: `Retention must be between 0 and ${RETENTION_MAX_DAYS} days.` };
    }
    values.retentionDays = Math.floor(value);
  }

  if (input.sessionTtlHours !== undefined) {
    const value = Number(input.sessionTtlHours);
    if (!Number.isFinite(value) || value < SESSION_TTL_MIN_HOURS || value > SESSION_TTL_MAX_HOURS) {
      return { values, error: `Session lifetime must be between ${SESSION_TTL_MIN_HOURS} and ${SESSION_TTL_MAX_HOURS} hours.` };
    }
    values.sessionTtlHours = Math.floor(value);
  }

  if (input.defaultKeyBudgetUsd !== undefined) {
    const value = parseBudget(input.defaultKeyBudgetUsd);
    if (value === null || value > DEFAULT_KEY_BUDGET_MAX_USD) {
      return { values, error: `Default budget must be between 0 and ${DEFAULT_KEY_BUDGET_MAX_USD} USD.` };
    }
    values.defaultKeyBudgetUsd = publicBudget(value);
  }

  if (input.onboardingDismissed !== undefined) {
    if (typeof input.onboardingDismissed !== 'boolean') return { values, error: 'Dismissal must be true or false.' };
    values.onboardingDismissed = input.onboardingDismissed;
  }

  if (input.updateAutoCheck !== undefined) {
    if (typeof input.updateAutoCheck !== 'boolean') return { values, error: 'Automatic update checking must be true or false.' };
    values.updateAutoCheck = input.updateAutoCheck;
  }

  if (input.onboardingWizard !== undefined) {
    const raw = input.onboardingWizard as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { values, error: 'Setup progress must be an object.' };
    }
    if (!isWizardStep(raw.step)) {
      return { values, error: `Setup step must be one of ${WIZARD_STEP_IDS.join(', ')}.` };
    }
    const skippedInput = raw.skipped ?? [];
    if (!Array.isArray(skippedInput)) return { values, error: 'Skipped setup steps must be a list.' };
    const skipped: OnboardingWizardStepId[] = [];
    for (const entry of skippedInput) {
      if (!SKIPPABLE_WIZARD_STEPS.includes(entry as OnboardingWizardStepId)) {
        return { values, error: `Only ${SKIPPABLE_WIZARD_STEPS.join(', ')} can be skipped.` };
      }
      if (!skipped.includes(entry as OnboardingWizardStepId)) skipped.push(entry as OnboardingWizardStepId);
    }
    const completedAt = raw.completedAt ?? null;
    const dismissedAt = raw.dismissedAt ?? null;
    for (const [label, value] of [
      ['Completion', completedAt],
      ['Dismissal', dismissedAt],
    ] as const) {
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
        return { values, error: `${label} time must be a number or null.` };
      }
    }
    values.onboardingWizard = {
      step: raw.step,
      skipped,
      completedAt: completedAt as number | null,
      // Finishing the wizard clears the "come back later" mark, so it cannot
      // reopen itself after completion.
      dismissedAt: completedAt === null ? (dismissedAt as number | null) : null,
    };
  }

  return { values, error: null };
}

export function writeSettings(values: Partial<SettingsValues>): void {
  if (values.baseUrl !== undefined) setSetting('publicBaseUrl', values.baseUrl);
  if (values.requestLogging !== undefined) setSetting('requestLogging', values.requestLogging ? '1' : '0');
  if (values.retentionDays !== undefined) setSetting('retentionDays', String(values.retentionDays));
  if (values.sessionTtlHours !== undefined) setSetting('sessionTtlHours', String(values.sessionTtlHours));
  if (values.requestsPerMinute !== undefined) setSetting('requestsPerMinute', String(values.requestsPerMinute));
  if (values.backupIntervalHours !== undefined) setSetting('backupIntervalHours', String(values.backupIntervalHours));
  if (values.defaultKeyBudgetUsd !== undefined) setSetting('defaultKeyBudgetUsd', String(values.defaultKeyBudgetUsd));
  if (values.onboardingDismissed !== undefined) setSetting('onboardingDismissed', values.onboardingDismissed ? '1' : '0');
  if (values.updateAutoCheck !== undefined) setSetting('updateAutoCheck', values.updateAutoCheck ? '1' : '0');
  if (values.onboardingWizard !== undefined) setSetting('onboardingWizard', JSON.stringify(values.onboardingWizard));
}
