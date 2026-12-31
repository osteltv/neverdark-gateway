import { useState } from 'react';
import { ArrowRight, Lock, ShieldCheck, Waypoints, Zap } from 'lucide-react';
import { Button, Field, Input, useToast } from '../components/ui.tsx';
import { post } from '../lib/api.ts';

export default function AuthPage({ setupRequired, onDone }: { setupRequired: boolean; onDone: () => void }) {
  const [username, setUsername] = useState(setupRequired ? '' : 'admin');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (setupRequired && password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await post(setupRequired ? '/api/auth/setup' : '/api/auth/login', { username, password });
      toast.push(setupRequired ? 'Administrator created. Welcome to Neverdark.' : 'Signed in.', 'success');
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-void lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden border-r border-line lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="grid-noise absolute inset-0" />
        <div className="relative">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-[11px] bg-gradient-to-br from-ember-400 to-ember-600">
              <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="#1a0d03" strokeWidth="2.2" strokeLinecap="round">
                <path d="M6 18V6l12 12V6" />
              </svg>
            </div>
            <div>
              <div className="text-[15px] font-semibold tracking-tight text-white">Neverdark Gateway</div>
              <div className="text-[11px] uppercase tracking-[0.2em] text-slate-500">Local-first AI control plane</div>
            </div>
          </div>
        </div>

        <div className="relative max-w-md">
          <h1 className="text-[34px] font-semibold leading-[1.15] tracking-tight text-white">
            One gateway for every provider, model and agent.
          </h1>
          <p className="mt-4 text-[14px] leading-relaxed text-slate-400">
            Route requests across Anthropic, OpenAI, Google and any OpenAI-compatible endpoint with failover,
            cost tracking and a full audit trail — all on your machine.
          </p>

          <div className="mt-9 space-y-4">
            {[
              { icon: Waypoints, title: 'Intelligent routing', body: 'Priority, cheapest, fastest or balanced selection with automatic failover and circuit breaking.' },
              { icon: ShieldCheck, title: 'Credentials stay local', body: 'Provider keys are encrypted at rest with a key held on this machine. Nothing leaves your network except the upstream call.' },
              { icon: Zap, title: 'Two API dialects', body: 'OpenAI-compatible and Anthropic-compatible endpoints, so existing tools work by changing one URL.' },
            ].map((item) => (
              <div key={item.title} className="flex gap-3">
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-panel-2 text-ember-400">
                  <item.icon className="h-3.5 w-3.5" />
                </div>
                <div>
                  <div className="text-[13px] font-medium text-slate-200">{item.title}</div>
                  <div className="mt-0.5 text-[12.5px] leading-relaxed text-slate-500">{item.body}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="relative text-[11.5px] text-slate-600">
          Runs locally · No telemetry · Your keys never leave this host
        </div>
      </div>

      <div className="flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-[380px]">
          <div className="mb-8 lg:hidden">
            <div className="text-[15px] font-semibold text-white">Neverdark Gateway</div>
            <div className="text-[11px] uppercase tracking-[0.2em] text-slate-500">Local-first AI control plane</div>
          </div>

          <h2 className="text-[19px] font-semibold tracking-tight text-white">
            {setupRequired ? 'Create your administrator account' : 'Sign in'}
          </h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">
            {setupRequired
              ? 'This gateway has no administrator yet. The username and password you enter here are the ones you sign in with from now on — there are no default credentials.'
              : 'Use the administrator credentials you created on this gateway.'}
          </p>

          <form onSubmit={submit} className="mt-6 space-y-4">
            <Field label="Username">
              <Input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                placeholder="admin"
                autoFocus
              />
            </Field>
            <Field label="Password" hint={setupRequired ? 'At least 10 characters.' : undefined}>
              <Input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={setupRequired ? 'new-password' : 'current-password'}
                placeholder="••••••••••"
              />
            </Field>
            {setupRequired ? (
              <Field label="Confirm password">
                <Input
                  type="password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  autoComplete="new-password"
                  placeholder="••••••••••"
                />
              </Field>
            ) : null}

            {error ? (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-300">{error}</div>
            ) : null}

            <Button type="submit" variant="primary" className="w-full" loading={busy}>
              {setupRequired ? 'Create account' : 'Sign in'}
              {!busy ? <ArrowRight className="h-4 w-4" /> : null}
            </Button>
          </form>

          {setupRequired ? null : (
            <details className="mt-6 rounded-xl border border-line bg-panel/60 px-3.5 py-3">
              <summary className="cursor-pointer text-[12px] font-medium text-slate-300">
                Lost the administrator password?
              </summary>
              <div className="mt-2.5 space-y-2 text-[11.5px] leading-relaxed text-slate-500">
                <p>
                  This gateway has one administrator account and no password-reset email. Recover it from a shell on the
                  host that runs the gateway:
                </p>
                <code className="block overflow-x-auto rounded-lg border border-line bg-void px-2.5 py-2 font-mono text-[11px] text-ember-300">
                  npm run admin:reset -w server
                </code>
                <p>
                  It prompts for a new password and signs out every active session. The same command creates the account
                  if none exists.
                </p>
              </div>
            </details>
          )}

          <div className="mt-6 flex items-start gap-2 rounded-xl border border-line bg-panel/60 px-3.5 py-3">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              Sessions are held in an HttpOnly cookie and every state-changing request is CSRF-protected.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
