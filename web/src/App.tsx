import { t } from './i18n/index.ts';
import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Shell } from './components/Shell.tsx';
import { OnboardingWizard } from './components/onboarding/OnboardingWizard.tsx';
import type { OnboardingState } from './lib/types.ts';
import { Button, Spinner } from './components/ui.tsx';
import { get } from './lib/api.ts';
import AuthPage from './pages/Auth.tsx';
import Overview from './pages/Overview.tsx';
import Playground from './pages/Playground.tsx';
import Providers from './pages/Providers.tsx';
import RoutesPage from './pages/Routes.tsx';
import Requests from './pages/Requests.tsx';
import Keys from './pages/Keys.tsx';
import Mcp from './pages/Mcp.tsx';
import Clients from './pages/Clients.tsx';
import Settings from './pages/Settings.tsx';

interface SessionState {
  authenticated: boolean;
  setupRequired: boolean;
  username?: string;
}

export default function App() {
  const [session, setSession] = useState<SessionState | null>(null);
  const [checking, setChecking] = useState(true);
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [launchChecked, setLaunchChecked] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      const data = await get<SessionState>('/api/auth/session');
      setSession(data);
      setUnreachable(null);
    } catch (error) {
      // A failed session check is not the same as being signed out: showing the
      // sign-in form here would hide first-run setup and look like a login wall.
      setSession(null);
      setUnreachable(error instanceof Error ? error.message : 'The gateway API did not respond.');
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The guided setup opens by itself once, after the first administrator
  // sign-in, while the gateway's own records say setup is incomplete. The
  // decision is the server's: an installation that already serves traffic is
  // never pulled into it, and leaving setup stops it reopening.
  useEffect(() => {
    if (!session?.authenticated || launchChecked) return;
    setLaunchChecked(true);
    get<OnboardingState>('/api/system/onboarding')
      .then((state) => {
        if (state.wizard.autoLaunch && window.location.pathname !== '/setup') navigate('/setup', { replace: true });
      })
      .catch(() => {});
  }, [session?.authenticated, launchChecked, navigate]);

  const signOut = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST', headers: { 'x-csrf-token': '' }, credentials: 'include' });
    setSession({ authenticated: false, setupRequired: false });
  }, []);

  if (checking) {
    return (
      <div className="flex h-screen items-center justify-center bg-void">
        <div className="flex items-center gap-3 text-slate-500">
          <Spinner />
          <span className="text-[13px]">Starting Neverdark Gateway…</span>
        </div>
      </div>
    );
  }

  if (unreachable) {
    return (
      <div className="flex h-screen items-center justify-center bg-void px-5">
        <div className="w-full max-w-[420px] rounded-2xl border border-line bg-panel/80 px-5 py-5">
          <div className="text-[15px] font-semibold tracking-tight text-ink">Cannot reach the gateway API</div>
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">
            The UI loaded, but the API behind it did not answer. Start it with <span className="font-mono text-[12px] text-slate-300">npm run dev</span> (or your
            process manager) and try again.
          </p>
          <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono text-[11.5px] text-rose-400">
            {unreachable}
          </p>
          <div className="mt-4">
            <Button variant="secondary" onClick={() => void refresh()} loading={checking}>
              {t('Retry')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!session?.authenticated) {
    return <AuthPage setupRequired={Boolean(session?.setupRequired)} onDone={refresh} />;
  }

  if (location.pathname === '/setup') {
    return <OnboardingWizard />;
  }

  return (
    <Shell username={session.username ?? 'admin'} onSignOut={signOut}>
      <Routes>
        <Route path="/" element={<Overview />} />
        <Route path="/playground" element={<Playground />} />
        <Route path="/providers" element={<Providers />} />
        <Route path="/routes" element={<RoutesPage />} />
        <Route path="/requests" element={<Requests />} />
        <Route path="/keys" element={<Keys />} />
        <Route path="/mcp" element={<Mcp />} />
        <Route path="/clients" element={<Clients />} />
        <Route path="/agents" element={<Navigate to="/clients" replace />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
