import { useState } from 'react';
import { api, useApi } from '../api.ts';
import { Badge, Card, ErrorNote, Field, Page, useAction, when } from '../components.tsx';

export function Agents() {
  const agents = useApi<any[]>('agents', 5000);
  const models = useApi<any[]>('models');
  return (
    <Page title="Agents" intro="Connecting edits the agent's own config file on this computer. A backup is kept and Disconnect restores your previous values.">
      <ErrorNote message={agents.error} />
      <datalist id="agent-models">{models.data?.map((m) => <option key={m.id} value={m.id} />)}</datalist>
      {agents.data?.map((a) => <Agent key={a.id} agent={a} reload={agents.reload} />)}
    </Page>
  );
}

function Agent({ agent: a, reload }: { agent: any; reload: () => void }) {
  const [model, setModel] = useState<string>(a.connected?.model ?? '');
  const [preview, setPreview] = useState<any>();
  const action = useAction();
  const body = { model: a.protocol && model ? model : undefined };
  const connect = () =>
    action.run(async () => {
      const r = await api(`agents/${a.id}/wire`, 'POST', body);
      setPreview(undefined);
      reload();
      return `Config written. ${r.notes.join(' ')} It counts as working once a request from it appears below.`;
    });

  return (
    <Card
      title={a.name}
      actions={a.connected ? <Badge tone="good">config written</Badge> : a.manual ? <Badge>manual setup</Badge> : <Badge>not connected</Badge>}
    >
      <p className="muted">{a.evidence}</p>
      {a.manual ? (
        <ul>{a.manual.map((line: string) => <li key={line}>{line}</li>)}</ul>
      ) : (
        <>
          {a.protocol ? (
            <Field label="Model or route for this agent" hint="Leave empty to connect its tools (MCP) only">
              <input value={model} onChange={(e) => setModel(e.target.value)} list="agent-models" />
            </Field>
          ) : (
            <p className="muted">Connects over MCP only.</p>
          )}
          <div className="row">
            <button disabled={action.busy} onClick={connect}>{a.connected ? 'Update connection' : 'Connect'}</button>
            <button
              className="secondary"
              disabled={action.busy}
              onClick={() => action.run(async () => setPreview(await api(`agents/${a.id}/wire`, 'POST', { ...body, dryRun: true })))}
            >
              Preview changes
            </button>
            {a.connected && (
              <button className="danger" onClick={() => action.run(async () => { await api(`agents/${a.id}/unwire`, 'POST'); reload(); return 'Disconnected and token revoked.'; })}>
                Disconnect
              </button>
            )}
          </div>
        </>
      )}
      {preview?.files.map((f: any) => (
        <details key={f.path} open>
          <summary><code>{f.path}</code></summary>
          <pre>{f.preview}</pre>
        </details>
      ))}
      {action.notice}
      {a.connected && (
        <dl>
          <dt>Files</dt><dd>{a.connected.files.map((f: string) => <code key={f}>{f}</code>)}</dd>
          <dt>Last reached the gateway</dt><dd>{when(a.lastAuthenticated)}</dd>
          <dt>Last model request</dt><dd>{when(a.lastRequest)}</dd>
        </dl>
      )}
    </Card>
  );
}
