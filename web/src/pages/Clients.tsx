import { requestCount } from '../i18n/index.ts';
import { t } from '../i18n/index.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BadgeCheck, FileQuestion, Info, KeyRound, Plus, RefreshCw, ShieldAlert, Trash2, TriangleAlert } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import { Badge, Button, Card, CopyButton, EmptyState, Field, Input, Modal, Select, Spinner, Tabs, useToast } from '../components/ui.tsx';
import { del, get, patch, post } from '../lib/api.ts';
import { formatNumber, formatUsd, relativeTime } from '../lib/format.ts';
import type { ClientStatus, GatewayClient } from '../lib/types.ts';

const CATEGORIES = [
  { id: 'coding-agent', label: 'Coding agents' },
  { id: 'sdk', label: 'SDKs & HTTP' },
  { id: 'editor', label: 'Editors' },
] as const;

/** The first entry of the registration picker: anything the presets do not name. */
const CUSTOM_OPTION = '__custom__';

const STATUS_TONE: Record<ClientStatus, 'success' | 'neutral' | 'warning'> = {
  tested: 'success',
  documented: 'neutral',
  unverified: 'warning',
  contract: 'neutral',
};

const STATUS_LABEL: Record<ClientStatus, string> = {
  tested: 'tested end to end',
  documented: 'documented configuration',
  unverified: 'not yet verified',
  contract: 'gateway contract',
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
    { label: t('Requests'), value: formatNumber(client.usage.requests) },
    { label: 'Errors', value: formatNumber(client.usage.errors) },
    { label: t('Tokens'), value: client.usage.missingUsage ? '—' : formatNumber(client.usage.promptTokens + client.usage.completionTokens) },
    { label: 'Estimated spend', value: client.usage.missingUsage || client.usage.missingPrice ? '—' : `${formatUsd(client.usage.costUsd)} est.` },
  ];
  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-lg border border-line bg-sunken px-3 py-2">
            <div className="text-[10.5px] uppercase tracking-[0.14em] text-slate-600">{stat.label}</div>
            <div className="mt-0.5 font-mono text-[13px] text-slate-200">{stat.value}</div>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11.5px] text-slate-600">
        {client.usage.missingUsage > 0 && <>Usage unavailable for {requestCount(client.usage.missingUsage)}. </>}
        {client.usage.missingPrice > 0 && <>Price unavailable for {requestCount(client.usage.missingPrice)}. </>}
        {client.usage.lastSuccessAt && <>Last recorded success for this registration {relativeTime(client.usage.lastSuccessAt)}. </>}
        Last request {relativeTime(client.usage.lastRequestAt)}.{' '}
        <Link to={`/requests?client=${encodeURIComponent(client.id)}`} className="text-slate-400 underline decoration-line hover:text-ember-400">
          View this client's requests
        </Link>
      </p>
    </div>
  );
}

const codexSession = [
  '& {',
  '$secret = $null',
  '$prior = $env:NEVERDARK_API_KEY',
  'try {',
  '  $secret = Read-Host "Neverdark client key" -AsSecureString',
  '  if (!$secret.Length) { throw "A client key is required" }',
  '  $env:NEVERDARK_API_KEY = [System.Net.NetworkCredential]::new("", $secret).Password',
  '  codex --profile neverdark',
  '} finally {',
  '  $env:NEVERDARK_API_KEY = $prior',
  '  if ($secret) { $secret.Dispose() }',
  '}',
  '}',
].join('\n');

