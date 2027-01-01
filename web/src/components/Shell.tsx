import { t, label as localLabel } from '../i18n/index.ts';
import { useEffect, useRef, useState } from 'react';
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
  X,
} from 'lucide-react';
import { cn } from './ui.tsx';
import { UpdateBanner } from './UpdateBanner.tsx';
import type { SystemInfo } from '../lib/types.ts';
import { get } from '../lib/api.ts';
import { formatDuration } from '../lib/format.ts';

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/playground', label: 'Playground', icon: MessagesSquare },
  { to: '/providers', label: 'Providers', icon: Server },
  { to: '/routes', label: 'Routes', icon: RouteIcon },
  { to: '/requests', label: 'Requests', icon: Activity },
  { to: '/keys', label: 'API keys', icon: KeyRound },
  { to: '/mcp', label: 'MCP servers', icon: Plug },
  { to: '/clients', label: 'Clients', icon: Bot },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

export function Mark() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative flex h-8 w-8 items-center justify-center rounded-[10px] bg-gradient-to-br from-ember-400 to-ember-600 shadow-[0_8px_20px_-10px_rgba(255,138,61,0.9)]">
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="#1a0d03" strokeWidth="2.2" strokeLinecap="round">
          <path d="M6 18V6l12 12V6" />
        </svg>
      </div>
      <div className="leading-tight">
        <div className="text-[13.5px] font-semibold tracking-tight text-ink">Neverdark</div>
        <div className="text-[10.5px] uppercase tracking-[0.18em] text-slate-500">Gateway</div>
      </div>
    </div>
  );
}

const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 420;
const SIDEBAR_DEFAULT = 236;
const SIDEBAR_KEY = 'ndg.sidebarWidth';

function initialSidebarWidth(): number {
  let stored: number;
  try { stored = Number(localStorage.getItem(SIDEBAR_KEY)); }
  catch { return SIDEBAR_DEFAULT; }
  return Number.isFinite(stored) && stored >= SIDEBAR_MIN && stored <= SIDEBAR_MAX ? stored : SIDEBAR_DEFAULT;
}

export function Shell({ children, username, onSignOut }: { children: React.ReactNode; username: string; onSignOut: () => void }) {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(initialSidebarWidth);
  const resizing = useRef(false);
  const location = useLocation();

  useEffect(() => {
    try { localStorage.setItem(SIDEBAR_KEY, String(sidebarWidth)); }
    catch { /* Keep the current width for this session. */ }
  }, [sidebarWidth]);

  function startResize(event: React.PointerEvent<HTMLDivElement>) {
    resizing.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // capture is unavailable for pointers the browser no longer tracks
    }
  }

  function resize(event: React.PointerEvent<HTMLDivElement>) {
    if (!resizing.current) return;
    setSidebarWidth(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, document.dir === 'rtl' ? window.innerWidth - event.clientX : event.clientX)));
  }

  function endResize(event: React.PointerEvent<HTMLDivElement>) {
    resizing.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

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
        <button className="text-slate-500 hover:text-ink lg:hidden" onClick={() => setMobileOpen(false)}>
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
                isActive ? 'bg-ink/[0.06] text-ink' : 'text-slate-400 hover:bg-ink/[0.03] hover:text-slate-100',
              )
            }
          >
            {({ isActive }) => (
              <>
                <item.icon className={cn('h-4 w-4 shrink-0', isActive ? 'text-ember-400' : 'text-slate-500 group-hover:text-slate-300')} />
                <span className="min-w-0 break-words">{localLabel(item.label)}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-line px-4 py-3.5">
        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-mint-400" />
            {info ? `v${info.version}` : '—'}
          </span>
          <span>{t('Uptime')} · <bdi>{info ? formatDuration(info.uptimeMs) : '—'}</bdi></span>
        </div>
        <div className="mt-2 truncate font-mono text-[10.5px] text-slate-600">{info?.baseUrl ?? ''}</div>
        <div className="mt-3 flex items-center justify-between">
          <span className="truncate text-[11.5px] text-slate-500">{username}</span>
          <button onClick={onSignOut} className="text-[11.5px] text-slate-500 transition-colors hover:text-rose-400">
            {t('Sign out')}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-void">
      <aside
        style={{ width: sidebarWidth }}
        className="relative hidden shrink-0 border-e border-line bg-panel/60 lg:sticky lg:top-0 lg:block lg:h-screen lg:self-start"
      >
        {sidebar}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t('Resize sidebar')}
          title={t('Resize sidebar') + ' (← → / Home)'}
          tabIndex={0}
          aria-valuemin={SIDEBAR_MIN}
          aria-valuemax={SIDEBAR_MAX}
          aria-valuenow={sidebarWidth}
          onKeyDown={event => {
            if (event.key === 'Home') setSidebarWidth(SIDEBAR_DEFAULT);
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              const delta = (event.key === 'ArrowRight' ? 10 : -10) * (document.dir === 'rtl' ? -1 : 1);
              setSidebarWidth(width => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width + delta)));
            } else return;
            event.preventDefault();
          }}
          onPointerDown={startResize}
          onPointerMove={resize}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT)}
          className="absolute inset-y-0 -end-[3px] z-10 hidden w-[6px] cursor-col-resize transition-colors hover:bg-ember-500/40 active:bg-ember-500/60 lg:block"
        />
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="w-[248px] border-e border-line bg-panel">{sidebar}</div>
          <div className="flex-1 scrim" onClick={() => setMobileOpen(false)} />
        </div>
      ) : null}

      <main className="min-w-0 flex-1">
        <div className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-void/85 px-4 backdrop-blur lg:hidden">
          <button className="text-slate-400 hover:text-ink" onClick={() => setMobileOpen(true)}>
            <Menu className="h-5 w-5" />
          </button>
          <Mark />
        </div>
        <div className="grid-noise min-h-[calc(100vh-3.5rem)] lg:min-h-screen">
          <div className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            <UpdateBanner />
            {children}
          </div>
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
        {eyebrow ? <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-ember-400">{eyebrow}</div> : null}
        <h1 className="text-[22px] font-semibold tracking-tight text-ink">{localLabel(title)}</h1>
        {description ? <p className="mt-1.5 max-w-2xl text-[13.5px] leading-relaxed text-slate-500">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
