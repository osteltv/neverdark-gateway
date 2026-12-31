import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Activity,
  Bot,
  KeyRound,
  LayoutDashboard,
  MessagesSquare,
  Menu,
  Plug,
  Route as RouteIcon,
  Server,
  Settings as SettingsIcon,
  Sparkles,
  X,
} from 'lucide-react';
import { cn } from './ui.tsx';
import type { SystemInfo } from '../lib/types.ts';
import { get } from '../lib/api.ts';
import { formatDuration } from '../lib/format.ts';

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/jael', label: 'Jael', icon: Sparkles },
  { to: '/playground', label: 'Playground', icon: MessagesSquare },
  { to: '/providers', label: 'Providers', icon: Server },
  { to: '/routes', label: 'Routes', icon: RouteIcon },
  { to: '/requests', label: 'Requests', icon: Activity },
  { to: '/keys', label: 'API keys', icon: KeyRound },
  { to: '/mcp', label: 'MCP servers', icon: Plug },
  { to: '/agents', label: 'Agents & SDKs', icon: Bot },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

function Mark() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative flex h-8 w-8 items-center justify-center rounded-[10px] bg-gradient-to-br from-ember-400 to-ember-600 shadow-[0_8px_20px_-10px_rgba(255,138,61,0.9)]">
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="#1a0d03" strokeWidth="2.2" strokeLinecap="round">
          <path d="M6 18V6l12 12V6" />
        </svg>
      </div>
      <div className="leading-tight">
        <div className="text-[13.5px] font-semibold tracking-tight text-white">Neverdark</div>
        <div className="text-[10.5px] uppercase tracking-[0.18em] text-slate-500">Gateway</div>
      </div>
    </div>
  );
}

export function Shell({ children, username, onSignOut }: { children: React.ReactNode; username: string; onSignOut: () => void }) {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    let cancelled = false;
    get<SystemInfo>('/api/system/info')
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [location.pathname]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between px-5">
        <Mark />
        <button className="text-slate-500 hover:text-white lg:hidden" onClick={() => setMobileOpen(false)}>
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-3">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                'group flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-colors',
                isActive ? 'bg-white/[0.06] text-white' : 'text-slate-400 hover:bg-white/[0.03] hover:text-slate-100',
              )
            }
          >
            {({ isActive }) => (
              <>
                <item.icon className={cn('h-4 w-4 shrink-0', isActive ? 'text-ember-400' : 'text-slate-500 group-hover:text-slate-300')} />
                <span className="truncate">{item.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-line px-4 py-3.5">
        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-mint-400" />
            v{info?.version ?? '0.1.0'}
          </span>
          <span>{info ? formatDuration(info.uptimeMs) : '—'} up</span>
        </div>
        <div className="mt-2 truncate font-mono text-[10.5px] text-slate-600">{info?.baseUrl ?? ''}</div>
        <div className="mt-3 flex items-center justify-between">
          <span className="truncate text-[11.5px] text-slate-500">{username}</span>
          <button onClick={onSignOut} className="text-[11.5px] text-slate-500 transition-colors hover:text-rose-400">
            Sign out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-full min-h-screen bg-void">
      <aside className="hidden w-[236px] shrink-0 border-r border-line bg-panel/60 lg:block">{sidebar}</aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="w-[248px] border-r border-line bg-panel">{sidebar}</div>
          <div className="flex-1 bg-black/60" onClick={() => setMobileOpen(false)} />
        </div>
      ) : null}

      <main className="min-w-0 flex-1">
        <div className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-void/85 px-4 backdrop-blur lg:hidden">
          <button className="text-slate-400 hover:text-white" onClick={() => setMobileOpen(true)}>
            <Menu className="h-5 w-5" />
          </button>
          <Mark />
        </div>
        <div className="grid-noise min-h-[calc(100vh-3.5rem)] lg:min-h-screen">
          <div className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
        </div>
      </main>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow ? <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-ember-500/80">{eyebrow}</div> : null}
        <h1 className="text-[22px] font-semibold tracking-tight text-white">{title}</h1>
        {description ? <p className="mt-1.5 max-w-2xl text-[13.5px] leading-relaxed text-slate-500">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