function ClientCard({ client, onChanged, onKey }: { client: GatewayClient; onChanged: () => Promise<void>; onKey: (name: string, key: string) => void }) {
  const [selectedModel, setSelectedModel] = useState('');
  const models = client.responseModels ?? [];
  const selected = models.includes(selectedModel) ? selectedModel : '';
  const configuration = client.id === 'codex-cli' && !selected ? null : client.id === 'codex-cli' && selected
    ? client.body?.replace(/^model = .*$/m, () => 'model = '+JSON.stringify(selected)) : client.body;
  const [budget, setBudget] = useState(client.key?.budgetUsd !== undefined ? String(client.key.budgetUsd) : '');
  const [busy, setBusy] = useState<'provision' | 'rotate' | 'revoke' | 'remove' | null>(null);
  const toast = useToast();
  const isCustom = client.category === 'custom';

  useEffect(() => {
    setBudget(client.key?.budgetUsd !== undefined ? String(client.key.budgetUsd) : '');
  }, [client.key?.budgetUsd]);

  const provision = async (rotate: boolean) => {
    setBusy(rotate ? 'rotate' : 'provision');
    try {
      const parsed = (budget.trim() === 'unlimited' ? 'unlimited' : Number(budget));
      if (parsed !== 'unlimited' && (!Number.isFinite(parsed) || parsed < 0)) throw new Error('Enter a non-negative budget in USD.');
      const result = await post<{ key?: string }>(`/api/clients/${encodeURIComponent(client.id)}/provision`, {
        budgetUsd: budget.trim() ? parsed : undefined,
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
    if (!window.confirm(`Revoke the key held by ${client.name}? Requests with it are rejected immediately.`)) return;
    setBusy('revoke');
    try {
      await del(`/api/clients/${encodeURIComponent(client.id)}`);
      toast.push(`${client.name} key revoked.`, 'success');
      await onChanged();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not revoke the key', 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Remove ${client.name}? Its key is revoked and the registration is deleted. Its recorded requests are kept.`)) return;
    setBusy('remove');
    try {
      await del(`/api/clients/${encodeURIComponent(client.id)}/registration`);
      toast.push(`${client.name} removed.`, 'success');
      await onChanged();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not remove the client', 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/70 px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-medium text-ink">{client.name}</h3>
            <StatusBadge status={client.status} />
            {client.detected != null && <Badge tone="neutral">{client.detected ? 'Launcher detected on gateway host' : 'Launcher not detected'}</Badge>}
            {client.key && <Badge tone="neutral">{client.key.enabled ? 'Key configured' : 'Key disabled'}</Badge>}
          </div>
          <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-slate-500">{client.summary}</p>
        </div>
        {client.key ? (
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-sunken px-2 py-1 font-mono text-[11px] text-slate-400">
            <KeyRound className="h-3 w-3 text-slate-600" />
            {client.key.prefix}…
          </span>
        ) : (
          <Badge tone="neutral">no key</Badge>
        )}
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
              <span className="font-mono text-slate-300">{client.key.budgetUsd !== 'unlimited' ? `${formatUsd(client.key.budgetUsd)} est.` : 'unlimited'}</span>
              {' · '}spent <span className="font-mono text-slate-300">{formatUsd(client.key.spendUsd)}</span>
              {' · '}
              <span className="font-mono text-slate-300">{requestCount(client.key.requestCount)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="h-8 w-28 text-[12.5px]"
                inputMode="decimal"
                placeholder="USD or unlimited"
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
              Issue a key to connect this client. The key belongs to the client, so its traffic and budget are attributed to it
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
                Issue key
              </Button>
            </div>
          </div>
        )}

        {client.usage && client.usage.requests > 0 ? <UsageRow client={client} /> : null}

        {client.detected != null && (
          <p className="text-xs text-slate-400">
            {client.key ? 'Registered with a dedicated key.' : 'Preset only. Issue a dedicated key to register.'}
            {' '}Agent settings and identity have not been verified.
            {client.id === 'codex-cli' && client.key && client.key.budgetUsd !== 'unlimited' &&
              ' This budget blocks native Responses. No configuration change has been made.'}
            {!client.detected && ' Check the launcher path and access permissions on the gateway host.'}
          </p>
        )}
        {client.id === 'cursor' && (
          <p className="text-xs text-slate-400">
            For a private terminal workflow, select Codex CLI under Coding agents and use its separate profile
            in Cursor’s integrated terminal. This does not connect Cursor Chat or share a key with Cursor’s backend.
          </p>
        )}
        {models.length > 0 && client.body && (
          <label className="block text-sm">{t('Model')}
            <select className="block max-w-full bg-panel" value={selected} onChange={e=>setSelectedModel(e.target.value)}>
              <option value="">—</option>
              {models.map(name=><option key={name} value={name}>{name}</option>)}
            </select>
          </label>
        )}
        {client.id === 'codex-cli' && configuration && client.key?.enabled && client.key.budgetUsd === 'unlimited' && (
          <details className="text-xs text-slate-400">
            <summary>Start a private Windows terminal session</summary>
            <p>Save the profile first. Check its URL and model. In a trusted PowerShell terminal run these commands.
              The key prompt is masked. Sending a prompt may incur charges.</p>
            <pre dir="ltr" className="overflow-auto p-2"><code>{codexSession}</code></pre>
            <CopyButton value={codexSession} />
          </details>
        )}
        {configuration ? (
          <div className="overflow-hidden rounded-xl border border-line">
            <div className="flex items-center justify-between border-b border-line/70 bg-sunken px-3 py-2">
              <span className="font-mono text-[11px] text-slate-500">{client.filename}</span>
              {client.id === 'codex-cli' && (
                <a className="text-xs text-ember-400" download="neverdark.config.toml"
                   href={'data:application/toml;charset=utf-8,' + encodeURIComponent(configuration)}>
                  Download profile without key
                </a>
              )}
              <CopyButton value={configuration} />
            </div>
            <pre className="overflow-x-auto px-4 py-3 font-mono text-[12px] leading-relaxed text-slate-300">
              <code>{configuration}</code>
            </pre>
          </div>
        ) : null}

        {client.notes ? (
          <div className="flex items-start gap-2 border-t border-line/70 pt-3 text-[11.5px] leading-relaxed text-slate-500">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/70" />
            <span>{client.notes}</span>
          </div>
        ) : null}

        {isCustom ? (
          <div className="flex items-center justify-between gap-3 border-t border-line/70 pt-3">
            <span className="text-[11.5px] text-slate-600">
              Removing a registration revokes its key and keeps the requests it already recorded.
            </span>
            <Button size="sm" variant="ghost" className="text-slate-500 hover:text-rose-400" onClick={() => void remove()} loading={busy === 'remove'}>
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </Button>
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
  const [error, setError] = useState<string | null>(null);
  const draftDirty = useRef(false);
  const [saving, setSaving] = useState(false);
  const [revealed, setRevealed] = useState<{ name: string; key: string } | null>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [pick, setPick] = useState(CUSTOM_OPTION);
  const [name, setName] = useState('');
  const [budget, setBudget] = useState('');
  const [registering, setRegistering] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await get<{ baseUrl: string; clients: GatewayClient[] }>('/api/clients');
      setClients(data.clients);
      setBaseUrl(data.baseUrl);
      // A base URL the operator is halfway through typing is not overwritten by
      // a refresh triggered from a card action.
      if (!draftDirty.current) setDraftBaseUrl(data.baseUrl);
      setError(null);
    } catch (loadError) {
      // A failed request must not look like a gateway with no clients.
      setError(loadError instanceof Error ? loadError.message : 'Could not load clients');
      toast.push(loadError instanceof Error ? loadError.message : 'Could not load clients', 'error');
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
      // The settings endpoint answers with the whole stored settings object, not
      // the field that was sent, so read the base URL back from it.
      const result = await patch<{ settings: { baseUrl: string } }>('/api/system/settings', { baseUrl: draftBaseUrl });
      setBaseUrl(result.settings.baseUrl);
      draftDirty.current = false;
      toast.push('Base URL updated. Configurations now use it.', 'success');
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not update base URL', 'error');
    } finally {
      setSaving(false);
    }
  };

  const closeRegister = () => {
    setRegisterOpen(false);
    setPick(CUSTOM_OPTION);
    setName('');
    setBudget('');
  };

  /**
   * Register whatever the operator is connecting and issue its key in one go.
   * A custom name creates a registration; a preset is provisioned directly.
   */
  const register = async () => {
    setRegistering(true);
    try {
      const parsed = (budget.trim() === 'unlimited' ? 'unlimited' : Number(budget));
      if (parsed !== 'unlimited' && (!Number.isFinite(parsed) || parsed < 0)) throw new Error('Enter a non-negative budget in USD.');
      const budgetUsd = budget.trim() ? parsed : undefined;

      if (pick === CUSTOM_OPTION) {
        // One request: the registration and its first key are written together,
        // so a failed key cannot leave a registered client nobody can use.
        const created = await post<{ client: { id: string; name: string }; key?: string }>('/api/clients', {
          name,
          budgetUsd,
          provision: true,
        });
        if (created.key) setRevealed({ name: created.client.name, key: created.key });
        closeRegister();
        await load();
        return;
      }

      const clientName = clients.find((client) => client.id === pick)?.name ?? pick;
      const issued = await post<{ key?: string }>(`/api/clients/${encodeURIComponent(pick)}/provision`, { budgetUsd });
      if (issued.key) {
        setRevealed({ name: clientName, key: issued.key });
        closeRegister();
      } else {
        toast.push(`${clientName} already holds a key. Rotate it from its card if you need a new one.`, 'info');
        closeRegister();
      }
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not register the client', 'error');
    } finally {
      setRegistering(false);
    }
  };

  const custom = useMemo(() => clients.filter((client) => client.category === 'custom'), [clients]);
  // Custom clients have their own section, so they are not repeated in the category list.
  const visible = clients.filter((client) => client.category === category);

  return (
    <>
      <PageHeader
        eyebrow="Integrations"
        title={t('Clients')}
        description="Any application, agent, script or SDK that can send an authenticated request is a client. The presets below are optional templates; register your own and it is managed the same way."
        actions={
          <>
            <Button size="sm" variant="primary" onClick={() => setRegisterOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Register client
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void load()} loading={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t('Refresh')}
            </Button>
          </>
        }
      />

      <Card className="mb-5 p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label className="mb-1.5 block text-[12.5px] font-medium text-slate-300">Gateway base URL</label>
            <Input
              value={draftBaseUrl}
              onChange={(event) => {
                draftDirty.current = event.target.value !== baseUrl;
                setDraftBaseUrl(event.target.value);
              }}
              placeholder="http://localhost:8787"
            />
            <p className="mt-1.5 text-[11.5px] text-slate-500">
              The address clients use to reach this gateway. Use a hostname other machines can resolve if you are not running everything locally.
            </p>
          </div>
          <Button variant="secondary" onClick={() => void saveBaseUrl()} loading={saving} disabled={draftBaseUrl === baseUrl}>
            {t('Save')}
          </Button>
        </div>
      </Card>

      {loading && clients.length === 0 ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : error && clients.length === 0 ? (
        <Card>
          <EmptyState
            icon={<TriangleAlert className="h-5 w-5" />}
            title="Clients unavailable"
            description={`The client list did not load, so this is not a gateway with no clients: ${error}`}
            action={
              <Button variant="secondary" onClick={() => void load()}>
                <RefreshCw className="h-3.5 w-3.5" />
                {t('Retry')}
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          {custom.length ? (
            <section className="mb-6">
              <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-ember-400">Custom apps</h2>
              <div className="space-y-3">
                {custom.map((client) => (
                  <ClientCard key={client.id} client={client} onChanged={load} onKey={(clientName, key) => setRevealed({ name: clientName, key })} />
                ))}
              </div>
            </section>
          ) : null}

          <div className="mb-3 flex items-center justify-between">
            <Tabs tabs={CATEGORIES.map((item) => ({ id: item.id, label: item.label }))} value={category} onChange={setCategory} />
            <span className="hidden text-[11.5px] text-slate-600 sm:block">
              Every example reads the key from <code className="font-mono text-slate-500">NEVERDARK_API_KEY</code>
            </span>
          </div>

          <div className="space-y-3">
            {visible.length === 0 ? (
              <Card>
                <EmptyState title="No clients in this group yet" description="Nothing is listed here until a configuration has been verified." />
              </Card>
            ) : (
              visible.map((client) => (
                <ClientCard key={client.id} client={client} onChanged={load} onKey={(clientName, key) => setRevealed({ name: clientName, key })} />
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
            been run here. <em>Not yet verified</em> means no configuration is claimed at all. A client you registered is shown as a{' '}
            <em>gateway contract</em>: the endpoints and example are this gateway's own, tested by its own suite, and nothing is claimed
            about that application. Any client holding a key can read what this gateway supports from{' '}
            <code className="font-mono text-slate-400">GET /v1/gateway/capabilities</code>.
          </div>
        </div>
      </Card>

      <Modal
        open={registerOpen}
        onClose={closeRegister}
        title="Register a client"
        description="Any application that can send an authenticated request can connect. Registering it gives it its own key, budget and usage."
        footer={
          <>
            <Button variant="ghost" onClick={closeRegister}>
              {t('Cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => void register()}
              loading={registering}
              disabled={pick === CUSTOM_OPTION && name.trim().length < 2}
            >
              <KeyRound className="h-3.5 w-3.5" />
              Register and issue key
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label={t('Client')} hint="Custom app / Other is for anything the presets do not name.">
            <Select value={pick} onChange={(event) => setPick(event.target.value)} autoFocus>
              <option value={CUSTOM_OPTION}>Custom app / Other</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                  {client.key ? ' — has a key' : ''}
                </option>
              ))}
            </Select>
          </Field>

          {pick === CUSTOM_OPTION ? (
            <Field label={t('Name')} hint="Letters, digits, spaces and . _ & + ( ) ' - — for example: My Website.">
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="My Website" autoComplete="off" />
            </Field>
          ) : null}

          <Field label="Spend budget (USD)" hint="Leave empty for the configured default or enter unlimited for no limit (0 blocks requests). Limited keys reserve the full model context across fallback targets.">
            <Input type="text" value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="25" />
          </Field>

          <div className="rounded-lg border border-line bg-panel-2/60 px-3 py-2.5 text-[11.5px] leading-relaxed text-slate-500">
            The key is generated with 24 random bytes and stored only as a hash. Traffic made with it is attributed to this client
            because the key is bound to it — never because a request says so.
          </div>
        </div>
      </Modal>

      <Modal
        open={revealed !== null}
        onClose={() => setRevealed(null)}
        title={`Key for ${revealed?.name ?? ''}`}
        description="Copy it now. Only a hash is stored, so this value cannot be shown again — rotate the key if you lose it."
      >
        <div className="flex items-center gap-2 rounded-xl border border-line bg-sunken px-3 py-2.5">
          <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-slate-200">{revealed?.key}</code>
          <CopyButton value={revealed?.key ?? ''} />
        </div>
      </Modal>
    </>
  );
}
