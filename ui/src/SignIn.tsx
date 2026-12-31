import { useState } from 'react';
import { api, setToken } from './api.ts';
import { Button, Field } from './ui/kit.tsx';
import { Mark } from './ui/icons.tsx';

export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setToken(secret.trim());
    try {
      await api('status');
      onSignedIn();
    } catch (err: any) {
      setToken('');
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="signin">
      <div className="signin-brand">
        <div className="signin-mark">
          <Mark size={30} />
          <span className="brand-name">NEVERDARK</span>
          <span className="brand-sub">GATEWAY</span>
        </div>
        <h1>One local endpoint for every model, agent and tool you run.</h1>
        <p>
          Routes with real fallback, budgets enforced before a provider is called, and a record of every request —
          without sending your prompts through anyone else's server.
        </p>
        <ul className="signin-facts">
          <li><span className="led on" /> Runs on this machine, on loopback by default</li>
          <li><span className="led on" /> Credentials sealed in the local vault</li>
          <li><span className="led on" /> Content retention off unless you turn it on</li>
        </ul>
      </div>

      <div className="signin-panel">
        <form onSubmit={submit} className="signin-form">
          <div className="eyebrow">Administrator sign-in</div>
          <h2>Open the console</h2>
          <p className="muted small">
            Run <code>gateway dashboard</code> for a one-time link, or paste the admin token printed by <code>gateway token admin</code>.
          </p>
          <Field label="Admin token">
            <input className="input mono" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" autoFocus />
          </Field>
          <Button variant="primary" type="submit" busy={busy} disabled={!secret.trim()}>Sign in</Button>
          {error && <div className="form-error">{error}</div>}
        </form>
        <p className="signin-note">The token is kept in this tab's session storage and never written to disk.</p>
      </div>
    </div>
  );
}
