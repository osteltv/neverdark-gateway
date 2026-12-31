import { useApi } from '../api.ts';
import { ago, compact, duration, ms, num, usd } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Chip, Copy, Dot, Empty, KV, Panel, PageHead, Sparkline, Stat, Unknown } from '../ui/kit.tsx';
import { IconAlert, IconArrowUpRight, IconBolt, IconLock, IconPulse } from '../ui/icons.tsx';

type Attention = { tone: 'bad' | 'warn' | 'info'; title: string; detail: string; path?: string; label?: string };

export function Control({ go }: { go: (path: string) => void }) {
  const { status, recent, agents, refresh } = useStore();
  const config = useApi('config');
  const usage = useApi('usage?days=7', 20_000);
  const models = useApi('models', 30_000);

  const providers = status?.providers ?? [];
  const missing = providers.filter((p: any) => p.credential === 'missing');
  const modelsByProvider = new Map<string, number>();
  for (const m of models.data ?? []) {
    if (m.kind !== 'model') continue;
    const id = String(m.id).split('/')[0];
    modelsByProvider.set(id, (modelsByProvider.get(id) ?? 0) + 1);
  }
  const unhealthy = (status?.health ?? []).filter((h: any) => h.circuit !== 'closed');
  const connectedAgents = (agents ?? []).filter((a: any) => a.connected).length;

  const attention: Attention[] = [];
  if (status?.configError) attention.push({ tone: 'bad', title: 'Configuration error', detail: status.configError, path: '/system', label: 'Inspect' });
  if (!providers.length) attention.push({ tone: 'warn', title: 'No provider configured', detail: 'Add a provider before any model can serve a request.', path: '/fleet', label: 'Add provider' });
  for (const p of missing) attention.push({ tone: 'warn', title: `${p.id} has no credential`, detail: 'Requests to this provider will fail until a key is stored.', path: '/fleet', label: 'Store key' });
  for (const p of providers) {
    if (!modelsByProvider.get(p.id)) attention.push({ tone: 'info', title: `${p.id} has no discovered models`, detail: 'Run discovery so the gateway knows what this provider offers.', path: '/fleet', label: 'Discover' });
  }
  for (const h of unhealthy) attention.push({ tone: h.circuit === 'open' ? 'bad' : 'warn', title: `Circuit ${h.circuit}: ${h.model}`, detail: h.lastError ?? 'Recent failures tripped the breaker.', path: '/fleet', label: 'Inspect' });
  if (status?.pendingApprovals) attention.push({ tone: 'warn', title: `${status.pendingApprovals} tool call(s) awaiting approval`, detail: 'An agent is blocked until you decide.', path: '/tools', label: 'Review' });
  if (!connectedAgents) attention.push({ tone: 'info', title: 'No agent connected', detail: 'Connect a coding agent to route its traffic through the gateway.', path: '/agents', label: 'Connect' });

  const totals = usage.data?.totals;
  const days: { key: string; requests: number; errors: number }[] = usage.data?.byDay ?? [];
  const errorRate = totals?.requests ? `${Math.round((totals.errors / totals.requests) * 100)}%` : 'Unknown';

  return (
    <>
      <PageHead
        eyebrow="Local control plane"
        title="Gateway"
        sub={!status ? 'Waiting for the gateway to answer.' : !config.data ? 'Reading configuration…' : `Serving ${providers.length} provider${providers.length === 1 ? '' : 's'} and ${Object.keys(config.data.routes ?? {}).length} route${Object.keys(config.data.routes ?? {}).length === 1 ? '' : 's'} from this machine.`}
        actions={<Button onClick={() => void refresh('all')}>Refresh</Button>}
      />

      <div className="hero">
        <div className="hero-main">
          <div className="hero-label">Endpoint</div>
          <div className="hero-url">{status?.url ?? '—'}</div>
          <div className="hero-chips">
            <Chip tone="neutral">v{status?.version ?? '—'}</Chip>
            <Chip tone="neutral">up {status ? duration(status.uptimeSeconds) : '—'}</Chip>
            <Chip tone={status?.privacyMode === 'local-only' ? 'ok' : 'neutral'}>
              <IconLock size={11} /> {status?.privacyMode === 'local-only' ? 'local-only' : 'privacy any'}
            </Chip>
            <Chip tone={status?.contentLogging ? 'warn' : 'neutral'}>{status?.contentLogging ? 'content logging on' : 'no content stored'}</Chip>
            <Chip tone={status?.secretProtection === 'dpapi' ? 'ok' : 'warn'}>secrets: {status?.secretProtection ?? '—'}</Chip>
          </div>
          <div className="hero-copy"><Copy value={status?.url ?? ''} label="Copy endpoint" /></div>
        </div>
        <div className="hero-side">
          <div className="hero-side-head">
            <span>Requests · 7 days</span>
            <span className="mono dim">{num(totals?.requests)}</span>
          </div>
          <Sparkline points={days.map((d) => d.requests)} height={56} />
          <div className="hero-side-foot">
            <span>{days.length ? `${days[0].key} → ${days.at(-1)!.key}` : 'No recorded days'}</span>
            <span className="mono">{errorRate} errors</span>
          </div>
        </div>
      </div>

      <div className="stat-strip">
        <Stat label="Requests" value={num(totals?.requests)} hint="last 7 days" />
        <Stat label="Errors" value={num(totals?.errors)} hint={errorRate} tone={totals?.errors ? 'bad' : undefined} />
        <Stat label="Input tokens" value={totals?.input_tokens == null ? <Unknown /> : compact(totals.input_tokens)} hint="reported by providers" />
        <Stat label="Output tokens" value={totals?.output_tokens == null ? <Unknown /> : compact(totals.output_tokens)} hint="reported by providers" />
        <Stat label="Cost" value={totals?.cost_usd == null ? <Unknown why="No priced request was recorded" /> : usd(totals.cost_usd)} hint={totals?.unknown_cost ? `${totals.unknown_cost} unpriced` : 'from model pricing'} />
        <Stat label="Avg latency" value={totals?.latency_ms == null ? <Unknown /> : ms(totals.latency_ms)} hint={totals?.ttft_ms != null ? `${ms(totals.ttft_ms)} to first token` : 'no stream measured'} />
      </div>

      <div className="cols-2">
        <Panel title="Needs attention" meta={attention.length ? `${attention.length} item${attention.length === 1 ? '' : 's'}` : 'clear'} pad>
          {attention.length === 0 ? (
            <Empty icon={<IconPulse size={18} />} title="Nothing needs you right now" body="Every configured provider has a credential and the breakers are closed." />
          ) : (
            <ul className="attention">
              {attention.map((a, i) => (
                <li key={i} className={`attention-row ${a.tone}`}>
                  <span className="attention-icon">{a.tone === 'info' ? <IconBolt size={14} /> : <IconAlert size={14} />}</span>
                  <div className="attention-text">
                    <div className="attention-title">{a.title}</div>
                    <div className="attention-detail">{a.detail}</div>
                  </div>
                  {a.path && (
                    <Button size="sm" onClick={() => go(a.path!)}>
                      {a.label} <IconArrowUpRight size={12} />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Fleet" meta={`${providers.length} provider${providers.length === 1 ? '' : 's'}`} actions={<Button size="sm" onClick={() => go('/fleet')}>Open</Button>}>
          {providers.length === 0 ? (
            <Empty title="No providers yet" body="Configure a provider to give the gateway somewhere to send traffic." action={<Button size="sm" variant="primary" onClick={() => go('/fleet')}>Add provider</Button>} />
          ) : (
            <ul className="mini-list">
              {providers.map((p: any) => {
                const health = (status?.health ?? []).filter((h: any) => h.model.startsWith(`${p.id}/`));
                const open = health.some((h: any) => h.circuit === 'open');
                const tone = !p.enabled ? 'neutral' : open ? 'bad' : p.credential === 'stored' ? 'ok' : p.credential === 'missing' ? 'warn' : 'neutral';
                return (
                  <li key={p.id} className="mini-row">
                    <Dot tone={tone} />
                    <div className="mini-main">
                      <span className="mini-name">{p.id}</span>
                      <span className="mini-sub">{p.local ? 'local' : 'cloud'} · {p.credential === 'stored' ? 'credential stored' : p.credential === 'missing' ? 'credential missing' : 'no credential needed'}</span>
                    </div>
                    <span className="mini-value mono">{modelsByProvider.get(p.id) ?? 0} model{modelsByProvider.get(p.id) === 1 ? '' : 's'}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <div className="cols-2 wide-left">
        <Panel
          title="Recent requests"
          meta={recent?.length ? `${recent.length} recorded` : 'none'}
          actions={<Button size="sm" onClick={() => go('/traffic')}>All traffic</Button>}
        >
          {!recent?.length ? (
            <Empty title="The gateway has not served a request yet" body="Point a client at the endpoint above with a gateway token and its requests appear here." />
          ) : (
            <table className="tbl dense">
              <thead>
                <tr><th>Time</th><th>Caller</th><th>Requested</th><th>Served by</th><th className="r">Latency</th><th className="r">Status</th></tr>
              </thead>
              <tbody>
                {recent.slice(0, 7).map((r: any) => (
                  <tr key={r.id} className="clickable" onClick={() => go('/traffic')}>
                    <td className="mono dim">{new Date(r.ts).toLocaleTimeString([], { hour12: false })}</td>
                    <td>{r.agent || r.token || 'local'}</td>
                    <td className="mono">{r.requested_model ?? '—'}</td>
                    <td className="mono dim">{r.provider ? `${r.provider}/${r.model}` : 'not routed'}</td>
                    <td className="r mono">{r.latency_ms != null ? ms(r.latency_ms) : '—'}</td>
                    <td className="r"><span className={`status-tag ${r.status}`}>{r.http_status ?? r.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <Panel title="Routes" meta={`${Object.keys(config.data?.routes ?? {}).length}`} actions={<Button size="sm" onClick={() => go('/routes')}>Edit</Button>}>
          {Object.keys(config.data?.routes ?? {}).length === 0 ? (
            <Empty title="No routes defined" body="A route maps one model name to an ordered list of targets." action={<Button size="sm" onClick={() => go('/routes')}>Create route</Button>} />
          ) : (
            <ul className="mini-list">
              {Object.entries<any>(config.data.routes).map(([name, r]) => (
                <li key={name} className="mini-row">
                  <div className="mini-main">
                    <span className="mini-name mono">{name}</span>
                    <span className="mini-sub">{r.targets.join(' → ')}</span>
                  </div>
                  <Chip tone="neutral">{r.strategy ?? 'priority'}</Chip>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Runtime facts" pad>
        <KV
          items={[
            ['Data directory', <span className="mono">{status?.dataDir ?? '—'}</span>],
            ['Config version', <span className="mono">{status?.configVersion ?? '—'}</span>],
            ['MCP servers', `${(status?.mcpServers ?? []).length} configured`],
            ['Agents connected', `${connectedAgents} of ${(agents ?? []).length}`],
            ['Last request', recent?.[0] ? ago(recent[0].ts) : 'none recorded'],
            ['Tool calls', num(totals?.tool_calls)],
          ]}
        />
      </Panel>
    </>
  );
}
