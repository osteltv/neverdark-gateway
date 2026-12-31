import { useMemo, useState } from 'react';
import { api, useApi } from '../api.ts';
import { clock, compact, dateTime, ms, usd } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Chip, Copy, Drawer, Empty, KV, PageHead, Panel, Segmented } from '../ui/kit.tsx';
import { IconTraffic } from '../ui/icons.tsx';

type Filter = 'all' | 'ok' | 'error' | 'blocked';

export function Traffic({ go }: { go: (path: string) => void }) {
  const { status, tokens } = useStore();
  const [rows, setRows] = useState<any[]>([]);
  const [cursor, setCursor] = useState<number | undefined>();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<any>();
  const [loading, setLoading] = useState(false);

  const page = useApi(`requests?limit=200${cursor ? `&before=${cursor}` : ''}`, 0);
  const merged = useMemo(() => {
    const seen = new Map<string, any>();
    for (const r of [...rows, ...(page.data ?? [])]) seen.set(r.id, r);
    return [...seen.values()].sort((a, b) => b.ts - a.ts);
  }, [rows, page.data]);

  const filtered = merged.filter((r) => {
    if (filter !== 'all' && r.status !== filter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [r.requested_model, r.provider, r.model, r.agent, r.token, r.protocol, r.error, String(r.http_status)]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  const loadOlder = () => {
    if (!merged.length) return;
    setLoading(true);
    setRows(merged);
    setCursor(merged[merged.length - 1].ts);
    setTimeout(() => setLoading(false), 400);
  };

  const token = (tokens ?? []).find((t: any) => !t.revoked)?.name ?? 'admin';
  const curl = `curl ${status?.url ?? 'http://127.0.0.1:3000'}/v1/chat/completions \\\n  -H "Authorization: Bearer <token>" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"<model or route>","messages":[{"role":"user","content":"hello"}]}'`;

  return (
    <>
      <PageHead
        eyebrow="Traffic"
        title="Every request the gateway served"
        sub="Recorded metadata only — prompts and completions stay out of the database unless content logging is enabled."
        actions={<Button onClick={() => go('/routes')}>Test a model name</Button>}
      />

      <div className="toolbar">
        <input className="input search" placeholder="Filter by model, provider, caller or error…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Segmented value={filter} onChange={setFilter} options={[{ id: 'all', label: 'All' }, { id: 'ok', label: 'OK' }, { id: 'error', label: 'Errors' }, { id: 'blocked', label: 'Blocked' }]} />
        <span className="toolbar-count">{filtered.length} shown · {merged.length} loaded</span>
      </div>

      <Panel>
        {!merged.length ? (
          <Empty
            icon={<IconTraffic size={20} />}
            title="No request has reached the gateway yet"
            body={<span>Send one with a gateway token and it appears here with its routing decision.</span>}
            action={<Copy value={curl} label="Copy curl example" />}
          />
        ) : (
          <>
            <table className="tbl dense">
              <thead>
                <tr>
                  <th>Time</th><th>Status</th><th>Caller</th><th>Requested</th><th>Served by</th>
                  <th>Protocol</th><th className="r">Latency</th><th className="r">Tokens</th><th className="r">Cost</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => setOpen(r)}>
                    <td className="mono dim">{clock(r.ts)}</td>
                    <td><span className={`status-tag ${r.status}`}>{r.http_status ?? r.status}</span></td>
                    <td>{r.agent || r.token || 'local'}</td>
                    <td className="mono">{r.requested_model ?? '—'}</td>
                    <td className="mono dim">{r.provider ? `${r.provider}/${r.model}` : 'not routed'}</td>
                    <td className="dim">{r.protocol}</td>
                    <td className="r mono">{r.latency_ms != null ? ms(r.latency_ms) : '—'}</td>
                    <td className="r mono dim">{r.input_tokens == null && r.output_tokens == null ? 'unknown' : `${compact((r.input_tokens ?? 0) + (r.output_tokens ?? 0))}`}</td>
                    <td className="r mono dim">{r.cost_usd == null ? 'unknown' : usd(r.cost_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="table-foot">
              <Button size="sm" onClick={loadOlder} busy={loading}>Load older</Button>
              <span className="dim small">Retention is set in Policy. Token {token} is used in the example above.</span>
            </div>
          </>
        )}
      </Panel>

      <RequestDrawer row={open} onClose={() => setOpen(undefined)} />
    </>
  );
}

function RequestDrawer({ row, onClose }: { row: any; onClose: () => void }) {
  const [content, setContent] = useState<any>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!row) return null;

  const load = async () => {
    setBusy(true);
    setError('');
    try {
      const stored = await api(`requests/${encodeURIComponent(row.id)}/content`);
      if (stored) setContent(stored);
      else setError('Nothing was stored for this request: content logging was off when it ran.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  let attempts: any[] = [];
  try {
    attempts = row.attempts ? JSON.parse(row.attempts) : [];
  } catch {
    attempts = [];
  }
  let adaptations: string[] = [];
  try {
    adaptations = row.adaptations ? JSON.parse(row.adaptations) : [];
  } catch {
    adaptations = row.adaptations ? [String(row.adaptations)] : [];
  }

  return (
    <Drawer
      open
      onClose={onClose}
      wide
      title={<span className="mono">{row.requested_model ?? 'request'}</span>}
      sub={<span className="mono dim">{row.id}</span>}
    >
      <div className="drawer-section">
        <KV
          items={[
            ['Time', dateTime(row.ts)],
            ['Outcome', <span className={`status-tag ${row.status}`}>{row.http_status ?? row.status}</span>],
            ['Caller', `${row.agent ? `${row.agent} (agent)` : row.token ?? 'local'}${row.protocol ? ` · ${row.protocol}` : ''}`],
            ['Requested model', <span className="mono">{row.requested_model ?? '—'}</span>],
            ['Served by', <span className="mono">{row.provider ? `${row.provider}/${row.model}` : 'nothing — the request was not routed'}</span>],
            ['Streamed', row.stream ? 'yes' : 'no'],
            ['Latency', row.latency_ms != null ? ms(row.latency_ms) : 'not measured'],
            ['Time to first token', row.ttft_ms != null ? ms(row.ttft_ms) : 'not measured'],
            ['Retries', String(row.retries ?? 0)],
            ['Tool calls', String(row.tool_calls ?? 0)],
          ]}
        />
      </div>

      <div className="drawer-section">
        <div className="eyebrow">Usage</div>
        <KV
          items={[
            ['Input tokens', row.input_tokens == null ? 'Unknown — the provider reported none' : compact(row.input_tokens)],
            ['Output tokens', row.output_tokens == null ? 'Unknown — the provider reported none' : compact(row.output_tokens)],
            ['Cache read / write', `${row.cache_read_tokens ?? '—'} / ${row.cache_write_tokens ?? '—'}`],
            ['Cost', row.cost_usd == null ? 'Unknown — no price is known for this model' : `${usd(row.cost_usd)} (${row.cost_source ?? 'unknown source'})`],
          ]}
        />
      </div>

      {attempts.length > 0 && (
        <div className="drawer-section">
          <div className="eyebrow">Routing trace</div>
          <ol className="attempts">
            {attempts.map((a, i) => (
              <li key={i} className={a.error ? 'bad' : 'ok'}>
                <span className="mono">{i + 1}. {a.provider ?? a.ref ?? 'target'}{a.model ? `/${a.model}` : ''}</span>
                <span className="dim">{a.status ? `HTTP ${a.status}` : ''} {a.ms != null ? `· ${a.ms} ms` : ''}</span>
                {a.error && <span className="attempt-error">{a.error}</span>}
              </li>
            ))}
          </ol>
        </div>
      )}

      {adaptations.length > 0 && (
        <div className="drawer-section">
          <div className="eyebrow">Protocol adaptations</div>
          <div className="chips">{adaptations.map((a, i) => <Chip key={i} tone="warn">{a}</Chip>)}</div>
        </div>
      )}

      {row.error && (
        <div className="drawer-section">
          <div className="eyebrow">Error</div>
          <pre className="code bad">{row.error}</pre>
        </div>
      )}

      <div className="drawer-section">
        <div className="eyebrow">Stored content</div>
        {content ? (
          <>
            <pre className="code">{pretty(content.request)}</pre>
            <pre className="code">{pretty(content.response)}</pre>
          </>
        ) : error ? (
          <p className="muted small">{error}</p>
        ) : (
          <div className="row gap">
            <Button size="sm" onClick={load} busy={busy}>Load content</Button>
            <span className="muted small">Only available when content logging was enabled for this request.</span>
          </div>
        )}
      </div>
    </Drawer>
  );
}

const pretty = (v: unknown) => {
  if (v == null) return 'null';
  try {
    return JSON.stringify(typeof v === 'string' ? JSON.parse(v) : v, null, 2);
  } catch {
    return String(v);
  }
};
