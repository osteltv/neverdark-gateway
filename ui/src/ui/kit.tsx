import { type ReactNode, useEffect, useState } from 'react';
import { IconAlert, IconCheck, IconClose, IconCopy } from './icons.tsx';

/* ---------- transient feedback ---------- */

type Msg = { id: number; text: string; tone: 'ok' | 'bad' };
let seq = 0;
let messages: Msg[] = [];
const listeners = new Set<(m: Msg[]) => void>();

export function toast(text: string, tone: 'ok' | 'bad' = 'ok') {
  const msg = { id: ++seq, text, tone };
  messages = [...messages, msg].slice(-3);
  listeners.forEach((l) => l(messages));
  setTimeout(() => {
    messages = messages.filter((m) => m.id !== msg.id);
    listeners.forEach((l) => l(messages));
  }, tone === 'bad' ? 7000 : 3500);
}

export function Toaster() {
  const [list, setList] = useState<Msg[]>([]);
  useEffect(() => {
    listeners.add(setList);
    return () => void listeners.delete(setList);
  }, []);
  if (!list.length) return null;
  return (
    <div className="toaster" role="status" aria-live="polite">
      {list.map((m) => (
        <div key={m.id} className={`toast ${m.tone}`}>
          <span className="toast-icon">{m.tone === 'bad' ? <IconAlert size={13} /> : <IconCheck size={13} />}</span>
          <span>{m.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Runs a mutation, surfaces its error, and reports success only when the server accepted it. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      if (success) toast(success);
      return true;
    } catch (e: any) {
      setError(e?.message ?? 'The gateway rejected the request.');
      toast(e?.message ?? 'The gateway rejected the request.', 'bad');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/* ---------- structure ---------- */

export function Panel({ title, meta, actions, children, pad = false, className = '' }: {
  title?: ReactNode; meta?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean; className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <header className="panel-head">
          <div className="panel-title">
            {title}
            {meta && <span className="panel-meta">{meta}</span>}
          </div>
          {actions && <div className="panel-actions">{actions}</div>}
        </header>
      )}
      <div className={pad ? 'panel-body pad' : 'panel-body'}>{children}</div>
    </section>
  );
}

export function PageHead({ eyebrow, title, sub, actions }: { eyebrow?: string; title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Chip({ tone = 'neutral', children, title }: { tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'ember' | 'azure'; children: ReactNode; title?: string }) {
  return <span className={`chip ${tone}`} title={title}>{children}</span>;
}

export const Dot = ({ tone = 'neutral' }: { tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'ember' }) => <span className={`dot ${tone}`} />;

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'ember' | 'bad' }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className={`stat-value${tone ? ` ${tone}` : ''}`}>{value}</div>
      {hint !== undefined && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

/** A value the gateway could not observe. Never rendered as zero. */
export const Unknown = ({ why }: { why?: string }) => <span className="unknown" title={why ?? 'The gateway did not receive this value'}>Unknown</span>;

export function Empty({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon">{icon}</div>}
      <div className="empty-title">{title}</div>
      {body && <div className="empty-body">{body}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

/* ---------- controls ---------- */

export function Button({ variant = 'ghost', size = 'md', busy, children, ...rest }: {
  variant?: 'ghost' | 'primary' | 'danger' | 'quiet'; size?: 'sm' | 'md'; busy?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`btn ${variant} ${size}`} disabled={busy || rest.disabled} {...rest}>
      {busy ? <span className="spinner" /> : null}
      {children}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={o.id === value} className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Copy({ value, label, size = 'sm' }: { value: string; label?: string; size?: 'sm' | 'md' }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const el = document.createElement('textarea');
      el.value = value;
      document.body.append(el);
      el.select();
      document.execCommand('copy');
      el.remove();
    }
    setDone(true);
    setTimeout(() => setDone(false), 1400);
  };
  return (
    <button className={`btn ghost ${size}`} onClick={copy} title={`Copy ${value}`}>
      {done ? <IconCheck size={13} /> : <IconCopy size={13} />}
      {label ?? (done ? 'Copied' : 'Copy')}
    </button>
  );
}

export function Meter({ value, max, tone = 'ember' }: { value: number; max: number; tone?: 'ember' | 'bad' | 'ok' }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return <div className="meter"><div className={`meter-fill ${tone}`} style={{ width: `${pct}%` }} /></div>;
}

export function Sparkline({ points, tone = 'ember', height = 34 }: { points: number[]; tone?: 'ember' | 'ok'; height?: number }) {
  if (points.length < 2) return <div className="spark-empty" style={{ height }} />;
  const max = Math.max(...points, 1);
  const step = 100 / (points.length - 1);
  const line = points.map((p, i) => `${i * step},${30 - (p / max) * 26}`).join(' ');
  return (
    <svg className={`spark ${tone}`} viewBox="0 0 100 32" preserveAspectRatio="none" style={{ height }} aria-hidden="true">
      <polygon points={`0,32 ${line} 100,32`} />
      <polyline points={line} />
    </svg>
  );
}

export function Drawer({ open, onClose, title, sub, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; sub?: ReactNode; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="drawer-layer" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className={`drawer${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'}>
        <header className="drawer-head">
          <div>
            <div className="drawer-title">{title}</div>
            {sub && <div className="drawer-sub">{sub}</div>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><IconClose size={16} /></button>
        </header>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  );
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([k, v]) => (
        <div key={k} className="kv-row">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
