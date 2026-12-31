import { type ReactNode, useEffect, useState } from 'react';
import { api, setToken, token } from '../api.ts';
import { Store, useStore } from '../lib/store.tsx';
import { duration } from '../lib/format.ts';
import { Palette } from './Palette.tsx';
import { SignIn } from '../SignIn.tsx';
import { Toaster } from '../ui/kit.tsx';
import { Mark } from '../ui/icons.tsx';
import { IconAgents, IconControl, IconFleet, IconPolicy, IconRoutes, IconSystem, IconTools, IconTopology, IconTraffic, IconSearch } from '../ui/icons.tsx';
import { Control } from '../pages/Control.tsx';
import { Topology } from '../pages/Topology.tsx';
import { Traffic } from '../pages/Traffic.tsx';
import { Routes } from '../pages/Routes.tsx';
import { Fleet } from '../pages/Fleet.tsx';
import { Agents } from '../pages/Agents.tsx';
import { Tools } from '../pages/Tools.tsx';
import { Policy } from '../pages/Policy.tsx';
import { System } from '../pages/System.tsx';

type NavItem = { path: string; label: string; icon: (p: { size?: number }) => ReactNode; page: (p: { go: (path: string) => void }) => ReactNode; hint: string };

const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: 'Operate',
    items: [
      { path: '/', label: 'Control', icon: IconControl, page: Control, hint: 'Gateway state, attention queue and live activity' },
      { path: '/topology', label: 'Topology', icon: IconTopology, page: Topology, hint: 'How agents, routes and providers connect' },
      { path: '/traffic', label: 'Traffic', icon: IconTraffic, page: Traffic, hint: 'Every request the gateway served' },
      { path: '/routes', label: 'Routes', icon: IconRoutes, page: Routes, hint: 'Routing policy and model resolution' },
    ],
  },
  {
    group: 'Connect',
    items: [
      { path: '/fleet', label: 'Fleet', icon: IconFleet, page: Fleet, hint: 'Providers, credentials and discovered models' },
      { path: '/agents', label: 'Agents', icon: IconAgents, page: Agents, hint: 'Coding agents connected to this gateway' },
      { path: '/tools', label: 'Tools', icon: IconTools, page: Tools, hint: 'MCP servers, exposed tools and approvals' },
    ],
  },
  {
    group: 'Govern',
    items: [
      { path: '/policy', label: 'Policy', icon: IconPolicy, page: Policy, hint: 'Tokens, budgets, privacy and the audit log' },
      { path: '/system', label: 'System', icon: IconSystem, page: System, hint: 'Diagnostics, runtime facts and export' },
    ],
  },
];

const FLAT = NAV.flatMap((g) => g.items);

export const go = (path: string) => {
  if (location.pathname === path) return;
  history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
};

let redeeming: Promise<void> | undefined;
/** A `#code=` link signs in once, then is removed from the address bar. */
function redeemCode() {
  const code = /^#code=(.+)$/.exec(location.hash)?.[1];
  if (code) {
    history.replaceState(null, '', location.pathname);
    redeeming = api<{ token: string }>('session', 'POST', { code }).then((r) => setToken(r.token), () => {});
  }
  return redeeming ?? Promise.resolve();
}

export function App() {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(!!token());

  useEffect(() => {
    void redeemCode().then(async () => {
      if (token()) {
        try {
          await api('status');
          setSignedIn(true);
        } catch {
          setToken('');
          setSignedIn(false);
        }
      }
      setReady(true);
    });
  }, []);

  if (!ready) return <div className="boot"><Mark size={26} /></div>;
  if (!signedIn) return <SignIn onSignedIn={() => setSignedIn(true)} />;
  return (
    <Store>
      <Shell onSignOut={() => (setToken(''), setSignedIn(false))} />
    </Store>
  );
}

