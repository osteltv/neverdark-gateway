import { useState } from 'react';
import { api, updateConfig, useApi } from '../api.ts';
import { Badge, Card, Empty, ErrorNote, Field, Form, Page, Table, useAction, when } from '../components.tsx';

export function Security() {
  const config = useApi('config');
  const tokens = useApi<any[]>('tokens');
  const audit = useApi<any[]>('audit', 10_000);
  const [created, setCreated] = useState('');
  const action = useAction();
  const c = config.data;

  return (
    <Page title="Security & privacy">
      <ErrorNote message={config.error} />
      {action.notice}
      {c && (
        <Card title="Privacy">
          <Form
            key={JSON.stringify([c.privacy, c.logging])}
            onSubmit={(d) =>
              action.run(async () => {
                await updateConfig((cfg) => {
                  cfg.privacy = { mode: d.mode, redactPii: d.pii === 'on' };
                  cfg.logging = { content: d.content === 'on', retentionDays: Number(d.retention) };
                });
                await config.reload();
                return 'Saved.';
              })
            }
          >
            <Field label="Where requests may go">
              <select name="mode" defaultValue={c.privacy.mode}>
                <option value="any">Cloud and local providers</option>
                <option value="local-only">Local providers only</option>
              </select>
            </Field>
            <label className="check">
              <input type="checkbox" name="pii" defaultChecked={c.privacy.redactPii} />
              Mask emails, phone, card and ID numbers before sending to cloud providers (pattern matching, can miss things)
            </label>
            <label className="check">
              <input type="checkbox" name="content" defaultChecked={c.logging.content} />
              Store prompts and replies on this computer (off by default; turning it off deletes stored ones within an hour)
            </label>
            <Field label="Keep activity records for, days"><input name="retention" type="number" min="1" defaultValue={c.logging.retentionDays} /></Field>
            <button disabled={action.busy}>Save</button>
          </Form>
        </Card>
      )}
      <Card title="Gateway tokens">
        <p className="muted">Apps authenticate to the gateway with these. They never receive your provider keys.</p>
        {created && (
          <p className="success">
            Copy this token now; it is not shown again: <code>{created}</code> <button className="link" onClick={() => setCreated('')}>Done</button>
          </p>
        )}
        {tokens.data && (
          <Table
            head={['Name', 'Can use', 'Last used', 'State', '']}
            empty={<Empty title="No tokens" />}
            rows={tokens.data.map((t) => ({
              key: t.id,
              cells: [t.name, t.scopes.join(', '), when(t.lastUsed), t.revoked ? <Badge tone="warn">revoked</Badge> : <Badge tone="good">active</Badge>,
                !t.revoked && t.name !== 'admin' ? (
                  <button className="link" onClick={() => action.run(async () => { await api(`tokens/${encodeURIComponent(t.name)}`, 'DELETE'); await tokens.reload(); })}>Revoke</button>
                ) : null],
            }))}
          />
        )}
        <Form
          onSubmit={(d, form) =>
            action.run(async () => {
              const r = await api('tokens', 'POST', { name: d.name, scopes: ['inference', 'mcp'].filter((s) => d[s] === 'on'), rpm: d.rpm ? Number(d.rpm) : undefined, privacy: d.local === 'on' ? 'local-only' : undefined });
              setCreated(r.token);
              form.reset();
              await tokens.reload();
            })
          }
        >
          <Field label="Token name"><input name="name" required /></Field>
          <Field label="Requests per minute" hint="Optional"><input name="rpm" type="number" min="1" /></Field>
          <label className="check"><input type="checkbox" name="inference" defaultChecked /> Call models</label>
          <label className="check"><input type="checkbox" name="mcp" /> Use MCP tools</label>
          <label className="check"><input type="checkbox" name="local" /> Local providers only</label>
          <button disabled={action.busy}>Create token</button>
        </Form>
      </Card>
      <Card title="Security events">
        {audit.data && (
          <Table
            head={['Time', 'Who', 'Event', 'Detail']}
            empty={<Empty title="No events yet" />}
            rows={audit.data.map((e) => ({ key: String(e.id), cells: [when(e.ts), e.actor, e.action, e.detail] }))}
          />
        )}
      </Card>
    </Page>
  );
}
