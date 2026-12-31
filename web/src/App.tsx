import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Shell } from './components/Shell.tsx';
import { Spinner } from './components/ui.tsx';
import { get } from './lib/api.ts';
import AuthPage from './pages/Auth.tsx';
import Overview from './pages/Overview.tsx';
import Playground from './pages/Playground.tsx';
import Providers from './pages/Providers.tsx';
import RoutesPage from './pages/Routes.tsx';
import Requests from './pages/Requests.tsx';
import Keys from './pages/Keys.tsx';
import Mcp from './pages/Mcp.tsx';
import Agents from './pages/Agents.tsx';
import Settings from './pages/Settings.tsx';

interface SessionState {
  authenticated: boolean;
  setupRequired: boolean;
  username?: string;
}

export default function App() {
  const [session, setSession] = useState<SessionState | null>(null);
  const [checking, setChecking] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await get<SessionState>('/api/auth/session');
      setSession(data);
    } catch {
      setSession({ authenticated: false, setupRequired: false });
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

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

  if (!session?.authenticated) {
    return <AuthPage setupRequired={Boolean(session?.setupRequired)} onDone={refresh} />;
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
        <Route path="/agents" element={<Agents />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
