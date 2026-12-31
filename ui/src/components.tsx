import { type FormEvent, type ReactNode, useState } from 'react';

export const UNKNOWN = 'Unknown';
export const num = (v: unknown) => (typeof v === 'number' ? v.toLocaleString() : UNKNOWN);
export const ms = (v: unknown) => (typeof v === 'number' ? (v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`) : UNKNOWN);
export const usd = (v: unknown) => (typeof v !== 'number' ? UNKNOWN : v === 0 ? '$0' : v < 0.01 ? `$${v.toFixed(5)}` : `$${v.toFixed(2)}`);
export const when = (ts: number | undefined) => (ts ? new Date(ts).toLocaleString() : 'Never');

export function Page({ title, intro, actions, children }: { title: string; intro?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="page-head">
        <div>
          <h1>{title}</h1>
          {intro && <p className="muted">{intro}</p>}
        </div>
        <div className="row">{actions}</div>
      </header>
      {children}
    </>
  );
}

export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card">
      {(title || actions) && (
        <div className="card-head">
          {title && <h2>{title}</h2>}
          <div className="row">{actions}</div>
        </div>
      )}
      {children}
    </section>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export const Badge = ({ tone = 'neutral', children }: { tone?: 'good' | 'warn' | 'bad' | 'neutral'; children: ReactNode }) => (
  <span className={`badge ${tone}`}>{children}</span>
);

export const ErrorNote = ({ message }: { message: string }) => (message ? <p className="error" role="alert">{message}</p> : null);

export function Table({ head, rows, empty }: { head: string[]; rows: { key: string; cells: ReactNode[]; onClick?: () => void }[]; empty: ReactNode }) {
  if (!rows.length) return <>{empty}</>;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.key}
              className={r.onClick ? 'clickable' : undefined}
              tabIndex={r.onClick ? 0 : undefined}
              onClick={r.onClick}
              onKeyDown={(e) => e.key === 'Enter' && r.onClick?.()}
            >
              {r.cells.map((c, i) => <td key={i}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Runs an async action and shows its real outcome: an error, or whatever it returns as a message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      setMessage((await action()) || '');
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const notice = (
    <>
      <ErrorNote message={error} />
      {message && <p className="success" role="status">{message}</p>}
    </>
  );
  return { run, busy, notice };
}

export function Form({ onSubmit, children }: { onSubmit: (data: Record<string, string>, form: HTMLFormElement) => void; children: ReactNode }) {
  return (
    <form
      className="form"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        onSubmit(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>, e.currentTarget);
      }}
    >
      {children}
    </form>
  );
}

export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="field">
    <span>{label}</span>
    {children}
    {hint && <small className="muted">{hint}</small>}
  </label>
);

export const lines = (v: string) => v.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