function Shell({ onSignOut }: { onSignOut: () => void }) {
  const { status, recent, error } = useStore();
  const [path, setPath] = useState(() => location.pathname.replace(/\/+$/, '') || '/');
  const [palette, setPalette] = useState(false);

  useEffect(() => {
    const onPop = () => setPath(location.pathname.replace(/\/+$/, '') || '/');
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    document.querySelector('.content')?.scrollTo({ top: 0 });
  }, [path]);

  const current = FLAT.find((n) => n.path === path) ?? FLAT[0];
  const Page = current.page;
  const providers = status?.providers ?? [];
  const missingKeys = providers.filter((p: any) => p.credential === 'missing').length;
  const live = (recent ?? []).filter((r: any) => Date.now() - r.ts < 60_000).length;
  const online = !!status;

  return (
    <div className="app">
      <nav className="rail" aria-label="Workspaces">
        <div className="brand">
          <Mark size={24} />
          <div className="brand-text">
            <span className="brand-name">NEVERDARK</span>
            <span className="brand-sub">GATEWAY</span>
          </div>
        </div>

        <div className="rail-scroll">
          {NAV.map((group) => (
            <div key={group.group} className="rail-group">
              <div className="rail-group-label">{group.group}</div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const badge =
                  item.path === '/tools' ? status?.pendingApprovals || 0 : item.path === '/fleet' ? missingKeys : 0;
                return (
                  <a key={item.path} href={item.path} className={`rail-item${item.path === current.path ? ' active' : ''}`}
                    aria-current={item.path === current.path ? 'page' : undefined}
                    aria-label={item.label} title={item.hint}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey) return;
                      e.preventDefault();
                      go(item.path);
                    }}>
                    <Icon size={16} />
                    <span>{item.label}</span>
                    {badge > 0 && <span className={`rail-badge${item.path === '/fleet' ? ' warn' : ''}`}>{badge}</span>}
                  </a>
                );
              })}
            </div>
          ))}
        </div>

        <div className="rail-foot">
          <div className="gw-state">
            <span className={`led${online ? ' on' : ''}`} />
            <div>
              <div className="gw-state-title">{online ? 'Gateway online' : error ? 'Unreachable' : 'Connecting'}</div>
              <div className="gw-state-sub">{status ? `up ${duration(status.uptimeSeconds)}` : '—'}</div>
            </div>
          </div>
          <div className="rail-meta">
            <span>v{status?.version ?? '—'}</span>
            <button className="link" onClick={onSignOut}>Sign out</button>
          </div>
        </div>
      </nav>

      <div className="main">
        <header className="topbar">
          <div className="crumbs">
            <span className="crumb-root">Gateway</span>
            <span className="crumb-sep">/</span>
            <span className="crumb-current">{current.label}</span>
          </div>
          <div className="topbar-right">
            <button className="palette-trigger" onClick={() => setPalette(true)}>
              <IconSearch size={13} />
              <span>Jump to</span>
              <kbd>⌘K</kbd>
            </button>
            <span className={`live-pill${live ? ' on' : ''}`} title="Requests in the last minute">
              <span className="led" />
              {live} / min
            </span>
          </div>
        </header>

        <main className="content">
          {status?.configError && (
            <div className="banner bad">
              The configuration file has an error, so the last valid settings are in use. {status.configError}
            </div>
          )}
          {!status && error && <div className="banner bad">{error}</div>}
          <Page go={go} />
        </main>

        <SignalBar />
      </div>

      <Palette open={palette} onClose={() => setPalette(false)} />
      <Toaster />
    </div>
  );
}

function SignalBar() {
  const { recent, status } = useStore();
  const last = recent?.[0];
  return (
    <footer className="signalbar" aria-label="Live signal">
      <span className="signal-label"><span className="led on" />Signal</span>
      {last ? (
        <span className="signal-line">
          <span className="mono dim">{new Date(last.ts).toLocaleTimeString([], { hour12: false })}</span>
          <span className="sep">·</span>
          <span>{last.agent || last.token || 'local'}</span>
          <span className="sep">→</span>
          <span className="mono">{last.requested_model ?? 'unknown model'}</span>
          <span className={`status-tag ${last.status}`}>{last.http_status ?? last.status}</span>
          <span className="mono dim">{last.latency_ms != null ? `${last.latency_ms} ms` : '—'}</span>
        </span>
      ) : (
        <span className="signal-line dim">No requests recorded yet</span>
      )}
      <span className="signal-right">
        {status?.privacyMode === 'local-only' && <span className="chip neutral">local-only</span>}
        {status?.contentLogging && <span className="chip warn">content logging on</span>}
        <span className="dim mono">{status?.url ?? '—'}</span>
      </span>
    </footer>
  );
}
