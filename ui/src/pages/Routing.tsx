import { updateConfig, useApi } from '../api.ts';
import { Card, Empty, ErrorNote, Field, Form, Page, Table, lines, useAction } from '../components.tsx';

export function Routing() {
  const config = useApi('config');
  const models = useApi<any[]>('models');
  const action = useAction();
  const c = config.data;
  const save = (mutate: (c: any) => void, form?: HTMLFormElement) =>
    action.run(async () => {
      await updateConfig(mutate);
      await config.reload();
      form?.reset();
      return 'Saved.';
    });

  return (
    <Page
      title="Routing"
      intro="A route is a virtual model with a fallback chain. Asking for provider/model directly always uses exactly that model."
    >
      <ErrorNote message={config.error} />
      {action.notice}
      <datalist id="model-ids">{models.data?.filter((m) => m.kind === 'model').map((m) => <option key={m.id} value={m.id} />)}</datalist>
      <Card title="Routes">
        {c && (
          <Table
            head={['Name', 'Targets in order', 'Strategy', 'Privacy', '']}
            empty={<Empty title="No routes">Create one below to get automatic fallback between models.</Empty>}
            rows={Object.entries<any>(c.routes).map(([name, r]) => ({
              key: name,
              cells: [
                <code>{name}</code>,
                r.targets.join(' → '),
                r.strategy ?? 'priority',
                r.privacy === 'local-only' ? 'Local only' : 'Any',
                <button className="link" onClick={() => save((cfg) => {
                  delete cfg.routes[name];
                  for (const [alias, target] of Object.entries(cfg.aliases)) if (target === name) delete cfg.aliases[alias];
                })}>Delete</button>,
              ],
            }))}
          />
        )}
        <Form
          onSubmit={(d, form) =>
            save((cfg) => {
              cfg.routes[d.name.trim()] = {
                targets: lines(d.targets),
                strategy: d.strategy,
                privacy: d.privacy,
                ...(d.maxIn ? { maxInputPerMTok: Number(d.maxIn) } : {}),
                ...(d.maxOut ? { maxOutputPerMTok: Number(d.maxOut) } : {}),
              };
            }, form)
          }
        >
          <Field label="Route name"><input name="name" required pattern="[^\/\s]+" /></Field>
          <Field label="Targets" hint="One provider/model per line, most preferred first">
            <textarea name="targets" required rows={3} />
          </Field>
          <Field label="Strategy">
            <select name="strategy">
              <option value="priority">In the order listed</option>
              <option value="cheapest">Cheapest known price first</option>
              <option value="fastest">Fastest observed first</option>
              <option value="round-robin">Rotate</option>
            </select>
          </Field>
          <Field label="Privacy">
            <select name="privacy">
              <option value="any">Any provider</option>
              <option value="local-only">Local providers only</option>
            </select>
          </Field>
          <Field label="Max input price per M" hint="Optional. Unpriced cloud models are excluded."><input name="maxIn" type="number" step="any" min="0" /></Field>
          <Field label="Max output price per M" hint="Optional"><input name="maxOut" type="number" step="any" min="0" /></Field>
          <button disabled={action.busy}>Save route</button>
        </Form>
      </Card>
      <Card title="Aliases">
        <p className="muted">Map a name an app insists on (a trailing * matches any suffix) to a route or provider/model. Only mappings listed here are applied.</p>
        {c && (
          <Table
            head={['Requested name', 'Goes to', '']}
            empty={<Empty title="No aliases" />}
            rows={Object.entries<string>(c.aliases).map(([from, to]) => ({
              key: from,
              cells: [<code>{from}</code>, <code>{to}</code>, <button className="link" onClick={() => save((cfg) => void delete cfg.aliases[from])}>Delete</button>],
            }))}
          />
        )}
        <Form onSubmit={(d, form) => save((cfg) => void (cfg.aliases[d.from.trim()] = d.to.trim()), form)}>
          <Field label="Requested name"><input name="from" required /></Field>
          <Field label="Goes to"><input name="to" required list="model-ids" /></Field>
          <button disabled={action.busy}>Save alias</button>
        </Form>
      </Card>
      {c && (
        <Card title="Retries and circuit breaker">
          <Form
            key={JSON.stringify([c.retry, c.breaker])}
            onSubmit={(d) => save((cfg) => {
              cfg.retry.maxRetries = Number(d.retries);
              cfg.breaker = { failures: Number(d.failures), cooldownMs: Number(d.cooldown) * 1000 };
            })}
          >
            <Field label="Retries per target"><input name="retries" type="number" min="0" max="10" defaultValue={c.retry.maxRetries} /></Field>
            <Field label="Failures before a model is skipped"><input name="failures" type="number" min="1" defaultValue={c.breaker.failures} /></Field>
            <Field label="Skip for, seconds"><input name="cooldown" type="number" min="1" defaultValue={c.breaker.cooldownMs / 1000} /></Field>
            <button disabled={action.busy}>Save</button>
          </Form>
        </Card>
      )}
    </Page>
  );
}
