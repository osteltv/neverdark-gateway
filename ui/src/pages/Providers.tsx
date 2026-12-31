import { useState } from 'react';
import { api, updateConfig, useApi } from '../api.ts';
import { Badge, Card, Empty, ErrorNote, Field, Form, Page, useAction } from '../components.tsx';

export function Providers() {
  const status = useApi('status', 5000);
  const presets = useApi<any[]>('presets');
  const [presetId, setPreset] = useState('');
  const action = useAction();
  const preset = presets.data?.find((p) => p.id === presetId);
  const providers: any[] | undefined = status.data?.providers;

  const run = (fn: () => Promise<string | void>) => action.run(fn).then((ok) => (status.reload(), ok));
  const test = (id: string) =>
    run(async () => {
      const r = await api(`providers/${id}/discover`, 'POST');
      return `${id} answered in ${r.latencyMs} ms and listed ${r.models} model(s). This checks connectivity and the key, not completions.`;
    });

  return (
    <Page title="Providers" intro="Model services this gateway can send requests to. Keys are encrypted and never shown again.">
      <ErrorNote message={status.error} />
      {action.notice}
      {providers && !providers.length && <Card><Empty title="No providers configured">Add one below. Local runtimes such as Ollama need no key.</Empty></Card>}
      {providers?.map((p) => (
        <Card
          key={p.id}
          title={p.id}
          actions={
            <>
              <button disabled={action.busy} onClick={() => test(p.id)}>Test &amp; load models</button>
              <button className="secondary" onClick={() => run(() => updateConfig((c) => void (c.providers[p.id].enabled = !p.enabled)).then(() => {}))}>
                {p.enabled ? 'Disable' : 'Enable'}
              </button>
              <button
                className="danger"
                onClick={() => confirm(`Remove ${p.id}, its key and its route targets?`) && run(() => api(`providers/${p.id}`, 'DELETE').then(() => {}))}
              >
                Remove
              </button>
            </>
          }
        >
          <dl>
            <dt>Data is sent to</dt><dd><code>{p.baseUrl}</code> <Badge tone={p.local ? 'good' : 'neutral'}>{p.local ? 'local' : 'cloud'}</Badge></dd>
            <dt>Credential</dt>
            <dd>{p.credential === 'stored' ? 'Stored' : p.credential === 'missing' ? <Badge tone="warn">missing</Badge> : 'None'}</dd>
            {!p.enabled && <><dt>State</dt><dd><Badge tone="warn">disabled</Badge></dd></>}
          </dl>
          {!p.local && (
            <Form onSubmit={({ apiKey }, form) => run(async () => { await api(`providers/${p.id}/key`, 'POST', { apiKey }); form.reset(); return 'Key stored.'; })}>
              <Field label={p.credential === 'stored' ? 'Replace API key' : 'API key'}>
                <input name="apiKey" type="password" required autoComplete="off" />
              </Field>
              <button className="secondary">Save key</button>
            </Form>
          )}
        </Card>
      ))}
      <Card title="Add a provider">
        <Form
          onSubmit={(d, form) =>
            run(async () => {
              const { id } = await api('providers', 'POST', { preset: d.preset, id: d.id || undefined, baseUrl: d.baseUrl, apiKey: d.apiKey || undefined, local: d.local === 'on' });
              form.reset();
              setPreset('');
              return `Added ${id}. Use “Test & load models” to check it.`;
            })
          }
        >
          <Field label="Provider">
            <select name="preset" required value={presetId} onChange={(e) => setPreset(e.target.value)}>
              <option value="" disabled>Choose…</option>
              {presets.data?.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </Field>
          {preset && (
            <>
              <Field label="Name" hint="Used in model names, like name/model">
                <input key={preset.id} name="id" defaultValue={preset.id} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" required />
              </Field>
              <Field label="Base URL" hint={preset.note}>
                <input key={preset.id} name="baseUrl" type="url" defaultValue={preset.baseUrl} required />
              </Field>
              {!preset.local && (
                <Field label="API key" hint={preset.needsKey ? undefined : 'Optional'}>
                  <input name="apiKey" type="password" autoComplete="off" required={preset.needsKey} />
                </Field>
              )}
              <label className="check">
                <input key={preset.id} type="checkbox" name="local" defaultChecked={preset.local} />
                Runs on hardware I control (allowed in local-only mode)
              </label>
              <button disabled={action.busy}>Add provider</button>
            </>
          )}
        </Form>
      </Card>
    </Page>
  );
}
