import { useApi } from '../api.ts';
import { Badge, Card, Empty, ErrorNote, Page, Table, ms, num, usd } from '../components.tsx';
import { RequestTable } from '../RequestTable.tsx';

export function Overview() {
  const status = useApi('status', 5000);
  const usage = useApi('usage?days=1', 5000);
  const requests = useApi<any[]>('requests?limit=8', 5000);
  const s = status.data;
  const t = usage.data?.totals;
  return (
    <Page title="Overview" intro="Activity recorded by this gateway in the last 24 hours.">
      <ErrorNote message={status.error} />
      {s && !s.providers.length && (
        <Card>
          <Empty title="No providers yet">
            <a href="#/providers">Add a provider</a>, then connect a coding agent on the <a href="#/agents">Agents</a> page.
          </Empty>
        </Card>
      )}
      <div className="stats">
        <Stat label="Requests" value={t ? num(t.requests) : '…'} />
        <Stat label="Errors" value={t?.requests ? num(t.errors) : '—'} />
        <Stat label="Average latency" value={t?.requests ? ms(t.latency_ms) : '—'} />
        <Stat
          label="Estimated cost"
          value={t?.requests ? usd(t.cost_usd) : '—'}
          note={t?.unknown_cost ? `${t.unknown_cost} request(s) with unknown cost not included` : undefined}
        />
      </div>
      {s && (
        <Card title="Gateway">
          <dl>
            <dt>Address for agents</dt><dd><code>{s.url}</code></dd>
            <dt>Privacy</dt><dd>{s.privacyMode === 'local-only' ? 'Local providers only' : 'Cloud providers allowed'}</dd>
            <dt>Prompt and reply history</dt><dd>{s.contentLogging ? 'Stored on this computer' : 'Not stored'}</dd>
            <dt>Secret protection</dt>
            <dd>{s.secretProtection === 'dpapi' ? 'Windows DPAPI' : <Badge tone="warn">{s.secretProtection} (no OS protection)</Badge>}</dd>
          </dl>
        </Card>
      )}
      {!!s?.health.length && (
        <Card title="Observed model health">
          <Table
            head={['Model', 'Circuit', 'Average response', 'Last error']}
            empty={null}
            rows={s.health.map((h: any) => ({
              key: h.model,
              cells: [
                h.model,
                <Badge tone={h.circuit === 'closed' ? 'good' : h.circuit === 'open' ? 'bad' : 'warn'}>{h.circuit}</Badge>,
                ms(h.latencyMs),
                h.circuit === 'closed' ? '—' : h.lastError,
              ],
            }))}
          />
        </Card>
      )}
      <Card title="Recent requests" actions={<a href="#/activity">All activity</a>}>
        <RequestTable requests={requests.data} />
      </Card>
    </Page>
  );
}

const Stat = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <div className="stat">
    <span className="muted">{label}</span>
    <strong>{value}</strong>
    {note && <small className="muted">{note}</small>}
  </div>
);
