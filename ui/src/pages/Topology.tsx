import { useMemo, useState } from 'react';
import { useApi } from '../api.ts';
import { ago, ms, windowMs } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Dot, Empty, KV, PageHead, Panel, Segmented } from '../ui/kit.tsx';
import { IconArrowUpRight, IconTopology } from '../ui/icons.tsx';

type Kind = 'agent' | 'route' | 'provider';
type Node = { id: string; kind: Kind; label: string; sub: string; tone: 'ok' | 'warn' | 'bad' | 'neutral'; y: number };
type Edge = { from: string; to: string; count: number; structural: boolean };

const H = 560;
const ANCHOR = { agent: 300, route: 350, routeR: 650, provider: 700 };

export function Topology({ go }: { go: (path: string) => void }) {
  const { agents, status } = useStore();
  const config = useApi('config');
  const requests = useApi('requests?limit=500', 10_000);
  const [win, setWin] = useState<'1h' | '24h' | '7d'>('24h');
  const [selected, setSelected] = useState<string>('');
  const [hovered, setHovered] = useState<string>('');

  const cfg = config.data;
  const since = Date.now() - windowMs[win];
  const rows = useMemo(() => (requests.data ?? []).filter((r: any) => r.ts >= since), [requests.data, since]);

  const model = useMemo(() => {
    const routes: Record<string, any> = cfg?.routes ?? {};
    const providers: Record<string, any> = cfg?.providers ?? {};
    const traffic = new Map<string, number>();
    const calls = new Map<string, number>();
    const edges = new Map<string, Edge>();

    const bump = (from: string, to: string, structural = false) => {
      const key = `${from}→${to}`;
      const e = edges.get(key) ?? { from, to, count: 0, structural };
      if (!structural) e.count += 1;
      edges.set(key, e);
    };

    for (const r of rows) {
      const caller = r.agent || r.token || 'local';
      calls.set(caller, (calls.get(caller) ?? 0) + 1);
      const target = r.requested_model ?? '';
      if (routes[target]) {
        traffic.set(`route:${target}`, (traffic.get(`route:${target}`) ?? 0) + 1);
        bump(caller, target);
      } else if (providers[String(target).split('/')[0]]) {
        const provider = String(target).split('/')[0];
        traffic.set(`provider:${provider}`, (traffic.get(`provider:${provider}`) ?? 0) + 1);
        bump(caller, provider);
      } else if (r.provider) {
        traffic.set(`provider:${r.provider}`, (traffic.get(`provider:${r.provider}`) ?? 0) + 1);
        bump(caller, r.provider);
      }
    }

    for (const [name, route] of Object.entries<any>(routes)) {
      for (const target of route.targets ?? []) {
        const provider = String(target).split('/')[0];
        if (!providers[provider]) continue;
        const used = rows.filter((r: any) => r.requested_model === name && r.provider === provider).length;
        const key = `${name}→${provider}`;
        const e = edges.get(key) ?? { from: name, to: provider, count: 0, structural: true };
        e.count = Math.max(e.count, used);
        if (used) e.structural = false;
        edges.set(key, e);
      }
    }

    const agentIds = new Set<string>(rows.map((r: any) => r.agent || r.token || 'local'));
    for (const a of agents ?? []) if (a.connected) agentIds.add(a.id);

    const place = (items: Omit<Node, 'y'>[]): Node[] => {
      const gap = H / Math.max(items.length, 1);
      return items.map((n, i) => ({ ...n, y: items.length === 1 ? H / 2 : gap * (i + 0.5) }));
    };

    const agentNodes = place(
      [...agentIds].map((id) => {
        const profile = (agents ?? []).find((a: any) => a.id === id);
        return {
          id, kind: 'agent' as Kind, label: id,
          sub: profile ? (profile.connected ? `connected${profile.connected.model ? ` · ${profile.connected.model}` : ''}` : 'not connected') : 'caller from traffic',
          tone: (profile?.connected ? 'ok' : profile ? 'warn' : 'neutral') as Node['tone'],
        };
      }),
    );
    const routeNodes = place(
      Object.keys(routes).map((name) => ({
        id: name, kind: 'route' as Kind, label: name,
        sub: `${(routes[name].targets ?? []).length} target${(routes[name].targets ?? []).length === 1 ? '' : 's'} · ${routes[name].strategy ?? 'priority'}`,
        tone: 'neutral' as Node['tone'],
      })),
    );
    const providerNodes = place(
      Object.entries<any>(providers).map(([id, p]) => {
        const live = (status?.providers ?? []).find((s: any) => s.id === id);
        const open = (status?.health ?? []).some((h: any) => h.model.startsWith(`${id}/`) && h.circuit === 'open');
        const credential = !live ? 'state unknown' : live.credential === 'stored' ? 'credential stored' : live.credential === 'missing' ? 'credential missing' : 'no credential needed';
        return {
          id, kind: 'provider' as Kind, label: id,
          sub: `${p.local ? 'local' : 'cloud'} · ${p.enabled === false ? 'disabled' : credential}`,
          tone: (p.enabled === false ? 'neutral' : open ? 'bad' : 'ok') as Node['tone'],
        };
      }),
    );
    return { agentNodes, routeNodes, providerNodes, edges: [...edges.values()], traffic, calls };
  }, [cfg, rows, agents, status]);

  const nodes = [...model.agentNodes, ...model.routeNodes, ...model.providerNodes];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const selectedNode = byId.get(selected);
  const empty = !model.agentNodes.length && !model.routeNodes.length && !model.providerNodes.length;
  const maxCount = Math.max(1, ...model.edges.map((e) => e.count));
  const total = rows.length;

  const x = (kind: Kind, side: 'l' | 'r') =>
    kind === 'agent' ? ANCHOR.agent : kind === 'route' ? (side === 'l' ? ANCHOR.route : ANCHOR.routeR) : ANCHOR.provider;

  return (
    <>
      <PageHead
        eyebrow="Topology"
        title="How traffic reaches your providers"
        sub="Agents on the left, routing policy in the middle, providers on the right. Line weight is observed volume; a faint line has no traffic yet."
        actions={<Segmented value={win} onChange={setWin} options={[{ id: '1h', label: '1h' }, { id: '24h', label: '24h' }, { id: '7d', label: '7d' }]} />}
      />

      {empty ? (
        <Panel pad>
          <Empty icon={<IconTopology size={20} />} title="Nothing to map yet" body="Configure a provider and connect an agent — the graph is drawn from your real configuration and recorded traffic." action={<Button variant="primary" onClick={() => go('/fleet')}>Add a provider</Button>} />
        </Panel>
      ) : (
        <div className="topo-wrap">
          <div className="topo-canvas" style={{ height: H }}>
            <div className="topo-col-heads">
              <span>Agents · {model.agentNodes.length}</span>
              <span>Routes · {model.routeNodes.length}</span>
              <span>Providers · {model.providerNodes.length}</span>
            </div>
            <svg className="topo-edges" viewBox={`0 0 1000 ${H}`} preserveAspectRatio="none" style={{ height: H }}>
              {model.edges.map((e) => {
                const from = byId.get(e.from);
                const to = byId.get(e.to);
                if (!from || !to) return null;
                const x1 = x(from.kind, 'r');
                const x2 = x(to.kind, 'l');
                const mx = (x1 + x2) / 2;
                const hot = e.count > 0;
                const width = 0.6 + (e.count / maxCount) * 3;
                const active = hovered === e.from || hovered === e.to || selected === e.from || selected === e.to;
                return (
                  <path
                    key={`${e.from}→${e.to}`}
                    d={`M${x1},${from.y} C${mx},${from.y} ${mx},${to.y} ${x2},${to.y}`}
                    className={`topo-edge${hot ? ' hot' : ''}${active ? ' active' : ''}`}
                    style={{ strokeWidth: hot ? width : 0.8 }}
                    vectorEffect="non-scaling-stroke"
                  >
                    <title>{`${e.from} → ${e.to}: ${e.count} request(s)`}</title>
                  </path>
                );
              })}
            </svg>
            {model.routeNodes.length === 0 && (
              <button className="topo-col-empty" onClick={() => go('/routes')}>
                No route defined
                <span>Direct provider/model calls pass through this column</span>
              </button>
            )}
            {model.agentNodes.map((n) => <NodeCard key={`a-${n.id}`} node={n} side="agent" count={model.calls.get(n.id) ?? 0} onHover={setHovered} onSelect={setSelected} selected={selected} />)}
            {model.routeNodes.map((n) => <NodeCard key={`r-${n.id}`} node={n} side="route" count={model.traffic.get(`route:${n.id}`) ?? 0} onHover={setHovered} onSelect={setSelected} selected={selected} />)}
            {model.providerNodes.map((n) => <NodeCard key={`p-${n.id}`} node={n} side="provider" count={model.traffic.get(`provider:${n.id}`) ?? 0} onHover={setHovered} onSelect={setSelected} selected={selected} />)}
          </div>

          <aside className="topo-side">
            {!selectedNode ? (
              <div className="topo-inspect">
                <div className="eyebrow">Inspector</div>
                <p className="muted">Select a node to see its real configuration, traffic and health.</p>
                <KV
                  items={[
                    ['Window', win],
                    ['Requests in window', String(total)],
                    ['Callers', String(model.agentNodes.length)],
                    ['Active edges', String(model.edges.filter((e) => e.count > 0).length)],
                  ]}
                />
                {total === 0 && <p className="muted small">No request was recorded in this window, so every line is structural only.</p>}
              </div>
            ) : (
              <NodeDetail node={selectedNode} go={go} model={model} rows={rows} config={cfg} agents={agents ?? []} />
            )}
          </aside>
        </div>
      )}
    </>
  );
}

