/** Formatting helpers. Missing numbers are shown as Unknown, never as zero. */

const nf = new Intl.NumberFormat('en-US');

export const num = (v?: number | null) => (v === undefined || v === null || Number.isNaN(v) ? 'Unknown' : nf.format(v));

export const compact = (v?: number | null) => {
  if (v === undefined || v === null || Number.isNaN(v)) return 'Unknown';
  if (Math.abs(v) < 1000) return nf.format(v);
  const units = ['k', 'M', 'B'];
  let n = v;
  let u = -1;
  while (Math.abs(n) >= 1000 && u < units.length - 1) {
    n /= 1000;
    u++;
  }
  return `${n.toFixed(n < 10 ? 1 : 0)}${units[u]}`;
};

export const usd = (v?: number | null) => {
  if (v === undefined || v === null || Number.isNaN(v)) return 'Unknown';
  if (v === 0) return '$0';
  if (Math.abs(v) < 0.01) return `$${v.toFixed(4)}`;
  if (Math.abs(v) < 1000) return `$${v.toFixed(2)}`;
  return `$${nf.format(Math.round(v))}`;
};

export const ms = (v?: number | null) => {
  if (v === undefined || v === null || Number.isNaN(v)) return 'Unknown';
  if (v < 1000) return `${Math.round(v)} ms`;
  if (v < 60_000) return `${(v / 1000).toFixed(v < 10_000 ? 2 : 1)} s`;
  return `${Math.round(v / 60_000)} min`;
};

export const clock = (ts?: number | null) =>
  ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : 'Unknown';

export const dateTime = (ts?: number | null) => (ts ? new Date(ts).toLocaleString([], { hour12: false }) : 'Unknown');

export const ago = (ts?: number | null) => {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86_400)}d ago`;
};

export const duration = (seconds?: number) => {
  if (seconds === undefined || seconds === null) return 'Unknown';
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${seconds % 60}s`;
  return `${seconds}s`;
};

export const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : 0);

export const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : 'Unknown');

/** `provider/model` split that tolerates bare route names. */
export const splitRef = (ref?: string) => {
  if (!ref) return { provider: '', model: '' };
  const i = ref.indexOf('/');
  return i < 0 ? { provider: '', model: ref } : { provider: ref.slice(0, i), model: ref.slice(i + 1) };
};

export const windowMs: Record<string, number> = { '1h': 3_600_000, '24h': 86_400_000, '7d': 604_800_000 };
