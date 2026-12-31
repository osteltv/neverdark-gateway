import { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgeCheck, FileQuestion, Info, KeyRound, RefreshCw, ShieldAlert, Star, Trash2 } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import { Badge, Button, Card, CopyButton, EmptyState, Input, Modal, Spinner, Tabs, useToast } from '../components/ui.tsx';
import { del, get, patch, post } from '../lib/api.ts';
import { formatNumber, formatUsd, relativeTime } from '../lib/format.ts';
import type { ClientStatus, GatewayClient } from '../lib/types.ts';

const CATEGORIES = [
  { id: 'coding-agent', label: 'Coding agents' },
  { id: 'sdk', label: 'SDKs & HTTP' },
  { id: 'editor', label: 'Editors' },
] as const;

const STATUS_TONE: Record<ClientStatus, 'success' | 'neutral' | 'warning'> = {
  tested: 'success',
  documented: 'neutral',
  unverified: 'warning',
};

const STATUS_LABEL: Record<ClientStatus, string> = {
  tested: 'tested end to end',
  documented: 'documented configuration',
  unverified: 'not yet verified',
};

function StatusBadge({ status }: { status: ClientStatus }) {
  const Icon = status === 'tested' ? BadgeCheck : status === 'unverified' ? FileQuestion : Info;
  return (
    <Badge tone={STATUS_TONE[status]}>
      <Icon className="h-3 w-3" />
      {STATUS_LABEL[status]}
    </Badge>
  );
}

function UsageRow({ client }: { client: GatewayClient }) {
  if (!client.usage || client.usage.requests === 0) {
    return (
      <p className="text-[12px] leading-relaxed text-slate-500">
        No traffic through this client yet. Requests made with its key appear here, and in Requests.
      </p>
    );
  }
  const stats = [
    { label: 'Requests', value: formatNumber(client.usage.requests) },
    { label: 'Errors', value: formatNumber(client.usage.errors) },
    { label: 'Tokens', value: formatNumber(client.usage.promptTokens + client.usage.completionTokens) },
    { label: 'Estimated spend', value: `${formatUsd(client.usage.costUsd)} est.` },
  ];
  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-lg border border-line bg-[#080a0f] px-3 py-2">
            <div className="text-[10.5px] uppercase tracking-[0.14em] text-slate-600">{stat.label}</div>
            <div className="mt-0.5 font-mono text-[13px] text-slate-200">{stat.value}</div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11.5px] text-slate-600">Last request {relativeTime(client.usage.lastRequestAt)}.</p>
    </div>
  );
}

