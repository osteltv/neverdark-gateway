import { Badge, Empty, Table, ms, num, usd } from './components.tsx';

export const statusTone = (s: string) => (s === 'ok' ? 'good' : s === 'error' ? 'bad' : 'warn') as 'good' | 'bad' | 'warn';

export function RequestTable({ requests, onSelect }: { requests: any[] | undefined; onSelect?: (r: any) => void }) {
  if (!requests) return <p className="muted">Loading…</p>;
  return (
    <Table
      head={['Time', 'Agent', 'Asked for', 'Served by', 'Status', 'Tokens in / out', 'Cost', 'Latency']}
      empty={<Empty title="No requests yet">Requests appear here once an agent or app uses the gateway.</Empty>}
      rows={requests.map((r) => ({
        key: r.id,
        onClick: onSelect && (() => onSelect(r)),
        cells: [
          new Date(r.ts).toLocaleString(),
          r.agent ?? 'Unknown',
          r.requested_model,
          r.provider ? `${r.provider}/${r.model}` : '—',
          <Badge tone={statusTone(r.status)}>{r.status}</Badge>,
          `${num(r.input_tokens)} / ${num(r.output_tokens)}`,
          <span title={r.cost_source ?? undefined}>{usd(r.cost_usd)}{r.cost_source === 'estimated' ? ' est.' : ''}</span>,
          ms(r.latency_ms),
        ],
      }))}
    />
  );
}
