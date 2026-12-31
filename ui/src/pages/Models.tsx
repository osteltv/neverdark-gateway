import { useState } from 'react';
import { updateConfig, useApi } from '../api.ts';
import { Badge, Card, Empty, ErrorNote, Field, Form, Page, Table, UNKNOWN, num, useAction } from '../components.tsx';

const CAPS = ['tools', 'vision', 'json', 'reasoning'] as const;

export function Models() {
  const { data, error, reload } = useApi<any[]>('models');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<any>();
  const action = useAction();
  const models = data?.filter((m) => m.kind === 'model' && m.id.toLowerCase().includes(filter.toLowerCase()));

  const save = (d: Record<string, string>) =>
    action.run(async () => {
      await updateConfig((c) => {
        const entry = (c.models[selected.id] ??= {});
        if (d.input && d.output) entry.pricing = { inputPerMTok: Number(d.input), outputPerMTok: Number(d.output) };
        else delete entry.pricing;
        if (d.context) entry.contextWindow = Number(d.context);
        else delete entry.contextWindow;
      });
      await reload();
      setSelected(undefined);
      return 'Saved.';
    });

  return (
    <Page title="Models" intro="Loaded from your providers. A capability or price shows as Unknown unless the provider reports it or you set it.">
      <ErrorNote message={error} />
      {action.notice}
      {selected && (
        <Card title={`Settings for ${selected.id}`} actions={<button className="secondary" onClick={() => setSelected(undefined)}>Close</button>}>
          <Form key={selected.id} onSubmit={save}>
            <Field label="Input price, USD per million tokens">
              <input name="input" type="number" step="any" min="0" defaultValue={selected.pricing?.inputPerMTok ?? ''} />
            </Field>
            <Field label="Output price, USD per million tokens">
              <input name="output" type="number" step="any" min="0" defaultValue={selected.pricing?.outputPerMTok ?? ''} />
            </Field>
            <Field label="Context window, tokens">
              <input name="context" type="number" min="1" defaultValue={selected.contextWindow ?? ''} />
            </Field>
            <button disabled={action.busy}>Save</button>
          </Form>
        </Card>
      )}
      <Card actions={<input aria-label="Filter models" placeholder="Filter models" value={filter} onChange={(e) => setFilter(e.target.value)} />}>
        {!models ? <p className="muted">Loading…</p> : (
          <Table
            head={['Model', 'Where', 'Context', 'Capabilities', 'Price per M in / out']}
            empty={<Empty title="No models">Add a provider and press “Test &amp; load models” on the <a href="#/providers">Providers</a> page.</Empty>}
            rows={models.map((m) => {
              const known = CAPS.filter((c) => m.capabilities?.[c] !== undefined);
              return {
                key: m.id,
                onClick: () => setSelected(m),
                cells: [
                  <code>{m.id}</code>,
                  m.local ? 'Local' : 'Cloud',
                  num(m.contextWindow),
                  known.length
                    ? known.filter((c) => m.capabilities[c]).map((c) => <Badge key={c}>{c}</Badge>)
                    : <span className="muted">{UNKNOWN}</span>,
                  m.pricing ? `$${m.pricing.inputPerMTok} / $${m.pricing.outputPerMTok}` : m.local ? 'No provider fee' : UNKNOWN,
                ],
              };
            })}
          />
        )}
      </Card>
    </Page>
  );
}
