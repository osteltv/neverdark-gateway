import { Language } from '../i18n/Language.tsx';
import { locale, t, type Message } from '../i18n/index.ts';
import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Lock, ShieldCheck, Waypoints, Zap } from 'lucide-react';
import { Button, Field, Input, useToast } from '../components/ui.tsx';
import { ApiRequestError, post } from '../lib/api.ts';

const REMEMBER_KEY = 'ndg_remember';

function initialRemember(): boolean {
  try {
    const stored = window.localStorage.getItem(REMEMBER_KEY);
    return stored === null ? true : stored === '1';
  } catch {
    return true;
  }
}

export default function AuthPage({ setupRequired, onDone }: { setupRequired: boolean; onDone: () => void }) {
  // Never pre-fill a username: the gateway has no default account, and a guessed
  // name makes a correct password look wrong ("Incorrect username or password.").
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(initialRemember);
  const [error, setError] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const toggleRemember = (value: boolean) => {
    setRemember(value);
    try {
      window.localStorage.setItem(REMEMBER_KEY, value ? '1' : '0');
    } catch {
      /* private mode: the choice simply does not persist */
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (setupRequired && password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await post(setupRequired ? '/api/auth/setup' : '/api/auth/login', { username, password, remember });
      toast.push({message:'Signed in.'}, 'success');
      onDone();
    } catch (err) {
      setError(err instanceof ApiRequestError ? (!setupRequired && err.status === 401 ? 'Incorrect username or password.' : setupRequired ? 'Creation failed' : 'Failed') : 'Cannot reach the gateway API');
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
              <div className="text-[15px] font-semibold tracking-tight text-ink">Neverdark Gateway</div>
              <div className="text-[11px] uppercase tracking-[0.2em] text-slate-500">{t('Local AI gateway')}</div>
            </div>
          </div>
        </div>

        <div className="relative max-w-md">
          <h1 className="text-[34px] font-semibold leading-[1.15] tracking-tight text-ink">
            {t('Providers')} · {t('Models')} · {t('Routes')}</h1>
          <p className="mt-4 text-[14px] leading-relaxed text-slate-400">
            {t('Local AI gateway')} · Neverdark Gateway</p>

          <div className="mt-9 space-y-4">
            {[
              { icon: Waypoints, title: t('Routing'), body: [t('Strategy'), t('Targets'), t('Cost'), t('Latency')].join(' · ') },
              { icon: ShieldCheck, title: t('Security and access'), body: t('Provider keys are encrypted on this device.') },
              { icon: Zap, title: t('AI client'), body: 'OpenAI API · /v1/chat/completions · /v1/responses' },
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
          {t('Privacy and data')} · {t('Requests')} · {t('Usage and limits')}</div>
      </div>

      <div className="flex items-center justify-center px-5 py-12">
        <div className="w-full max-w-[380px]">
          <div className="mb-8 lg:hidden">
            <div className="text-[15px] font-semibold text-ink">Neverdark Gateway</div>
            <div className="text-[11px] uppercase tracking-[0.2em] text-slate-500">{t('Local AI gateway')}</div>
          </div>

          <div className="mb-4"><Language /></div>
          <h2 className="text-[19px] font-semibold tracking-tight text-ink">
            {setupRequired ? t('Create your administrator account') : t('Sign in')}
          </h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">
            {t('One local administrator. No default password.')}</p>

          <form onSubmit={submit} className="mt-6 space-y-4">
            <Field label={t('Username')}>
              <Input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                minLength={setupRequired ? 3 : undefined}
                autoComplete="username"
                placeholder={t('Username')}
                autoFocus
              />
            </Field>
            <Field label={t('Password')} hint={setupRequired ? t('At least 10 characters.') : undefined}>
              <div className="relative">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={setupRequired ? 10 : undefined}
                  autoComplete={setupRequired ? 'new-password' : 'current-password'}
                  placeholder="••••••••••"
                  className="pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? t('Hide password') : t('Show password')}
                  title={showPassword ? t('Hide password') : t('Show password')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-500 transition-colors hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </Field>
            {setupRequired ? (
              <Field label={t('Confirm password')}>
                <Input
                  type={showPassword ? 'text' : 'password'}
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  autoComplete="new-password"
                  placeholder="••••••••••"
                />
              </Field>
            ) : null}

            <label className="flex cursor-pointer select-none items-center gap-2.5 text-[12.5px] text-slate-400">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => toggleRemember(event.target.checked)}
                className="h-4 w-4 cursor-pointer rounded border border-line bg-sunken accent-ember-500"
              />
              {t('Stay signed in on this device')}
              {remember && <span className="text-[11px] text-slate-500">{new Intl.NumberFormat(locale, {style:'unit', unit:'day', unitDisplay:'long'}).format(30)}</span>}
            </label>

            {error ? (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-400">{t(error)}</div>
            ) : null}

            <Button type="submit" variant="primary" className="w-full" loading={busy}>
              {setupRequired ? t('Create account') : t('Sign in')}
              {!busy ? <ArrowRight className="h-4 w-4" /> : null}
            </Button>
          </form>

          {setupRequired ? null : (
            <details className="mt-3 rounded-xl border border-line bg-panel/60 px-3.5 py-3">
              <summary className="cursor-pointer text-[12px] font-medium text-slate-300">
                {t('Forgot your password?')}
              </summary>
              <div className="mt-2.5 space-y-2 text-[11.5px] leading-relaxed text-slate-500">
                <p>Windows · {t('Close the app and open PowerShell in its installation folder. Resetting signs out everyone.')}</p>
                <code dir="ltr" className="block select-all overflow-x-auto rounded-lg border border-line bg-void px-2.5 py-2 font-mono text-[11px] text-ember-300">
                  &amp; ".\resources\payload\node.exe" ".\resources\payload\app\server\recover.mjs" --language {locale}
                </code>
                <p>
                  {t('Source installations only. Resetting signs out everyone.')}</p>
                <code dir="ltr" className="block overflow-x-auto rounded-lg border border-line bg-void px-2.5 py-2 font-mono text-[11px] text-ember-300">
                  npm run admin:reset -w server
                </code>
              </div>
            </details>
          )}

          <div className="mt-6 flex items-start gap-2 rounded-xl border border-line bg-panel/60 px-3.5 py-3">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              {t('Security and access')} · HttpOnly · CSRF</p>
          </div>
        </div>
      </div>
    </div>
  );
}
