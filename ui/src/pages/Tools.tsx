import { useState } from 'react';
import { api, updateConfig, useApi } from '../api.ts';
import { ago } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Chip, Dot, Empty, Field, KV, PageHead, Panel, useAction } from '../ui/kit.tsx';
import { IconAlert, IconTools } from '../ui/icons.tsx';

export function Tools() {
  const { refresh } = useStore();
  const config = useApi('config');
  const tools = useApi('mcp/tools', 15_000);
  const approvals = useApi('approvals', 5000);
  const decide = useAction();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', transport: 'stdio', command: '', args: '', url: '', approval: false });
  const add = useAction();

  const servers = tools.data?.servers ?? config.data?.mcp?.servers ?? {};
  const list = Array.isArray(servers) ? servers : Object.entries<any>(servers).map(([name, s]) => ({ name, transport: s.transport, enabled: s.enabled !== false, connected: false, error: undefined }));
  const toolsList: any[] = tools.data?.tools ?? [];

  const answer = (id: string, approve: boolean) =>
    decide.run(async () => {
      await api(`approvals/${encodeURIComponent(id)}`, 'POST', { approve });
      await approvals.reload();
      await refresh('status');
    }, approve ? 'Tool call approved' : 'Tool call denied');

  const submit = () =>
    add.run(async () => {
      if (!form.name.trim()) throw new Error('A server name is required.');
      await updateConfig((c) => {
        const server: any = { transport: form.transport };
        if (form.transport === 'stdio') {
          if (!form.command.trim()) throw new Error('A stdio server needs a command.');
          server.command = form.command.trim();
          const args = form.args.split(/\s+/).filter(Boolean);
          if (args.length) server.args = args;
        } else {
          if (!form.url.trim()) throw new Error('An http or sse server needs a URL.');
          server.url = form.url.trim();
        }
        if (form.approval) server.requireApproval = true;
        c.mcp.servers[form.name.trim()] = server;
      });
      setAdding(false);
      setForm({ name: '', transport: 'stdio', command: '', args: '', url: '', approval: false });
      await Promise.all([config.reload(), tools.reload()]);
    }, 'MCP server added');

  const drop = (name: string) =>
    add.run(async () => {
      await updateConfig((c) => {
        delete c.mcp.servers[name];
      });
      await Promise.all([config.reload(), tools.reload()]);
    }, `${name} removed`);

  return (
    <>
      <PageHead
        eyebrow="Tools"
        title="Model Context Protocol"
        sub="Tools exposed to agents through the gateway. Servers are contacted when a client lists or calls a tool; a broken server never hides the others."
        actions={<Button variant="primary" onClick={() => setAdding((a) => !a)}>Add server</Button>}
      />

      {(approvals.data ?? []).length > 0 && (
        <Panel title="Awaiting your decision" meta={`${approvals.data.length}`} pad>
          <ul className="approval-list">
            {approvals.data.map((a: any) => (
              <li key={a.id} className="approval-row">
                <div className="approval-main">
                  <div className="mono">{a.server}__{a.tool}</div>
                  <div className="dim small">requested by {a.requester} · {ago(a.created)}</div>
                  <pre className="code tight">{JSON.stringify(a.args, null, 2)}</pre>
                </div>
                <div className="approval-actions">
                  <Button size="sm" variant="primary" busy={decide.busy} onClick={() => answer(a.id, true)}>Approve</Button>
                  <Button size="sm" variant="danger" busy={decide.busy} onClick={() => answer(a.id, false)}>Deny</Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {adding && (
        <Panel title="Add an MCP server" actions={<Button size="sm" onClick={() => setAdding(false)}>Close</Button>} pad>
          <div className="form-grid">
            <div className="form-row">
              <Field label="Name" hint="Letters, digits and dashes. Tools are namespaced name__tool.">
                <input className="input mono" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="files" />
              </Field>
              <Field label="Transport">
                <select className="input" value={form.transport} onChange={(e) => setForm({ ...form, transport: e.target.value })}>
                  <option value="stdio">stdio — a local command</option>
                  <option value="http">http — streamable HTTP</option>
                  <option value="sse">sse — server-sent events</option>
                </select>
              </Field>
            </div>
            {form.transport === 'stdio' ? (
              <div className="form-row">
                <Field label="Command">
                  <input className="input mono" value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="npx" />
                </Field>
                <Field label="Arguments" hint="Space separated.">
                  <input className="input mono" value={form.args} onChange={(e) => setForm({ ...form, args: e.target.value })} placeholder="-y @modelcontextprotocol/server-filesystem C:\work" />
                </Field>
              </div>
            ) : (
              <Field label="URL">
                <input className="input mono" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="http://127.0.0.1:8000/mcp" />
              </Field>
            )}
            <label className="check">
              <input type="checkbox" checked={form.approval} onChange={(e) => setForm({ ...form, approval: e.target.checked })} />
              Require my approval before any tool on this server runs
            </label>
            <div className="form-actions">
              <Button variant="primary" busy={add.busy} onClick={submit}>Add server</Button>
              {add.error && <span className="form-error">{add.error}</span>}
            </div>
          </div>
        </Panel>
      )}

      <div className="cols-2">
        <Panel title="Servers" meta={`${list.length}`}>
          {list.length === 0 ? (
            <Empty icon={<IconTools size={18} />} title="No MCP server configured" body="Add a server to expose its tools to every connected agent through one endpoint." />
          ) : (
            <ul className="mini-list">
              {list.map((s: any) => (
                <li key={s.name} className="mini-row">
                  <Dot tone={s.error ? 'bad' : s.connected ? 'ok' : s.enabled === false ? 'neutral' : 'warn'} />
                  <div className="mini-main">
                    <span className="mini-name mono">{s.name}</span>
                    <span className="mini-sub">{s.transport} · {s.error ? s.error : s.connected ? 'connected' : s.enabled === false ? 'disabled' : 'idle until a client asks'}</span>
                  </div>
                  <Button size="sm" variant="quiet" busy={add.busy} onClick={() => drop(s.name)}>Remove</Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Exposed tools" meta={`${toolsList.length}`} actions={<Button size="sm" onClick={() => void tools.reload()}>Refresh</Button>}>
          {toolsList.length === 0 ? (
            <Empty title="No tools listed" body={list.length ? 'The configured servers returned no tools. Their errors, if any, are shown beside the server.' : 'Tools appear here once a server is configured and answers.'} />
          ) : (
            <ul className="tool-list">
              {toolsList.map((t: any) => (
                <li key={t.name}>
                  <span className="mono">{t.name}</span>
                  <span className="dim small">{t.description ?? 'no description provided'}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Approval policy" pad>
        <div className="row gap">
          <IconAlert size={14} />
          <p className="muted small">
            With approval required, a tool call blocks the agent until you decide here or the request times out. Decisions are written to the audit log with the caller's name.
          </p>
        </div>
        <KV
          items={[
            ['Servers configured', String(list.length)],
            ['Pending approvals', String((approvals.data ?? []).length)],
            ['Global tool deny list', (config.data?.tools?.deny ?? []).length ? config.data.tools.deny.join(', ') : 'none'],
          ]}
        />
      </Panel>
    </>
  );
}
