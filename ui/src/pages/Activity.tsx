import { useState } from 'react';
import { api, useApi } from '../api.ts';
import { Card, ErrorNote, Page, ms, useAction } from '../components.tsx';
import { RequestTable } from '../RequestTable.tsx';

function download(name: string, data: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([data]));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function Activity() {
  const requests = useApi<any[]>('requests?limit=200', 5000);
  const [selected, setSelected] = useState<any>();
  const [content, setContent] = useState<any>();
  const action = useAction();
  const open = (r: any) => {
    setSelected(r);
    setContent(undefined);
    void api(`requests/${r.id}/content`).then(setContent, () => {});
  };
  const exportAs = (format: string) =>
    action.run(async () => download(`neverdark-requests.${format}`, (await api(`export?format=${format}`)).data));

  return (
    <Page
      title="Activity"
      intro="The latest 200 requests. Select one for details."
      actions={
        <>
          <button className="secondary" disabled={!requests.data?.length} onClick={() => exportAs('csv')}>Export CSV</button>
          <button className="secondary" disabled={!requests.data?.length} onClick={() => exportAs('jsonl')}>Export JSONL</button>
        </>
      }
    >
      <ErrorNote message={requests.error} />
      {action.notice}
      {selected && (
        <Card title={selected.id} actions={<button className="secondary" onClick={() => setSelected(undefined)}>Close</button>}>
          <dl>
            <dt>Protocol</dt><dd>{selected.protocol}{selected.stream ? ', streaming' : ''}</dd>
            <dt>Retries</dt><dd>{selected.retries}</dd>
            <dt>Tool calls requested by the model</dt><dd>{selected.tool_calls}</dd>
            <dt>Time to first output</dt><dd>{selected.ttft_ms == null ? '—' : ms(selected.ttft_ms)}</dd>
            <dt>Cost basis</dt><dd>{selected.cost_source ?? '—'}</dd>
            {selected.error && <><dt>Error</dt><dd>{selected.error}</dd></>}
            {selected.adaptations && <><dt>Changes made by the gateway</dt><dd>{selected.adaptations}</dd></>}
            {selected.attempts && (
              <><dt>Failed attempts</dt><dd>{JSON.parse(selected.attempts).map((a: any, i: number) => <div key={i}><code>{a.target}</code> {a.error}</div>)}</dd></>
            )}
          </dl>
          {content ? (
            <>
              <h2>Request</h2><pre>{content.request}</pre>
              <h2>Response</h2><pre>{content.response}</pre>
            </>
          ) : (
            <p className="muted">Prompt and reply were not stored.</p>
          )}
        </Card>
      )}
      <Card><RequestTable requests={requests.data} onSelect={open} /></Card>
    </Page>
  );
}
