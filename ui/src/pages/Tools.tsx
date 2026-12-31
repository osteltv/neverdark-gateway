import { useState } from 'react';
import { api, updateConfig, useApi } from '../api.ts';
import { Badge, Card, Empty, ErrorNote, Field, Form, Page, Table, lines, useAction } from '../components.tsx';

/** `NAME=value` per line. */
const pairs = (v: string) =>
  Object.fromEntries(v.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

export function Tools() {
  const config = useApi('config');
  const tools = useApi<any>('mcp/tools');
  const secrets = useApi<string[]>('secrets');
  const [transport, setTransport] = useState('stdio');
  const action = useAction();
  const c = config.data;
  const reload = () => Promise.all([config.reload(), tools.reload(), secrets.reload()]);
  const save = (mutate: (c: any) => void, form?: HTMLFormElement) =>
    action.run(async () => {
      await updateConfig(mutate);
      await reload();
      form?.reset();
      return 'Saved.';
    });

  return (
    <Page
      title="MCP & tools"
      intro="External MCP servers the gateway connects to. Agents reach their tools through the gateway. An agent's own local tools are always run by the agent."
    >
      <ErrorNote message={config.error || tools.error} />
      {action.notice}
      <Card title="Connected servers" actions={<button className="secondary" onClick={reload}>Refresh</button>}>
        {c && (
          <Table
            head={['Name', 'Connects with', 'State', 'Tools', 'Approval', '']}
            empty={<Empty title="No MCP servers">Add one below.</Empty>}
            rows={Object.entries<any>(c.mcp.servers).map(([name, s]) => {
              const state = tools.data?.servers.find((x: any) => x.name === name);
              return {
                key: name,
                cells: [
                  name,
                  <code>{s.transport === 'stdio' ? [s.command, ...(s.args ?? [])].join(' ') : s.url}</code>,
                  state?.error ? <Badge tone="bad">{state.error}</Badge> : state?.connected ? <Badge tone="good">connected</Badge> : <Badge>not connected</Badge>,
                  tools.data ? tools.data.tools.filter((t: any) => t.name.startsWith(`${name}__`)).map((t: any) => <code key={t.name}>{t.name}</code>) : '…',
                  s.requireApproval === true ? 'Every call' : s.requireApproval?.length ? s.requireApproval.join(', ') : 'None',
                  <button className="link" onClick={() => save((cfg) => void delete cfg.mcp.servers[name])}>Remove</button>,
                ],
              };
            })}
          />
        )}
      </Card>
      <Card title="Add a server">
        <Form
          onSubmit={(d, form) =>
            save((cfg) => {
              cfg.mcp.servers[d.name] = {
                transport,
                ...(transport === 'stdio'
                  ? { command: d.command, args: (d.args ?? '').split('\n').map((a) => a.trim()).filter(Boolean), env: pairs(d.env ?? '') }
                  : { url: d.url, headers: pairs(d.headers ?? '') }),
                requireApproval: d.approval === 'on',
              };
            }, form)
          }
        >
          <Field label="Name"><input name="name" required pattern="[A-Za-z0-9\-]+" /></Field>
          <Field label="Transport">
            <select value={transport} onChange={(e) => setTransport(e.target.value)}>
              <option value="stdio">stdio (runs a program on this computer)</option>
              <option value="http">Streamable HTTP</option>
              <option value="sse">SSE (older servers)</option>
            </select>
          </Field>
          {transport === 'stdio' ? (
            <>
              <Field label="Command"><input name="command" required /></Field>
              <Field label="Arguments" hint="One per line"><textarea name="args" rows={3} /></Field>
              <Field label="Environment" hint="NAME=value per line. Use NAME=secret:my-secret for credentials."><textarea name="env" rows={2} /></Field>
            </>
          ) : (
            <>
              <Field label="URL"><input name="url" type="url" required /></Field>
              <Field label="Headers" hint="Name=value per line, e.g. Authorization=Bearer secret:my-secret"><textarea name="headers" rows={2} /></Field>
            </>
          )}
          <label className="check"><input type="checkbox" name="approval" defaultChecked /> Ask me before each tool call</label>
          <button disabled={action.busy}>Add server</button>
        </Form>
      </Card>
      <Card title="Secrets for MCP servers">
        <p className="muted">Stored: {secrets.data?.length ? secrets.data.join(', ') : 'none'}</p>
        <Form onSubmit={(d, form) => action.run(async () => { await api(`secrets/${d.name}`, 'PUT', { value: d.value }); form.reset(); await secrets.reload(); return 'Stored.'; })}>
          <Field label="Secret name"><input name="name" required pattern="[A-Za-z0-9_.\-]+" /></Field>
          <Field label="Value"><input name="value" type="password" required autoComplete="off" /></Field>
          <button className="secondary">Store secret</button>
        </Form>
      </Card>
      {c && (
        <Card title="Tool policy">
          <p className="muted">Applies to MCP tools and to tool definitions agents send to models. A trailing * matches any suffix.</p>
          <Form key={JSON.stringify(c.tools)} onSubmit={(d) => save((cfg) => void (cfg.tools = { allow: lines(d.allow), deny: lines(d.deny) }))}>
            <Field label="Allow only" hint="Empty allows all"><textarea name="allow" rows={3} defaultValue={c.tools.allow.join('\n')} /></Field>
            <Field label="Always block"><textarea name="deny" rows={3} defaultValue={c.tools.deny.join('\n')} /></Field>
            <button disabled={action.busy}>Save policy</button>
          </Form>
        </Card>
      )}
    </Page>
  );
}
