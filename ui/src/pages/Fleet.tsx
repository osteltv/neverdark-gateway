import { useState } from 'react';
import { api, updateConfig, useApi } from '../api.ts';
import { ago, compact, ms, usd } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Chip, Copy, Dot, Empty, Field, KV, PageHead, Panel, useAction } from '../ui/kit.tsx';
import { IconAlert, IconFleet, IconPlus, IconRefresh, IconTrash } from '../ui/icons.tsx';

export function Fleet({ go }: { go: (path: string) => void }) {
  const { status, refresh } = useStore();
  const config = useApi('config');
  const models = useApi('models', 30_000);
  const presets = useApi('presets', 0);
  const [selected, setSelected] = useState('');
  const [adding, setAdding] = useState(false);
  const [keyFor, setKeyFor] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [form, setForm] = useState({ preset: '', id: '', baseUrl: '', apiKey: '', local: false });
  const discover = useAction();
  const keyAction = useAction();
  const add = useAction();
  const remove = useAction();
  const toggle = useAction();

  const providers = config.data?.providers ?? {};
  const list = Object.entries<any>(providers);
  const health: any[] = status?.health ?? [];
  const modelsBy = (id: string) => (models.data ?? []).filter((m: any) => m.kind === 'model' && String(m.id).startsWith(`${id}/`));

  const runDiscover = (id: string) =>
    discover.run(async () => {
      await api(`providers/${encodeURIComponent(id)}/discover`, 'POST');
      await Promise.all([models.reload(), refresh('status')]);
    }, `${id} answered — models updated`);

  const saveKey = (id: string) =>
    keyAction.run(async () => {
      await api(`providers/${encodeURIComponent(id)}/key`, 'POST', { apiKey });
      setApiKey('');
      setKeyFor('');
      await refresh('status');
    }, 'Credential stored in the vault');

  const setEnabled = (id: string, enabled: boolean) =>
    toggle.run(async () => {
      await updateConfig((c) => {
        c.providers[id].enabled = enabled;
      });
      await config.reload();
    }, enabled ? `${id} enabled` : `${id} disabled`);

  const drop = (id: string) =>
    remove.run(async () => {
      await api(`providers/${encodeURIComponent(id)}`, 'DELETE');
      setSelected('');
      await Promise.all([config.reload(), models.reload(), refresh('status')]);
    }, `${id} removed`);

  const preset = (presets.data ?? []).find((p: any) => p.id === form.preset);
  const submit = () =>
    add.run(async () => {
      const id = form.id.trim() || form.preset;
      await api('providers', 'POST', {
        preset: form.preset,
        id,
        ...(form.baseUrl ? { baseUrl: form.baseUrl } : {}),
        ...(form.apiKey ? { apiKey: form.apiKey } : {}),
        ...(form.local ? { local: true } : {}),
      });
      setAdding(false);
      setForm({ preset: '', id: '', baseUrl: '', apiKey: '', local: false });
      setSelected(id);
      await Promise.all([config.reload(), models.reload(), refresh('status')]);
    }, 'Provider added');

  return (
    <>
      <PageHead
        eyebrow="Fleet"
        title="Providers and their models"
        sub="Every provider listed here is configured in your gateway. Model catalogues come from the provider's own listing, refreshed when you run discovery."
        actions={<Button variant="primary" onClick={() => setAdding((a) => !a)}><IconPlus size={13} /> Add provider</Button>}
      />

      {adding && (
        <Panel title="Add a provider" actions={<Button size="sm" onClick={() => setAdding(false)}>Close</Button>} pad>
          <div className="form-grid">
            <div className="form-row">
              <Field label="Preset" hint="Base URL and protocol come from the preset; you can override the URL.">
                <select className="input" value={form.preset} onChange={(e) => setForm({ ...form, preset: e.target.value })}>
                  <option value="">Choose a preset…</option>
                  {(presets.data ?? []).map((p: any) => (
                    <option key={p.id} value={p.id}>{p.label}{p.local ? ' (local)' : ''}</option>
                  ))}
                </select>
              </Field>
              <Field label="Provider id" hint="Used in provider/model references.">
                <input className="input mono" value={form.id} placeholder={form.preset || 'ollama'} onChange={(e) => setForm({ ...form, id: e.target.value })} />
              </Field>
            </div>
            <Field label="Base URL" hint={preset?.note ?? 'Leave empty to use the preset URL.'}>
              <input className="input mono" value={form.baseUrl} placeholder={preset?.baseUrl ?? ''} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
            </Field>
            <div className="form-row">
              <Field label="API key" hint="Stored encrypted in the local vault; never written to the config file.">
                <input className="input" type="password" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} placeholder={preset?.needsKey ? 'required for this provider' : 'not required'} autoComplete="off" />
              </Field>
              <Field label="Scope" hint="Local providers are allowed under local-only privacy.">
                <select className="input" value={form.local ? 'local' : 'cloud'} onChange={(e) => setForm({ ...form, local: e.target.value === 'local' })}>
                  <option value="cloud">cloud</option>
                  <option value="local">local / self-hosted</option>
                </select>
              </Field>
            </div>
            <div className="form-actions">
              <Button variant="primary" busy={add.busy} onClick={submit} disabled={!form.preset}>Add provider</Button>
              {add.error && <span className="form-error">{add.error}</span>}
            </div>
          </div>
        </Panel>
      )}

      <div className="cols-2 wide-left">
        <Panel title="Providers" meta={`${list.length}`}>
          {list.length === 0 ? (
            <Empty icon={<IconFleet size={20} />} title="No provider configured" body="Add a provider to give the gateway somewhere to send traffic. Nothing is pre-filled: you choose the endpoint and credential." />
          ) : (
            <ul className="fleet-list">
              {list.map(([id, p]) => {
                const mine = health.filter((h) => h.model.startsWith(`${id}/`));
                const open = mine.filter((h) => h.circuit === 'open');
                const tone = p.enabled === false ? 'neutral' : open.length ? 'bad' : p.credential === 'missing' ? 'warn' : 'ok';
                const count = modelsBy(id).length;
                return (
                  <li key={id} className={`fleet-row${selected === id ? ' on' : ''}`}>
                    <button className="fleet-main" onClick={() => setSelected(selected === id ? '' : id)}>
                      <Dot tone={tone as any} />
                      <span className="fleet-id mono">{id}</span>
                      <span className="fleet-url mono dim">{p.baseUrl}</span>
                      <span className="fleet-chips">
                        <Chip tone="neutral">{p.type}</Chip>
                        <Chip tone={p.local ? 'ok' : 'neutral'}>{p.local ? 'local' : 'cloud'}</Chip>
                        <Chip tone={p.credential === 'stored' ? 'ok' : p.credential === 'missing' ? 'bad' : 'neutral'}>
                          {p.credential === 'stored' ? 'credential stored' : p.credential === 'missing' ? 'no credential' : 'no key needed'}
                        </Chip>
                        {p.enabled === false && <Chip tone="warn">disabled</Chip>}
                        {open.length > 0 && <Chip tone="bad">circuit open</Chip>}
                      </span>
                      <span className="fleet-count mono dim">{count} model{count === 1 ? '' : 's'}</span>
                    </button>
                    {selected === id && (
                      <div className="fleet-detail">
                        <div className="fleet-actions">
                          <Button size="sm" busy={discover.busy} onClick={() => runDiscover(id)}><IconRefresh size={12} /> Discover models</Button>
                          <Button size="sm" onClick={() => setKeyFor(keyFor === id ? '' : id)}>Set credential</Button>
                          <Button size="sm" onClick={() => setEnabled(id, p.enabled === false)} busy={toggle.busy}>
                            {p.enabled === false ? 'Enable' : 'Disable'}
                          </Button>
                          <Button size="sm" variant="danger" busy={remove.busy} onClick={() => drop(id)}><IconTrash size={12} /> Remove</Button>
                        </div>
                        {keyFor === id && (
                          <div className="inline-form">
                            <input className="input" type="password" placeholder="Paste the provider API key" value={apiKey} autoComplete="off" onChange={(e) => setApiKey(e.target.value)} />
                            <Button size="sm" variant="primary" busy={keyAction.busy} onClick={() => saveKey(id)} disabled={!apiKey}>Store</Button>
                          </div>
                        )}
                        <KV
                          items={[
                            ['Endpoint', <span className="mono small">{p.baseUrl}</span>],
                            ['Key reference', <span className="mono small">{p.keyRef ?? 'none'}</span>],
                            ['Discovered models', `${count}`],
                            ['Breaker state', mine.length ? mine.map((h) => `${h.model.split('/')[1]}: ${h.circuit}`).join(', ') : 'never contacted'],
                            ['Last error', mine.find((h) => h.lastError)?.lastError ?? 'none recorded'],
                            ['Last success', mine.find((h) => h.lastOk)?.lastOk ? ago(mine.find((h) => h.lastOk)!.lastOk) : 'never'],
                          ]}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel
          title={selected ? `Models · ${selected}` : 'Model catalogue'}
          meta={selected ? `${modelsBy(selected).length}` : undefined}
          actions={selected ? <Button size="sm" onClick={() => go('/routes')}>Use in a route</Button> : undefined}
        >
          {!selected ? (
            <Empty title="Select a provider" body="Its discovered models, context windows and prices appear here." />
          ) : modelsBy(selected).length === 0 ? (
            <Empty
              title="No models discovered yet"
              body="Run discovery to read this provider's own model listing. The gateway never invents a catalogue."
              action={<Button size="sm" variant="primary" busy={discover.busy} onClick={() => runDiscover(selected)}>Discover now</Button>}
            />
          ) : (
            <table className="tbl dense">
              <thead>
                <tr><th>Model</th><th className="r">Context</th><th className="r">$/Mtok in</th><th className="r">$/Mtok out</th><th>Capabilities</th></tr>
              </thead>
              <tbody>
                {modelsBy(selected).map((m: any) => (
                  <tr key={m.id}>
                    <td className="mono">{String(m.id).slice(selected.length + 1)}</td>
                    <td className="r mono dim">{m.contextWindow ? compact(m.contextWindow) : 'unknown'}</td>
                    <td className="r mono dim">{m.pricing ? usd(m.pricing.inputPerMTok) : 'unknown'}</td>
                    <td className="r mono dim">{m.pricing ? usd(m.pricing.outputPerMTok) : 'unknown'}</td>
                    <td>
                      <span className="chips">
                        {m.capabilities?.tools && <Chip tone="neutral">tools</Chip>}
                        {m.capabilities?.vision && <Chip tone="neutral">vision</Chip>}
                        {m.capabilities?.reasoning && <Chip tone="neutral">reasoning</Chip>}
                        {!m.capabilities?.tools && !m.capabilities?.vision && !m.capabilities?.reasoning && <span className="dim small">not reported</span>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>

      <Panel title="Discovery is a real call" pad>
        <div className="row gap">
          <IconAlert size={14} />
          <p className="muted small">
            Discovery asks the provider for its model list with the credential you stored. A failure is shown as a failure — the catalogue is never filled in by hand.
            Models without a reported price show <span className="mono">unknown</span>, and a budget that needs a price will block them unless you allow it.
          </p>
        </div>
        {list.length > 0 && (
          <div className="row gap wrap">
            <span className="dim small">Endpoints:</span>
            {list.map(([id, p]) => <Copy key={id} value={`${p.baseUrl}`} label={id} />)}
          </div>
        )}
      </Panel>
    </>
  );
}
