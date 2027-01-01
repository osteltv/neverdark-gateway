import { measure } from '../i18n/messages.ts';
import { locale, t } from '../i18n/index.ts';
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(locale, value >= 10000 ? { notation:'compact', maximumFractionDigits:1 } : {}).format(value);
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const digits = value === 0 ? 2 : value < 0.01 ? 5 : value < 10 ? 3 : 2;
  return new Intl.NumberFormat(locale, { style:'currency', currency:'USD', minimumFractionDigits:digits, maximumFractionDigits:digits }).format(value);
}

export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (value < 1000) return measure(locale,value,'millisecond');
  return measure(locale,value/1000,'second',value < 10_000 ? 2 : 1);
}

export function formatPercent(value: number, digits = 1): string {
  return new Intl.NumberFormat(locale,{style:'percent',minimumFractionDigits:digits,maximumFractionDigits:digits}).format(value);
}

export function relativeTime(ts: number | null | undefined): string {
  if (!ts) return locale === 'en' ? 'never' : t('Never');
  const diff = Date.now() - ts;
  const relative = new Intl.RelativeTimeFormat(locale, {numeric:'auto'});
  if (diff < 5000) return relative.format(0,'second');
  if (diff < 60000) return relative.format(-Math.floor(diff/1000),'second');
  if (diff < 3600000) return relative.format(-Math.floor(diff/60000),'minute');
  if (diff < 86400000) return relative.format(-Math.floor(diff/3600000),'hour');
  if (diff < 604800000) return relative.format(-Math.floor(diff/86400000),'day');
  return new Date(ts).toLocaleDateString(locale);
}

export function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString(locale, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatClock(ts: number, range: string): string {
  const date = new Date(ts);
  if (range === '1h' || range === '24h') {
    return date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

export function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return measure(locale,seconds,'second');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return measure(locale,minutes,'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return measure(locale,hours,'hour')+' '+measure(locale,minutes%60,'minute');
  return measure(locale,Math.floor(hours/24),'day')+' '+measure(locale,hours%24,'hour');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return measure(locale,0,'byte');
  if (bytes < 1024) return measure(locale,bytes,'byte');
  if (bytes < 1024 ** 2) return measure(locale,bytes/1024,'kilobyte',1);
  if (bytes < 1024 ** 3) return measure(locale,bytes/1024**2,'megabyte',1);
  return measure(locale,bytes/1024**3,'gigabyte',2);
}

export function maskSecret(prefix: string): string {
  return `${prefix}…`;
}
