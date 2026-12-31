import { useState } from 'react';
import { updateConfig, useApi } from '../api.ts';
import { Card, Empty, ErrorNote, Field, Form, Page, Table, ms, num, usd, useAction } from '../components.tsx';

export function Usage() {
  const [days, setDays] = useState(7);
  const usage = useApi<any>(`usage?days=${days}`, 10_000);
  const config = useApi('config');
  const action = useAction();
  const u = usage.data;
  const save = (mutate: (c: any) => void, form?: HTMLFormElement) =>
    action.run(async () => {
      await updateConfig(mutate);
      await config.reload();
      form?.reset();
      return 'Saved.';
    });

  const breakdown = (title: string, label: string, rows: any[]) => (
    <Card title={title}>
      <Table
        head={[label, 'Requests', 'Errors', 'Tokens in', 'Tokens out', 'Estimated cost', 'Avg latency']}
        empty={<Empty title="Nothing recorded in this period" />}
        rows={rows.map((r) => ({
          key: r.key,
          cells: [r.key, num(r.requests), num(r.errors), num(r.input_tokens), num(r.output_tokens),
            <>{usd(r.cost_usd)}{r.unknown_cost ? <small className="muted"> + {r.unknown_cost} unknown</small> : null}</>, ms(r.latency_ms)],
        }))}
      />
    </Card>
  );

  const max = Math.max(1, ...(u?.byDay.map((d: any) => d.requests) ?? []));
  return (
    <Page
      title="Usage & cost"
      intro="Costs are estimates from token counts and known prices, unless the provider reports them. They are not a bill."
      actions={
        <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={1}>Last 24 hours</option>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      }
    >
      <ErrorNote message={usage.error} />
      {action.notice}
      {!!u?.byDay.length && (
        <Card title="Requests per day">
          <div className="bars">
            {u.byDay.map((d: any) => (
              <div key={d.key} title={`${d.key}: ${d.requests} requests`}>
                <span>{d.requests}</span>
                <i style={{ height: `${(d.requests / max) * 100}%` }} />
                <small className="muted">{d.key.slice(5)}</small>
              </div>
            ))}
          </div>
        </Card>
      )}
      {u && breakdown('By model', 'Served by', u.byModel)}
      {u && breakdown('By agent', 'Agent', u.byAgent)}
      <Card title="Budgets">
        <p className="muted">Requests are refused once a limit is reached. Cloud models without a known price are refused under a money budget.</p>
        {config.data && (
          <Table
            head={['Applies to', 'Period', 'Limit', '']}
            empty={<Empty title="No budgets set">Spending is not limited.</Empty>}
            rows={config.data.budgets.map((b: any, i: number) => ({
              key: String(i),
              cells: [b.scope, b.period, [b.usd && `$${b.usd}`, b.tokens && `${num(b.tokens)} tokens`].filter(Boolean).join(', '),
                <button className="link" onClick={() => save((c) => void c.budgets.splice(i, 1))}>Delete</button>],
            }))}
          />
        )}
        <Form
          onSubmit={(d, form) =>
            save((c) => void c.budgets.push({ scope: d.scope.trim(), period: d.period, ...(d.usd ? { usd: Number(d.usd) } : {}), ...(d.tokens ? { tokens: Number(d.tokens) } : {}) }), form)
          }
        >
          <Field label="Applies to" hint="global, provider:name or token:name"><input name="scope" required defaultValue="global" /></Field>
          <Field label="Period">
            <select name="period"><option value="day">Per day</option><option value="month">Per month</option></select>
          </Field>
          <Field label="USD limit"><input name="usd" type="number" step="any" min="0" /></Field>
          <Field label="Token limit"><input name="tokens" type="number" min="1" /></Field>
          <button disabled={action.busy}>Add budget</button>
        </Form>
      </Card>
    </Page>
  );
}