function ClientCard({ client, onChanged, onKey }: { client: GatewayClient; onChanged: () => Promise<void>; onKey: (name: string, key: string) => void }) {
  const [budget, setBudget] = useState(client.key?.budgetUsd ? String(client.key.budgetUsd) : '');
  const [busy, setBusy] = useState<'provision' | 'rotate' | 'revoke' | null>(null);
  const toast = useToast();

  useEffect(() => {
    setBudget(client.key?.budgetUsd ? String(client.key.budgetUsd) : '');
  }, [client.key?.budgetUsd]);

  const provision = async (rotate: boolean) => {
    setBusy(rotate ? 'rotate' : 'provision');
    try {
      const parsed = Number(budget);
      const result = await post<{ key?: string }>(`/api/clients/${client.id}/provision`, {
        budgetUsd: Number.isFinite(parsed) && parsed > 0 ? parsed : 0,
        rotate,
      });
      if (result.key) onKey(client.name, result.key);
      else toast.push(`Budget updated for ${client.name}.`, 'success');
      await onChanged();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not provision a key', 'error');
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    setBusy('revoke');
    try {
      await del(`/api/clients/${client.id}`);
      toast.push(`${client.name} key revoked.`, 'success');
      await onChanged();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not revoke the key', 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className={client.flagship ? 'border-ember-500/25' : undefined}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/70 px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-medium text-white">{client.name}</h3>
            {client.flagship ? (
              <Badge tone="accent">
                <Star className="h-3 w-3" />
                flagship
              </Badge>
            ) : null}
            <StatusBadge status={client.status} />
          </div>
          <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-slate-500">{client.summary}</p>
        </div>
        {client.key ? (
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-[#080a0f] px-2 py-1 font-mono text-[11px] text-slate-400">
            <KeyRound className="h-3 w-3 text-slate-600" />
            {client.key.prefix}…
          </span>
        ) : null}
      </div>

      <div className="space-y-4 px-5 py-4">
        {client.connect ? (
          <div className="text-[12px] leading-relaxed text-slate-500">
            <span className="text-slate-400">Connects by:</span> {client.connect}
          </div>
        ) : null}

        {client.key ? (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="text-[12px] text-slate-500">
              Budget{' '}
              <span className="font-mono text-slate-300">{client.key.budgetUsd > 0 ? `${formatUsd(client.key.budgetUsd)} est.` : 'none'}</span>
              {' · '}spent <span className="font-mono text-slate-300">{formatUsd(client.key.spendUsd)}</span>
              {' · '}
              <span className="font-mono text-slate-300">{formatNumber(client.key.requestCount)}</span> requests
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="h-8 w-28 text-[12.5px]"
                inputMode="decimal"
                placeholder="Budget USD"
                value={budget}
                onChange={(event) => setBudget(event.target.value)}
              />
              <Button size="sm" variant="secondary" onClick={() => void provision(false)} loading={busy === 'provision'}>
                Save budget
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void provision(true)} loading={busy === 'rotate'}>
                <RefreshCw className="h-3.5 w-3.5" />
                Rotate key
              </Button>
              <Button size="sm" variant="danger" onClick={() => void revoke()} loading={busy === 'revoke'}>
                <Trash2 className="h-3.5 w-3.5" />
                Revoke
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="max-w-md text-[12px] leading-relaxed text-slate-500">
              Provision a key to connect this client. The key belongs to the client, so its traffic and budget are attributed to it
              automatically.
            </p>
            <div className="flex items-center gap-2">
              <Input
                className="h-8 w-28 text-[12.5px]"
                inputMode="decimal"
                placeholder="Budget USD"
                value={budget}
                onChange={(event) => setBudget(event.target.value)}
              />
              <Button size="sm" variant="primary" onClick={() => void provision(false)} loading={busy === 'provision'}>
                <KeyRound className="h-3.5 w-3.5" />
                Provision key
              </Button>
            </div>
          </div>
        )}

        {client.key ? <UsageRow client={client} /> : null}

        {client.body ? (
          <div className="overflow-hidden rounded-xl border border-line">
            <div className="flex items-center justify-between border-b border-line/70 bg-[#080a0f] px-3 py-2">
              <span className="font-mono text-[11px] text-slate-500">{client.filename}</span>
              <CopyButton value={client.body} />
            </div>
            <pre className="overflow-x-auto px-4 py-3 font-mono text-[12px] leading-relaxed text-slate-300">
              <code>{client.body}</code>
            </pre>
          </div>
        ) : null}

        {client.notes ? (
          <div className="flex items-start gap-2 border-t border-line/70 pt-3 text-[11.5px] leading-relaxed text-slate-500">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/70" />
            <span>{client.notes}</span>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

export default function Clients() {
  const [clients, setClients] = useState<GatewayClient[]>([]);
  const [baseUrl, setBaseUrl] = useState('');
  const [draftBaseUrl, setDraftBaseUrl] = useState('');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]['id']>('coding-agent');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revealed, setRevealed] = useState<{ name: string; key: string } | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const data = await get<{ baseUrl: string; clients: GatewayClient[] }>('/api/clients');
      setClients(data.clients);
      setBaseUrl(data.baseUrl);
      setDraftBaseUrl(data.baseUrl);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not load clients', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveBaseUrl = async () => {
    setSaving(true);
    try {
      const result = await patch<{ baseUrl: string }>('/api/system/settings', { baseUrl: draftBaseUrl });
      setBaseUrl(result.baseUrl);
      toast.push('Base URL updated. Configurations now use it.', 'success');
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not update base URL', 'error');
    } finally {
      setSaving(false);
    }
  };

  const flagship = useMemo(() => clients.filter((client) => client.flagship), [clients]);
  // Flagship clients are shown in their own section, so they are not repeated in the category list.
  const visible = clients.filter((client) => client.category === category && !client.flagship);

  return (
    <>
      <PageHeader
        eyebrow="Integrations"
        title="Clients"
        description="Every client reaches the gateway the same way: a base URL and a gateway key. A client can also own its key, so its traffic, budget and spend are attributed to it instead of guessed from a user agent."
        actions={
          <Button size="sm" variant="secondary" onClick={() => void load()} loading={loading}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        }
      />

      <Card className="mb-5 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label className="mb-1.5 block text-[12.5px] font-medium text-slate-300">Gateway base URL</label>
            <Input value={draftBaseUrl} onChange={(event) => setDraftBaseUrl(event.target.value)} placeholder="http://localhost:8787" />
            <p className="mt-1.5 text-[11.5px] text-slate-500">
              The address clients use to reach this gateway. Use a hostname other machines can resolve if you are not running everything locally.
            </p>
          </div>
          <Button variant="secondary" onClick={() => void saveBaseUrl()} loading={saving} disabled={draftBaseUrl === baseUrl}>
            Save
          </Button>
        </div>
      </Card>

      {loading && clients.length === 0 ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : (
        <>
          {flagship.length ? (
            <section className="mb-6">
              <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-ember-500/80">Flagship</h2>
              <div className="space-y-3">
                {flagship.map((client) => (
                  <ClientCard
                    key={client.id}
                    client={client}
                    onChanged={load}
                    onKey={(name, key) => setRevealed({ name, key })}
                  />
                ))}
              </div>
            </section>
          ) : null}

          <div className="mb-3 flex items-center justify-between">
            <Tabs tabs={CATEGORIES.map((item) => ({ id: item.id, label: item.label }))} value={category} onChange={setCategory} />
            <span className="hidden text-[11.5px] text-slate-600 sm:block">
              Replace <code className="font-mono text-slate-500">ndg_your_gateway_key</code> with a provisioned key
            </span>
          </div>

          <div className="space-y-3">
            {visible.length === 0 ? (
              <Card>
                <EmptyState title="No clients in this group yet" description="Nothing is listed here until a configuration has been verified." />
              </Card>
            ) : (
              visible.map((client) => (
                <ClientCard key={client.id} client={client} onChanged={load} onKey={(name, key) => setRevealed({ name, key })} />
              ))
            )}
          </div>
        </>
      )}

      <Card className="mt-5 px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-panel-2 text-slate-500">
            <Info className="h-3.5 w-3.5" />
          </div>
          <div className="text-[12px] leading-relaxed text-slate-500">
            <strong className="font-medium text-slate-300">Status means what it says.</strong> <em>Tested</em> is exercised by this
            repository's automated tests. <em>Documented</em> is configuration taken from the client's own documentation and has not
            been run here. <em>Not yet verified</em> means no configuration is claimed at all. Any client holding a key can read what
            this gateway supports from <code className="font-mono text-slate-400">GET /v1/gateway/capabilities</code>.
          </div>
        </div>
      </Card>

      <Modal
        open={revealed !== null}
        onClose={() => setRevealed(null)}
        title={`Key for ${revealed?.name ?? ''}`}
        description="Copy it now. Only a hash is stored, so this value cannot be shown again — rotate the key if you lose it."
      >
        <div className="flex items-center gap-2 rounded-xl border border-line bg-[#080a0f] px-3 py-2.5">
          <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-slate-200">{revealed?.key}</code>
          <CopyButton value={revealed?.key ?? ''} />
        </div>
      </Modal>
    </>
  );
}
