import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.ts';
import { useStore } from '../lib/store.tsx';
import { toast } from '../ui/kit.tsx';
import { IconAgents, IconControl, IconFleet, IconPolicy, IconRoutes, IconSearch, IconSystem, IconTools, IconTopology, IconTraffic, IconBolt, IconCopy, IconRefresh } from '../ui/icons.tsx';

type Command = { id: string; label: string; group: string; hint?: string; run: () => void | Promise<void> };

const PAGES: [string, string, (p: { size?: number }) => ReactNode][] = [
  ['/', 'Control', IconControl],
  ['/topology', 'Topology', IconTopology],
  ['/traffic', 'Traffic', IconTraffic],
  ['/routes', 'Routes', IconRoutes],
  ['/fleet', 'Fleet', IconFleet],
  ['/agents', 'Agents', IconAgents],
  ['/tools', 'Tools', IconTools],
  ['/policy', 'Policy', IconPolicy],
  ['/system', 'System', IconSystem],
];

export function Palette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { status, refresh } = useStore();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setIndex(0);
      setTimeout(() => input.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const commands = useMemo<Command[]>(() => {
    const navigate = (path: string) => () => {
      history.pushState(null, '', path);
      dispatchEvent(new PopStateEvent('popstate'));
      onClose();
    };
    const list: Command[] = PAGES.map(([path, label, Icon]) => ({
      id: `go:${path}`,
      label,
      group: 'Go to',
      run: navigate(path),
    }));
    for (const provider of status?.providers ?? []) {
      list.push({
        id: `discover:${provider.id}`,
        label: `Discover models for ${provider.id}`,
        group: 'Provider',
        hint: provider.credential === 'missing' ? 'no credential stored' : provider.baseUrl,
        run: async () => {
          onClose();
          try {
            const r = await api(`providers/${encodeURIComponent(provider.id)}/discover`, 'POST');
            toast(`${provider.id} answered with ${r.models} model(s)`);
            void refresh('status');
          } catch (e: any) {
            toast(e.message, 'bad');
          }
        },
      });
    }
    list.push(
      {
        id: 'copy-url',
        label: 'Copy gateway address',
        group: 'Action',
        hint: status?.url,
        run: () => {
          void navigator.clipboard.writeText(status?.url ?? '');
          toast('Gateway address copied');
          onClose();
        },
      },
      {
        id: 'refresh',
        label: 'Refresh all data',
        group: 'Action',
        run: () => {
          void refresh('all');
          toast('Reloaded from the gateway');
          onClose();
        },
      },
    );
    return list;
  }, [status, onClose, refresh]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) => `${c.label} ${c.group} ${c.hint ?? ''}`.toLowerCase().includes(q));
  }, [commands, query]);

  if (!open) return null;

  const run = (c?: Command) => {
    if (!c) return;
    void c.run();
  };

  return (
    <div className="palette-layer" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-input">
          <IconSearch size={15} />
          <input
            ref={input}
            value={query}
            placeholder="Search workspaces, providers and actions…"
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIndex((i) => Math.min(i + 1, filtered.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(filtered[index]);
              } else if (e.key === 'Escape') onClose();
            }}
          />
          <kbd>esc</kbd>
        </div>
        <div className="palette-list">
          {filtered.length === 0 && <div className="palette-none">Nothing matches “{query}”.</div>}
          {filtered.map((c, i) => {
            const Icon = c.group === 'Provider' ? IconBolt : c.id === 'copy-url' ? IconCopy : c.id === 'refresh' ? IconRefresh : PAGES.find((p) => `go:${p[0]}` === c.id)?.[2] ?? IconControl;
            return (
              <button
                key={c.id}
                className={`palette-row${i === index ? ' on' : ''}`}
                onMouseEnter={() => setIndex(i)}
                onClick={() => run(c)}
              >
                <Icon size={14} />
                <span className="palette-label">{c.label}</span>
                <span className="palette-group">{c.group}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
