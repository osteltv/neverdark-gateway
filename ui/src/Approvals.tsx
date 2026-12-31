import { api, useApi } from './api.ts';

/** Tool calls waiting for a person. Shown on every page. */
export function Approvals() {
  const { data, reload } = useApi<any[]>('approvals', 2000);
  if (!data?.length) return null;
  return (
    <div className="approvals" role="alert">
      {data.map((a) => (
        <div key={a.id} className="approval">
          <div>
            <strong>{a.requester}</strong> wants to run <code>{a.server}__{a.tool}</code>
            <pre>{JSON.stringify(a.args, null, 2)}</pre>
          </div>
          <div className="row">
            <button onClick={() => api(`approvals/${a.id}`, 'POST', { approve: true }).finally(reload)}>Approve</button>
            <button className="secondary" onClick={() => api(`approvals/${a.id}`, 'POST', { approve: false }).finally(reload)}>Deny</button>
          </div>
        </div>
      ))}
    </div>
  );
}
