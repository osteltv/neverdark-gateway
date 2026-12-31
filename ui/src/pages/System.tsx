import { useState } from 'react';
import { api, updateConfig, useApi } from '../api.ts';
import { duration } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Chip, Copy, Dot, Field, KV, PageHead, Panel, useAction } from '../ui/kit.tsx';
import { IconAlert, IconDownload, IconPlay } from '../ui/icons.tsx';

type Check = { name: string; status: 'ok' | 'warning' | 'error'; detail: string };

export function System() {
  const { status } = useStore();
  const config = useApi('config');
  const [checks, setChecks] = useState<Check[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = useAction();

  const runDoctor = async () => {
    setBusy(true);
    setError('');
    try {
      setChecks(await api<Check[]>('doctor'));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const download = async (format: 'jsonl' | 'csv') => {
    try {
      const r = await api<{ data: string }>(`export?format=${format}`);
      const url = URL.createObjectURL(new Blob([r.data], { type: format === 'csv' ? 'text/csv' : 'application/x-ndjson' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `neverdark-requests.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const cfg = config.data;
  const setNumber = (mutate: (c: any) => void, message: string) =>
    save.run(async () => {
      await updateConfig(mutate);
      await config.reload();
    }, message);

  return (
    <>
      <PageHead
        eyebrow="System"
        title="Diagnostics and runtime"
        sub="Every check below performs a real inspection: configuration parsing, secret protection, network exposure, provider answers and agent wiring files."
        actions={<Button variant="primary" busy={busy} onClick={runDoctor}><IconPlay size={12} /> Run diagnostics</Button>}
      />

      <Panel
        title="Diagnostics"
        meta={checks ? `${checks.filter((c) => c.status === 'ok').length}/${checks.length} ok` : 'not run in this session'}
        actions={checks && <Button size="sm" onClick={() => setChecks(undefined)}>Clear</Button>}
      >
        {error && <div className="banner bad">{error}</div>}
        {!checks ? (
          <div className="doctor-idle">
            <p className="muted">Running diagnostics contacts each enabled provider with its stored credential, so it can take a moment.</p>
            <Button busy={busy} onClick={runDoctor}>Run now</Button>
          </div>
        ) : (
          <ul className="check-list">
            {checks.map((c) => (
              <li key={c.name} className={c.status}>
                <Dot tone={c.status === 'ok' ? 'ok' : c.status === 'warning' ? 'warn' : 'bad'} />
                <span className="check-name">{c.name}</span>
                <span className="check-detail mono">{c.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="cols-2">
        <Panel title="Runtime" pad>
          <KV
            items={[
              ['Version', <span className="mono">{status?.version ?? '—'}</span>],
              ['Uptime', status ? duration(status.uptimeSeconds) : '—'],
              ['Endpoint', <span className="mono">{status?.url ?? '—'}</span>],
              ['Data directory', <span className="mono small">{status?.dataDir ?? '—'}</span>],
              ['Config version', <span className="mono">{status?.configVersion ?? '—'}</span>],
              ['Secret protection', <Chip tone={status?.secretProtection === 'dpapi' ? 'ok' : 'warn'}>{status?.secretProtection ?? '—'}</Chip>],
              ['Configured listen', <span className="mono">{cfg?.server?.host ?? '—'}:{cfg?.server?.port ?? '—'}</span>],
              ['Allowed hosts (config)', <span className="mono small">{(cfg?.server?.allowedHosts ?? []).join(', ') || 'loopback only'}</span>],
            ]}
          />
          {status?.url && <Copy value={status.url} label="Copy endpoint" />}
        </Panel>

        <Panel title="Resilience" pad>
          <p className="muted small">Values apply to the next request. The breaker opens after the given number of consecutive failures and retries after the cooldown.</p>
          <div className="form-row">
            <Field label="Retries">
              <input className="input mono" value={cfg?.retry?.maxRetries ?? ''} onChange={(e) => setNumber((c) => void (c.retry.maxRetries = Number(e.target.value) || 0), 'Retries updated')} />
            </Field>
            <Field label="Retry delay (ms)">
              <input className="input mono" value={cfg?.retry?.baseDelayMs ?? ''} onChange={(e) => setNumber((c) => void (c.retry.baseDelayMs = Number(e.target.value) || 100), 'Retry delay updated')} />
            </Field>
          </div>
          <div className="form-row">
            <Field label="Breaker failures">
              <input className="input mono" value={cfg?.breaker?.failures ?? ''} onChange={(e) => setNumber((c) => void (c.breaker.failures = Number(e.target.value) || 1), 'Breaker threshold updated')} />
            </Field>
            <Field label="Cooldown (ms)">
              <input className="input mono" value={cfg?.breaker?.cooldownMs ?? ''} onChange={(e) => setNumber((c) => void (c.breaker.cooldownMs = Number(e.target.value) || 1000), 'Cooldown updated')} />
            </Field>
          </div>
          <div className="form-row">
            <Field label="First byte timeout (ms)">
              <input className="input mono" value={cfg?.timeouts?.firstByteMs ?? ''} onChange={(e) => setNumber((c) => void (c.timeouts.firstByteMs = Number(e.target.value) || 1000), 'First-byte timeout updated')} />
            </Field>
            <Field label="Idle timeout (ms)">
              <input className="input mono" value={cfg?.timeouts?.idleMs ?? ''} onChange={(e) => setNumber((c) => void (c.timeouts.idleMs = Number(e.target.value) || 1000), 'Idle timeout updated')} />
            </Field>
          </div>
          {save.error && <div className="form-error">{save.error}</div>}
        </Panel>
      </div>

      <Panel title="Export" pad>
        <div className="row gap between">
          <div>
            <div className="toggle-title">Request ledger</div>
            <p className="muted small">Metadata only: routing, tokens, latency and cost. Content is never included, even when logging is on.</p>
          </div>
          <div className="row gap">
            <Button onClick={() => download('jsonl')}><IconDownload size={12} /> JSONL</Button>
            <Button onClick={() => download('csv')}><IconDownload size={12} /> CSV</Button>
          </div>
        </div>
      </Panel>

      <Panel title="About this build" pad>
        <div className="row gap">
          <IconAlert size={13} />
          <p className="muted small">
            Neverdark Gateway {status?.version ?? ''} — a local-first gateway. Nothing leaves this machine except the requests you send to the providers you configured.
            A connection is not a verification: an agent or provider is only known to work once real traffic succeeded, and that is visible on Control and Traffic.
          </p>
        </div>
      </Panel>
    </>
  );
}
