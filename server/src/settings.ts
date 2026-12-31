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
  defaultKeyBudgetUsd: number;
  /** Whether the first-run checklist has been dismissed. */
  onboardingDismissed: boolean;
}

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
  return clamp(readNumber('defaultKeyBudgetUsd', 0), 0, DEFAULT_KEY_BUDGET_MAX_USD);
}

export function readOnboardingDismissed(): boolean {
  return getSetting('onboardingDismissed') === '1';
}

export function readSettings(): SettingsValues {
  return {
    baseUrl: gatewayBaseUrl(),
    requestLogging: readRequestLogging(),
    retentionDays: readRetentionDays(),
    sessionTtlHours: readSessionTtlHours(),
    defaultKeyBudgetUsd: readDefaultKeyBudgetUsd(),
    onboardingDismissed: readOnboardingDismissed(),
  };
}

/**
 * Validate a partial update. Returns the accepted keys plus a message for the
 * first field that was rejected, so a bad value never half-applies.
 */
export function validateSettingsPatch(body: unknown): { values: Partial<SettingsValues>; error: string | null } {
  const input = (body ?? {}) as Record<string, unknown>;
  const values: Partial<SettingsValues> = {};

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
    const value = Number(input.defaultKeyBudgetUsd);
    if (!Number.isFinite(value) || value < 0 || value > DEFAULT_KEY_BUDGET_MAX_USD) {
      return { values, error: `Default budget must be between 0 and ${DEFAULT_KEY_BUDGET_MAX_USD} USD.` };
    }
    values.defaultKeyBudgetUsd = Math.round(value * 100) / 100;
  }

  if (input.onboardingDismissed !== undefined) {
    if (typeof input.onboardingDismissed !== 'boolean') return { values, error: 'Dismissal must be true or false.' };
    values.onboardingDismissed = input.onboardingDismissed;
  }

  return { values, error: null };
}

export function writeSettings(values: Partial<SettingsValues>): void {
  if (values.baseUrl !== undefined) setSetting('publicBaseUrl', values.baseUrl);
  if (values.requestLogging !== undefined) setSetting('requestLogging', values.requestLogging ? '1' : '0');
  if (values.retentionDays !== undefined) setSetting('retentionDays', String(values.retentionDays));
  if (values.sessionTtlHours !== undefined) setSetting('sessionTtlHours', String(values.sessionTtlHours));
  if (values.defaultKeyBudgetUsd !== undefined) setSetting('defaultKeyBudgetUsd', String(values.defaultKeyBudgetUsd));
  if (values.onboardingDismissed !== undefined) setSetting('onboardingDismissed', values.onboardingDismissed ? '1' : '0');
}