function NodeCard({ node, side, count, onSelect, onHover, selected }: {
  node: Node; side: Kind; count: number; onSelect: (id: string) => void; onHover: (id: string) => void; selected: string;
}) {
  const left = side === 'agent' ? '0%' : side === 'route' ? '35%' : '70%';
  return (
    <button
      className={`topo-node ${node.kind}${selected === node.id ? ' selected' : ''}`}
      style={{ left, top: node.y }}
      onClick={() => onSelect(node.id)}
      onMouseEnter={() => onHover(node.id)}
      onMouseLeave={() => onHover('')}
    >
      <span className="topo-node-top">
        <Dot tone={node.tone} />
        <span className="topo-node-label">{node.label}</span>
        {count > 0 && <span className="topo-count">{count}</span>}
      </span>
      <span className="topo-node-sub">{node.sub}</span>
    </button>
  );
}

function NodeDetail({ node, go, model, rows, config, agents }: {
  node: Node; go: (p: string) => void; model: any; rows: any[]; config: any; agents: any[];
}) {
  if (node.kind === 'agent') {
    const profile = agents.find((a) => a.id === node.id);
    const mine = rows.filter((r) => (r.agent || r.token || 'local') === node.id);
    return (
      <div className="topo-inspect">
        <div className="eyebrow">Agent</div>
        <h3 className="mono">{node.id}</h3>
        <KV
          items={[
            ['State', profile ? (profile.connected ? 'connected' : 'not connected') : 'seen in traffic only'],
            ['Model traffic', profile?.connected?.model ?? 'not routed through the gateway'],
            ['Requests in window', String(mine.length)],
            ['Last request', mine[0] ? ago(mine[0].ts) : 'none'],
            ['Last authenticated', profile?.lastAuthenticated ? ago(profile.lastAuthenticated) : 'never'],
            ['Config files', profile?.connected?.files?.length ? `${profile.connected.files.length} written` : 'none'],
          ]}
        />
        <Button size="sm" onClick={() => go('/agents')}>Manage in Agents <IconArrowUpRight size={12} /></Button>
      </div>
    );
  }
  if (node.kind === 'route') {
    const route = config?.routes?.[node.id];
    const mine = rows.filter((r) => r.requested_model === node.id);
    return (
      <div className="topo-inspect">
        <div className="eyebrow">Route</div>
        <h3 className="mono">{node.id}</h3>
        <KV
          items={[
            ['Strategy', route?.strategy ?? 'priority'],
            ['Privacy', route?.privacy ?? 'any'],
            ['Targets', (route?.targets ?? []).length],
            ['Requests in window', String(mine.length)],
            ['Avg latency', mine.length ? ms(Math.round(mine.reduce((s, r) => s + (r.latency_ms ?? 0), 0) / mine.length)) : 'no data'],
          ]}
        />
        <ul className="target-list">
          {(route?.targets ?? []).map((t: string) => (
            <li key={t} className="mono">{t}</li>
          ))}
        </ul>
        <Button size="sm" onClick={() => go('/routes')}>Edit route <IconArrowUpRight size={12} /></Button>
      </div>
    );
  }
  const provider = config?.providers?.[node.id];
  const mine = rows.filter((r) => r.provider === node.id);
  return (
    <div className="topo-inspect">
      <div className="eyebrow">Provider</div>
      <h3 className="mono">{node.id}</h3>
      <KV
        items={[
          ['Protocol', provider?.type ?? 'unknown'],
          ['Endpoint', <span className="mono small">{provider?.baseUrl ?? '—'}</span>],
          ['Credential', provider?.keyRef ? 'referenced' : 'not required'],
          ['Scope', provider?.local ? 'runs on your network' : 'cloud'],
          ['Requests in window', String(mine.length)],
          ['Last request', mine[0] ? ago(mine[0].ts) : 'none'],
        ]}
      />
      <Button size="sm" onClick={() => go('/fleet')}>Open in Fleet <IconArrowUpRight size={12} /></Button>
    </div>
  );
}
