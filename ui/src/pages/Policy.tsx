import { useState } from 'react';
import { api, updateConfig, useApi } from '../api.ts';
import { ago, dateTime } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Chip, Copy, Empty, Field, KV, PageHead, Panel, useAction } from '../ui/kit.tsx';
import { IconAlert, IconKey, IconLock, IconTrash } from '../ui/icons.tsx';

const SCOPES = ['inference', 'mcp', 'admin'];

export function Policy() {
  const { tokens, refresh } = useStore();
  const config = useApi('config');
  const audit = useApi('audit', 20_000);
  const secrets = useApi('secrets', 30_000);

  return (
    <>
      <PageHead
        eyebrow="Policy"
        title="Who may call what, and at whose cost"
        sub="Tokens, budgets and privacy live here. Everything on this page is enforced by the gateway before a provider is contacted."
      />
      <Tokens tokens={tokens ?? []} onChanged={() => refresh('tokens')} />
      <div className="cols-2">
        <Budgets config={config} />
        <Privacy config={config} />
      </div>
      <Secrets secrets={secrets} />
      <Panel title="Audit log" meta={`${(audit.data ?? []).length} entries`}>
        {(audit.data ?? []).length === 0 ? (
          <Empty title="Nothing audited yet" body="Provider, token, budget and approval changes are recorded here with the actor and time." />
        ) : (
          <table className="tbl dense">
            <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Detail</th></tr></thead>
            <tbody>
              {(audit.data ?? []).slice(0, 60).map((a: any) => (
                <tr key={a.id}>
                  <td className="mono dim">{dateTime(a.ts)}</td>
                  <td>{a.actor}</td>
                  <td><span className="mono">{a.action}</span></td>
                  <td className="dim">{a.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </>
  );
}

function Tokens({ tokens, onChanged }: { tokens: any[]; onChanged: () => void }) {
  const [form, setForm] = useState({ name: '', scopes: ['inference'] as string[], rpm: '', models: '', localOnly: false });
  const [issued, setIssued] = useState('');
  const create = useAction();
  const revoke = useAction();

  const submit = () =>
    create.run(async () => {
      if (!form.name.trim()) throw new Error('A token name is required.');
      const result = await api<{ token: string }>('tokens', 'POST', {
        name: form.name.trim(),
        scopes: form.scopes,
        ...(form.rpm ? { rpm: Number(form.rpm) } : {}),
        ...(form.models ? { models: form.models.split(/[\s,]+/).filter(Boolean) } : {}),
        ...(form.localOnly ? { privacy: 'local-only' } : {}),
      });
      setIssued(result.token);
      setForm({ name: '', scopes: ['inference'], rpm: '', models: '', localOnly: false });
      onChanged();
    }, 'Token created');

  const drop = (name: string) =>
    revoke.run(async () => {
      await api(`tokens/${encodeURIComponent(name)}`, 'DELETE');
      onChanged();
    }, `${name} revoked`);

  return (
    <Panel title="Access tokens" meta={`${tokens.filter((t) => !t.revoked).length} active`} pad>
      <p className="muted small">A token carries scopes, an optional rate limit, an optional model allow-list and an optional local-only requirement.</p>

      {issued && (
        <div className="issued">
          <div className="row gap between">
            <span className="mono small">This secret is shown once. Store it now.</span>
            <Button size="sm" variant="quiet" onClick={() => setIssued('')}>Dismiss</Button>
          </div>
          <div className="issued-value mono">{issued}</div>
          <Copy value={issued} label="Copy token" />
        </div>
      )}

      <div className="form-grid">
        <div className="form-row">
          <Field label="Name" hint="Used in traffic and audit records.">
            <input className="input mono" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="laptop-cli" />
          </Field>
          <Field label="Rate limit" hint="Requests per minute. Empty means unlimited.">
            <input className="input mono" value={form.rpm} onChange={(e) => setForm({ ...form, rpm: e.target.value })} placeholder="unlimited" />
          </Field>
        </div>
        <Field label="Model allow-list" hint="Space separated names or prefixes ending in *. Empty allows every model.">
          <input className="input mono" value={form.models} onChange={(e) => setForm({ ...form, models: e.target.value })} placeholder="smart claude-*" />
        </Field>
        <div className="chips">
          {SCOPES.map((s) => (
            <label key={s} className={`check${form.scopes.includes(s) ? ' on' : ''}`}>
              <input
                type="checkbox"
                checked={form.scopes.includes(s)}
                onChange={(e) => setForm({ ...form, scopes: e.target.checked ? [...form.scopes, s] : form.scopes.filter((x) => x !== s) })}
              />
              {s}
            </label>
          ))}
          <label className={`check${form.localOnly ? ' on' : ''}`}>
            <input type="checkbox" checked={form.localOnly} onChange={(e) => setForm({ ...form, localOnly: e.target.checked })} />
            local-only
          </label>
        </div>
        <div className="form-actions">
          <Button variant="primary" busy={create.busy} onClick={submit}><IconKey size={12} /> Create token</Button>
          {create.error && <span className="form-error">{create.error}</span>}
        </div>
      </div>

      {tokens.length > 0 && (
        <table className="tbl dense">
          <thead><tr><th>Name</th><th>Scopes</th><th>Limits</th><th>Last used</th><th>Created</th><th /></tr></thead>
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id} className={t.revoked ? 'muted-row' : ''}>
                <td className="mono">{t.name}</td>
                <td><span className="chips">{(t.scopes ?? []).map((s: string) => <Chip key={s} tone="neutral">{s}</Chip>)}</span></td>
                <td className="dim small">
                  {[t.rpm ? `${t.rpm}/min` : '', t.models?.length ? `${t.models.length} models` : '', t.privacy === 'local-only' ? 'local-only' : ''].filter(Boolean).join(' · ') || 'none'}
                </td>
                <td className="dim small">{t.lastUsed ? ago(t.lastUsed) : 'never'}</td>
                <td className="dim small">{new Date(t.created).toLocaleDateString()}</td>
                <td className="r">
                  {t.revoked ? <Chip tone="neutral">revoked</Chip> : (
                    <Button size="sm" variant="quiet" busy={revoke.busy} onClick={() => drop(t.name)}><IconTrash size={11} /></Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function Budgets({ config }: { config: { data: any; reload: () => Promise<void> } }) {
  const [form, setForm] = useState({ scope: 'global', period: 'day', usd: '', tokens: '', allowUnknownPrice: false });
  const save = useAction();
  const budgets: any[] = config.data?.budgets ?? [];

  const add = () =>
    save.run(async () => {
      if (!form.usd && !form.tokens) throw new Error('Set a USD or token limit.');
      await updateConfig((c) => {
        c.budgets.push({
          scope: form.scope.trim(),
          period: form.period,
          ...(form.usd ? { usd: Number(form.usd) } : {}),
          ...(form.tokens ? { tokens: Number(form.tokens) } : {}),
          ...(form.allowUnknownPrice ? { allowUnknownPrice: true } : {}),
        });
      });
      setForm({ ...form, usd: '', tokens: '' });
      await config.reload();
    }, 'Budget added');

  const drop = (i: number) =>
    save.run(async () => {
      await updateConfig((c) => {
        c.budgets.splice(i, 1);
      });
      await config.reload();
    }, 'Budget removed');

  return (
    <Panel title="Budgets" meta={`${budgets.length}`} pad>
      <p className="muted small">A budget is checked before a provider is called. A model without a known price is blocked while a USD budget applies, unless you allow it.</p>
      {budgets.length > 0 && (
        <ul className="budget-list">
          {budgets.map((b, i) => (
            <li key={i}>
              <span className="mono">{b.scope}</span>
              <span className="dim">per {b.period}</span>
              <span className="mono">{b.usd ? `$${b.usd}` : `${b.tokens} tokens`}</span>
              {b.allowUnknownPrice && <Chip tone="warn">unpriced allowed</Chip>}
              <button className="icon-btn" aria-label="Remove budget" onClick={() => drop(i)}><IconTrash size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="form-grid">
        <div className="form-row">
          <Field label="Scope" hint="global, token:&lt;name&gt; or provider:&lt;id&gt;">
            <input className="input mono" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} />
          </Field>
          <Field label="Period">
            <select className="input" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })}>
              <option value="day">day</option>
              <option value="month">month</option>
            </select>
          </Field>
        </div>
        <div className="form-row">
          <Field label="USD limit">
            <input className="input mono" value={form.usd} onChange={(e) => setForm({ ...form, usd: e.target.value })} placeholder="none" />
          </Field>
          <Field label="Token limit">
            <input className="input mono" value={form.tokens} onChange={(e) => setForm({ ...form, tokens: e.target.value })} placeholder="none" />
          </Field>
        </div>
        <label className={`check${form.allowUnknownPrice ? ' on' : ''}`}>
          <input type="checkbox" checked={form.allowUnknownPrice} onChange={(e) => setForm({ ...form, allowUnknownPrice: e.target.checked })} />
          Allow models whose price is unknown
        </label>
        <div className="form-actions">
          <Button size="sm" variant="primary" busy={save.busy} onClick={add}>Add budget</Button>
          {save.error && <span className="form-error">{save.error}</span>}
        </div>
      </div>
    </Panel>
  );
}

function Privacy({ config }: { config: { data: any; reload: () => Promise<void> } }) {
  const save = useAction();
  const privacy = config.data?.privacy ?? { mode: 'any', redactPii: false };
  const logging = config.data?.logging ?? { content: false, retentionDays: 30 };

  const set = (mutate: (c: any) => void, message: string) =>
    save.run(async () => {
      await updateConfig(mutate);
      await config.reload();
    }, message);

  return (
    <Panel title="Privacy and retention" pad>
      <div className="toggle-row">
        <div>
          <div className="toggle-title">Privacy mode</div>
          <div className="muted small">Local-only refuses every cloud provider before a request is sent.</div>
        </div>
        <select
          className="input narrow"
          value={privacy.mode}
          onChange={(e) => set((c) => void (c.privacy.mode = e.target.value), `Privacy mode set to ${e.target.value}`)}
        >
          <option value="any">any provider</option>
          <option value="local-only">local-only</option>
        </select>
      </div>
      <div className="toggle-row">
        <div>
          <div className="toggle-title">Redact obvious PII</div>
          <div className="muted small">Masks e-mail addresses and long digit runs before forwarding.</div>
        </div>
        <input
          type="checkbox"
          className="switch"
          checked={!!privacy.redactPii}
          onChange={(e) => set((c) => void (c.privacy.redactPii = e.target.checked), e.target.checked ? 'PII redaction on' : 'PII redaction off')}
        />
      </div>
      <div className="toggle-row">
        <div>
          <div className="toggle-title">Store prompt and completion content</div>
          <div className="muted small">Off by default. When on, content is stored with the request and pruned by the retention window.</div>
        </div>
        <input
          type="checkbox"
          className="switch"
          checked={!!logging.content}
          onChange={(e) => set((c) => void (c.logging.content = e.target.checked), e.target.checked ? 'Content logging on' : 'Content logging off')}
        />
      </div>
      <div className="toggle-row">
        <div>
          <div className="toggle-title">Retention</div>
          <div className="muted small">Request metadata older than this is deleted hourly.</div>
        </div>
        <input
          className="input narrow mono"
          value={logging.retentionDays}
          onChange={(e) => set((c) => void (c.logging.retentionDays = Number(e.target.value) || 1), 'Retention updated')}
        />
      </div>
      <div className="row gap">
        <IconLock size={13} />
        <span className="muted small">Token privacy overrides this page for a single caller; the stricter rule wins.</span>
      </div>
      {save.error && <div className="form-error">{save.error}</div>}
    </Panel>
  );
}

function Secrets({ secrets }: { secrets: { data?: string[]; reload: () => Promise<void> } }) {
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const save = useAction();
  const list = secrets.data ?? [];

  const submit = () =>
    save.run(async () => {
      if (!name.trim() || !value) throw new Error('A name and a value are required.');
      await api(`secrets/${encodeURIComponent(name.trim())}`, 'PUT', { value });
      setName('');
      setValue('');
      await secrets.reload();
    }, 'Secret stored');

  return (
    <Panel title="Vault" meta={`${list.length} secret${list.length === 1 ? '' : 's'}`} pad>
      <div className="row gap">
        <IconAlert size={13} />
        <p className="muted small">Values are write-only: the gateway can use them, and this page can only confirm that they exist.</p>
      </div>
      {list.length > 0 ? (
        <div className="chips">{list.map((n) => <Chip key={n} tone="neutral">{n}</Chip>)}</div>
      ) : (
        <Empty title="No standalone secrets" body="Provider credentials are stored under provider/ references and are not listed here." />
      )}
      <div className="inline-form">
        <input className="input mono" placeholder="NAME" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input" type="password" placeholder="value" value={value} autoComplete="off" onChange={(e) => setValue(e.target.value)} />
        <Button size="sm" busy={save.busy} onClick={submit}>Store secret</Button>
      </div>
      {save.error && <div className="form-error">{save.error}</div>}
    </Panel>
  );
}
