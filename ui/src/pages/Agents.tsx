import { useState } from 'react';
import { api, useApi } from '../api.ts';
import { ago } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Chip, Copy, Dot, Empty, KV, PageHead, Panel, useAction } from '../ui/kit.tsx';
import { IconAgents } from '../ui/icons.tsx';

export function Agents() {
  const { agents, refresh, status } = useStore();
  const config = useApi('config');
  const [open, setOpen] = useState<string>('');
  const [model, setModel] = useState('');
  const wire = useAction();
  const unwire = useAction();

  const routes = Object.keys(config.data?.routes ?? {});
  const providers = Object.keys(config.data?.providers ?? {});
  const options = [...routes, ...(config.data?.models ? Object.keys(config.data.models) : [])];

  const connect = (id: string, protocol?: string) =>
    wire.run(async () => {
      await api(`agents/${encodeURIComponent(id)}/wire`, 'POST', protocol && model ? { model } : {});
      await refresh('agents');
    }, 'Agent connected');

  const disconnect = (id: string) =>
    unwire.run(async () => {
      await api(`agents/${encodeURIComponent(id)}/unwire`, 'POST');
      await refresh('agents');
    }, 'Agent disconnected');

  const list = agents ?? [];
  const connected = list.filter((a: any) => a.connected).length;

  return (
    <>
      <PageHead
        eyebrow="Agents"
        title="Coding agents on this gateway"
        sub="Connecting an agent writes a managed block into its own configuration file and issues it a scoped token. Disconnecting removes the block and revokes the token."
        actions={<span className="chip neutral">{connected} connected · {list.length} known</span>}
      />

      {list.length === 0 ? (
        <Panel pad><Empty icon={<IconAgents size={20} />} title="No agent profiles" body="This build has no agent profiles available." /></Panel>
      ) : (
        <div className="agent-list">
          {list.map((a: any) => {
            const expanded = open === a.id;
            return (
              <section key={a.id} className={`agent-card${a.connected ? ' connected' : ''}`}>
                <button className="agent-head" onClick={() => setOpen(expanded ? '' : a.id)}>
                  <Dot tone={a.connected ? 'ok' : a.lastRequest ? 'warn' : 'neutral'} />
                  <span className="agent-name">{a.name}</span>
                  <span className="agent-id mono dim">{a.id}</span>
                  <span className="agent-chips">
                    {a.protocol && <Chip tone="neutral">{a.protocol}</Chip>}
                    <Chip tone={a.connected ? 'ok' : 'neutral'}>{a.connected ? 'connected' : 'not connected'}</Chip>
                    {a.priority && <Chip tone="neutral">priority agent</Chip>}
                  </span>
                  <span className="agent-last dim small">{a.lastRequest ? `traffic ${ago(a.lastRequest)}` : 'no traffic'}</span>
                </button>

                {expanded && (
                  <div className="agent-body">
                    <div className="agent-cols">
                      <KV
                        items={[
                          ['Connection', a.connected ? `written ${ago(a.connected.wiredAt)}` : 'not written'],
                          ['Model traffic', a.connected?.model ?? 'not routed through the gateway'],
                          ['Files touched', a.connected?.files?.length ? `${a.connected.files.length}` : 'none'],
                          ['Last authenticated', a.lastAuthenticated ? ago(a.lastAuthenticated) : 'never'],
                          ['Last request', a.lastRequest ? ago(a.lastRequest) : 'none recorded'],
                        ]}
                      />
                      <div>
                        <div className="eyebrow">What has been verified</div>
                        <p className="evidence-text">{a.evidence}</p>
                      </div>
                    </div>

                    {a.connected?.files?.length > 0 && (
                      <div className="file-list">
                        {a.connected.files.map((f: string) => <span key={f} className="mono small dim">{f}</span>)}
                      </div>
                    )}

                    {a.notes?.length > 0 && (
                      <ul className="notes">
                        {a.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}
                      </ul>
                    )}

                    {a.manual?.length > 0 && (
                      <div className="manual">
                        <div className="eyebrow">Set up by hand</div>
                        <ul>
                          {a.manual.map((m: string, i: number) => <li key={i} className="mono small">{m}</li>)}
                        </ul>
                      </div>
                    )}

                    <div className="agent-actions">
                      {a.protocol && (
                        <label className="inline-field">
                          <span className="dim small">Send its model traffic to</span>
                          <select className="input" value={model} onChange={(e) => setModel(e.target.value)}>
                            <option value="">MCP only (no model routing)</option>
                            {options.map((o) => <option key={o} value={o}>{o}</option>)}
                            {providers.map((p) => <option key={p} value={`${p}/`}>{p}/…</option>)}
                          </select>
                        </label>
                      )}
                      <Button variant="primary" size="sm" busy={wire.busy} onClick={() => connect(a.id, a.protocol)}>
                        {a.connected ? 'Reconnect' : 'Connect'}
                      </Button>
                      {a.connected && <Button size="sm" variant="danger" busy={unwire.busy} onClick={() => disconnect(a.id)}>Disconnect</Button>}
                      {status?.url && <Copy value={status.url} label="Gateway URL" />}
                    </div>
                    {wire.error && <div className="form-error">{wire.error}</div>}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      <Panel title="What connecting does" pad>
        <ul className="notes">
          <li>A managed block is added to the agent's own config file; existing settings are preserved and a backup is written first.</li>
          <li>The agent receives a token named <span className="mono">agent:&lt;id&gt;</span> with inference and MCP scopes, so its traffic is attributable and revocable.</li>
          <li>Disconnecting restores the previous values and revokes that token. Nothing else on this machine is changed.</li>
          <li>Whether the agent actually works through the gateway is only known from recorded traffic — a connection alone is not proof.</li>
        </ul>
      </Panel>
    </>
  );
}
