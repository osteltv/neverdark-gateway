import { useState } from 'react';
import { api, useApi } from '../api.ts';
import { Badge, Card, Empty, Page, Table, useAction } from '../components.tsx';

export function Diagnostics() {
  const status = useApi('status', 10_000);
  const [checks, setChecks] = useState<any[]>();
  const action = useAction();
  return (
    <Page
      title="Diagnostics"
      intro="Checks contact each provider for real."
      actions={<button disabled={action.busy} onClick={() => action.run(async () => setChecks(await api('doctor')))}>{action.busy ? 'Checking…' : 'Run checks'}</button>}
    >
      {action.notice}
      <Card title="Results">
        {checks ? (
          <Table
            head={['Check', 'Result', 'Detail']}
            empty={null}
            rows={checks.map((c) => ({
              key: c.name,
              cells: [c.name, <Badge tone={c.status === 'ok' ? 'good' : c.status === 'error' ? 'bad' : 'warn'}>{c.status}</Badge>, c.detail],
            }))}
          />
        ) : (
          <Empty title="Not run yet">Press “Run checks”.</Empty>
        )}
      </Card>
      {status.data && (
        <Card title="About">
          <dl>
            <dt>Version</dt><dd>{status.data.version}</dd>
            <dt>Data folder</dt><dd><code>{status.data.dataDir}</code></dd>
            <dt>Config schema version</dt><dd>{status.data.configVersion}</dd>
          </dl>
        </Card>
      )}
    </Page>
  );
}
