import { useState } from 'react';
import { Link } from 'react-router-dom';
import { KeyRound, ShieldAlert } from 'lucide-react';
import { Badge, Button, CopyButton, Field, Select, useToast } from '../ui.tsx';
import { post } from '../../lib/api.ts';
import type { StepProps } from './shared.tsx';

const STATUS_LABEL = {
  tested: 'tested end to end',
  documented: 'documented configuration',
  unverified: 'not yet verified',
} as const;

/**
 * Step 6 — the AI client and its gateway key.
 *
 * The key is created by the same endpoint the Clients screen uses and belongs to
 * the client, so the traffic it carries is attributed to that client. Only the
 * hash is stored: the value is shown once here and cannot be recovered later.
 */
export function StepClient({ data, refresh }: StepProps) {
  const clients = data.clients;
  const provisioned = clients.filter((client) => client.key);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState<{ name: string; key: string } | null>(null);
  const toast = useToast();

  const selected = clients.find((client) => client.id === pick) ?? null;

  const provision = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      const result = await post<{ key?: string }>(`/api/clients/${selected.id}/provision`, {});
      if (result.key) setRevealed({ name: selected.name, key: result.key });
      await refresh();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not issue a key', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {provisioned.length > 0 ? (
        <div className="space-y-2">
          {provisioned.map((client) => (
            <div key={client.id} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-sunken/50 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[12.5px] text-slate-200">{client.name}</span>
                  <Badge tone="neutral">{STATUS_LABEL[client.status]}</Badge>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-600">
                  {client.key?.prefix}… · {client.key?.requestCount ?? 0} request{client.key?.requestCount === 1 ? '' : 's'}
                </div>
              </div>
              <Badge tone="success">key issued</Badge>
            </div>
          ))}
        </div>
      ) : null}

      {revealed ? (
        <div className="mt-3 rounded-xl border border-mint-500/30 bg-mint-500/[0.06] px-3.5 py-3">
          <div className="text-[12px] font-medium text-mint-400">Key for {revealed.name}</div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-slate-400">
            Copy it now. Only a hash is stored, so this value cannot be shown again — rotate the key on the Clients screen if you lose it.
          </p>
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-sunken px-3 py-2">
            <code className="min-w-0 flex-1 break-all font-mono text-[11.5px] text-slate-200">{revealed.key}</code>
            <CopyButton value={revealed.key} />
          </div>
        </div>
      ) : null}

      <div className="mt-4 rounded-xl border border-line bg-sunken/40 px-4 py-4">
        <div className="text-[12px] font-medium text-slate-300">Choose the client you use</div>
        <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">
          The key belongs to that client, so its traffic and budget are attributed to it. Every client reaches this gateway the same way: the base URL{' '}
          <span className="font-mono text-slate-400">{data.baseUrl}</span> and the key below.
        </p>

        <div className="mt-3">
          <Field label="Client">
            <Select value={pick} onChange={(event) => setPick(event.target.value)}>
              <option value="">Choose a client…</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                  {client.key ? ' — key issued' : ''}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {selected ? (
          <div className="mt-3 rounded-xl border border-line bg-panel-2/50 px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12.5px] text-slate-200">{selected.name}</span>
              <Badge tone="neutral">{STATUS_LABEL[selected.status]}</Badge>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">{selected.summary}</p>
            {selected.connect ? (
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-500">
                <span className="text-slate-400">Connects by:</span> {selected.connect}
              </p>
            ) : null}

            {selected.body ? (
              <div className="mt-3 overflow-hidden rounded-xl border border-line">
                <div className="flex items-center justify-between border-b border-line/70 bg-sunken px-3 py-2">
                  <span className="font-mono text-[11px] text-slate-500">{selected.filename}</span>
                  <CopyButton value={selected.body} />
                </div>
                <pre className="overflow-x-auto px-4 py-3 font-mono text-[12px] leading-relaxed text-slate-300">
                  <code>{selected.body}</code>
                </pre>
              </div>
            ) : (
              <div className="mt-3 flex items-start gap-2 text-[11.5px] leading-relaxed text-slate-500">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/70" />
                <span>{selected.notes ?? 'No configuration is claimed for this client yet.'}</span>
              </div>
            )}

            {selected.body ? (
              <p className="mt-2 text-[11.5px] leading-relaxed text-slate-600">
                Replace <code className="font-mono text-slate-400">ndg_your_gateway_key</code> with the key you issue below.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="mt-3.5 flex items-center gap-2">
          <Button variant="primary" size="sm" onClick={() => void provision()} loading={busy} disabled={!selected}>
            <KeyRound className="h-3.5 w-3.5" />
            {selected?.key ? 'Rotate key' : 'Issue key'}
          </Button>
          {selected?.key ? (
            <span className="text-[11.5px] text-amber-400">This client already has a key — issuing again replaces it.</span>
          ) : null}
        </div>
      </div>

      <p className="mt-4 text-[11.5px] leading-relaxed text-slate-600">
        Every client and its configuration live on the{' '}
        <Link to="/clients" className="text-slate-400 underline decoration-line hover:text-ember-400">
          Clients
        </Link>{' '}
        screen, where budgets can be set and keys rotated or revoked.
      </p>
    </div>
  );
}
