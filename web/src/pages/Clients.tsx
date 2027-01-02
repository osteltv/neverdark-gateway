import { AgentSetup } from './AgentSetup.tsx';
import { clientStatus } from '../i18n/client-status.ts';
import { budgetHelp, MessageError } from '../i18n/messages.ts';
import { terminalSession } from '../lib/terminalSession.ts';
import { requestCount } from '../i18n/index.ts';
import { t, locale, dialogText } from '../i18n/index.ts';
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
  { id: 'sdk', label: 'SDK · HTTP' },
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



function StatusBadge({ status }: { status: ClientStatus }) {
  const Icon = status === 'tested' ? BadgeCheck : status === 'unverified' ? FileQuestion : Info;
  return (
    <Badge tone={STATUS_TONE[status]}>
      <Icon className="h-3 w-3" />
      {clientStatus(status)}
    </Badge>
  );
}

function UsageRow({ client }: { client: GatewayClient }) {
  if (!client.usage || client.usage.requests === 0) {
    return (
      <p className="text-[12px] leading-relaxed text-slate-500">
        {t('No requests yet')} · {t('Client')}
      </p>
    );
  }
  const stats = [
    { label: t('Requests'), value: formatNumber(client.usage.requests) },
    { label: t('Errors'), value: formatNumber(client.usage.errors) },
    { label: t('Tokens'), value: client.usage.missingUsage ? '—' : formatNumber(client.usage.promptTokens + client.usage.completionTokens) },
    { label: t('Estimated spend'), value: client.usage.missingUsage || client.usage.missingPrice ? '—' : formatUsd(client.usage.costUsd) },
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
        {client.usage.missingUsage > 0 && <>{t('Tokens')} · {t('Unavailable')} · {requestCount(client.usage.missingUsage)}. </>}
        {client.usage.missingPrice > 0 && <>{t('Price unknown')} · {requestCount(client.usage.missingPrice)}. </>}
        {client.usage.lastSuccessAt && <>{t('Succeeded')} · {relativeTime(client.usage.lastSuccessAt)}. </>}
        {t('Last request')} · {relativeTime(client.usage.lastRequestAt)}.{' '}
        <Link to={`/requests?client=${encodeURIComponent(client.id)}`} className="text-slate-400 underline decoration-line hover:text-ember-400">
          {t('Client')} → {t('Requests')}
        </Link>
      </p>
    </div>
  );
}

function ClientCard({ client, onChanged, onKey }: { client: GatewayClient; onChanged: () => Promise<void>; onKey: (name: string, key: string) => void }) {
  const [selectedModel, setSelectedModel] = useState('');
  const models = client.responseModels ?? [];
  const selected = models.includes(selectedModel) ? selectedModel : '';
  const configuration = client.id === 'codex-cli' && !selected ? null : client.id === 'codex-cli' && selected
    ? client.body?.replace(/^model = .*$/m, () => 'model = '+JSON.stringify(selected)) : client.body;
  const codexSession = client.id === 'codex-cli' && configuration ? terminalSession(configuration) : '';
  const [budget, setBudget] = useState(client.key?.budgetUsd !== undefined ? String(client.key.budgetUsd) : client.id==='jael' ? '0' : '');
  const [busy, setBusy] = useState<'provision' | 'rotate' | 'revoke' | 'remove' | null>(null);
  const toast = useToast();
  const isCustom = client.category === 'custom';

  useEffect(() => {
    setBudget(client.key?.budgetUsd !== undefined ? String(client.key.budgetUsd) : client.id==='jael' ? '0' : '');
  }, [client.id,client.key?.budgetUsd]);

  const provision = async (rotate: boolean) => {
    setBusy(rotate ? 'rotate' : 'provision');
    try {
      const parsed = (budget.trim() === 'unlimited' ? 'unlimited' : Number(budget));
      if (parsed !== 'unlimited' && (!Number.isFinite(parsed) || parsed < 0)) throw new MessageError('Enter a non-negative budget in USD.');
      const result = await post<{ key?: string }>(`/api/clients/${encodeURIComponent(client.id)}/provision`, {
        budgetUsd: budget.trim() ? parsed : undefined,
        rotate,
      });
      if (result.key) onKey(client.name, result.key);
      else toast.push({name:client.name,subject:'Budget',message:'Saved'}, 'success');
      await onChanged();
    } catch (error) {
      toast.push({subject:'API key', message:'Creation failed', cause:error}, 'error');
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    if (!window.confirm(dialogText('Revoke key',client.name,'The current key will stop working immediately.'))) return;
    setBusy('revoke');
    try {
      await del(`/api/clients/${encodeURIComponent(client.id)}`);
      toast.push({name:client.name,message:'Key revoked'}, 'success');
      await onChanged();
    } catch (error) {
      toast.push({subject:'Revoke key', message:'Error', cause:error}, 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!window.confirm(dialogText('Delete',client.name,'The key will be revoked and the registration deleted. Request history will be kept.','Client'))) return;
    setBusy('remove');
    try {
      await del(`/api/clients/${encodeURIComponent(client.id)}/registration`);
      toast.push({name:client.name,subject:'Client',message:'Deleted'}, 'success');
      await onChanged();
    } catch (error) {
      toast.push({subject:'Clients', message:'Deletion failed', cause:error}, 'error');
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
            {client.detected != null && <Badge tone="neutral">{client.detected ? t('Launcher detected') : t('Launcher not detected')}</Badge>}
            {client.key && <Badge tone="neutral">{client.key.enabled ? t('API key') + ' · ' + t('Enabled') : t('API key') + ' · ' + t('Disabled')}</Badge>}
          </div>
          <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-slate-500">{client.summary}</p>
        </div>
        {client.key ? (
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-sunken px-2 py-1 font-mono text-[11px] text-slate-400">
            <KeyRound className="h-3 w-3 text-slate-600" />
            {client.key.prefix}…
          </span>
        ) : (
          <Badge tone="neutral">{t('API key')} · {t('Unavailable')}</Badge>
        )}
      </div>

      <div className="space-y-4 px-5 py-4">
        {client.connect ? (
          <div className="text-[12px] leading-relaxed text-slate-500">
            <span className="text-slate-400">{t('Settings')} ·</span> {client.connect}
          </div>
        ) : null}

        {client.key ? (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="text-[12px] text-slate-500">
              {t('Budget')}{' '}
              <span className="font-mono text-slate-300">{client.key.budgetUsd !== 'unlimited' ? formatUsd(client.key.budgetUsd) : t('Unlimited')}</span>
              {' · '}{t('Estimated spend')} <span className="font-mono text-slate-300">{formatUsd(client.key.spendUsd)}</span>
              {' · '}
              <span className="font-mono text-slate-300">{requestCount(client.key.requestCount)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="h-8 w-28 text-[12.5px]"
                inputMode="decimal"
                placeholder={'USD / ' + '\u2066unlimited\u2069'}
                value={budget}
                onChange={(event) => setBudget(event.target.value)}
              />
              <Button size="sm" variant="secondary" onClick={() => void provision(false)} loading={busy === 'provision'}>
                {t('Save')} · {t('Budget')}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void provision(true)} loading={busy === 'rotate'}>
                <RefreshCw className="h-3.5 w-3.5" />
                {t('Rotate key')}
              </Button>
              <Button size="sm" variant="danger" onClick={() => void revoke()} loading={busy === 'revoke'}>
                <Trash2 className="h-3.5 w-3.5" />
                {t('Revoke key')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="max-w-md text-[12px] leading-relaxed text-slate-500">
              {t("Issue a separate key to track each client's usage.")}
            </p>
            <div className="flex items-center gap-2">
              <Input
                className="h-8 w-28 text-[12.5px]"
                inputMode="decimal"
                placeholder={t('Budget')+' (USD)'}
                value={budget}
                onChange={(event) => setBudget(event.target.value)}
              />
              <Button size="sm" variant="primary" onClick={() => void provision(false)} loading={busy === 'provision'}>
                <KeyRound className="h-3.5 w-3.5" />
                {t('Issue key')}
              </Button>
            </div>
          </div>
        )}

        {client.category==='custom' && client.key?.enabled &&
          <AgentSetup key={[client.key.id,client.key.prefix,client.key.budgetUsd,client.key.spendUsd].join(':')} client={client} onChanged={onChanged} />}
        {client.usage && client.usage.requests > 0 ? <UsageRow client={client} /> : null}

        {client.detected != null && (
          <p className="text-xs text-slate-400">
            {client.key ? t('Key already issued') : t('Register client') + ' → ' + t('Issue key')}
            {' '}{t('AI client')} · {t('Settings')} · {t('Not verified')}
            {client.id === 'codex-cli' && client.key && client.key.budgetUsd !== 'unlimited' &&
              ' ' + t('This budget blocks native Responses. Configuration unchanged.')}
            {!client.detected && ' · ' + t('Launcher not detected') + ' · ' + t('Security and access')}
          </p>
        )}
        {client.id === 'cursor' && (
          <p className="text-xs text-slate-400">
            {t('Use a separate Codex CLI profile in the Cursor terminal. This does not connect Cursor Chat or share a key with Cursor.')}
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
            <summary>{t('Start')} · Windows PowerShell · Codex CLI</summary>
            <p>{t('Check the URL and model. Never overwrite existing settings. Use trusted PowerShell only. Requests may cost money.')} · <bdi>CODEX_HOME/neverdark.config.toml</bdi></p>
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
                  {t('Download')} · neverdark.config.toml · {t('API key')} ✕
                </a>
              )}
              <CopyButton value={configuration} />
            </div>
            <pre dir="ltr" className="overflow-x-auto px-4 py-3 font-mono text-[12px] leading-relaxed text-slate-300">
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
              {t('The key will be revoked and the registration deleted. Request history will be kept.')}
            </span>
            <Button size="sm" variant="ghost" className="text-slate-500 hover:text-rose-400" onClick={() => void remove()} loading={busy === 'remove'}>
              <Trash2 className="h-3.5 w-3.5" />
              {t('Delete')}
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
  const [budget, setBudget] = useState('0');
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
      setError('failed');
      toast.push({subject:'Clients', message:'Loading failed', cause:loadError}, 'error');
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
      toast.push({subject:'Base URL',message:'Saved'}, 'success');
      await load();
    } catch (error) {
      toast.push({subject:'Base URL', message:'Save failed', cause:error}, 'error');
    } finally {
      setSaving(false);
    }
  };

  const closeRegister = () => {
    setRegisterOpen(false);
    setPick(CUSTOM_OPTION);
    setName('');
    setBudget('0');
  };

  /**
   * Register whatever the operator is connecting and issue its key in one go.
   * A custom name creates a registration; a preset is provisioned directly.
   */
  const register = async () => {
    setRegistering(true);
    try {
      const parsed = (budget.trim() === 'unlimited' ? 'unlimited' : Number(budget));
      if (parsed !== 'unlimited' && (!Number.isFinite(parsed) || parsed < 0)) throw new MessageError('Enter a non-negative budget in USD.');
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

      const picked=clients.find(client=>client.id===pick);
      if (picked?.key) throw new MessageError('Key already issued');
      const clientName = picked?.name ?? pick;
      const issued = await post<{ key?: string }>(`/api/clients/${encodeURIComponent(pick)}/provision`, { budgetUsd });
      if (issued.key) {
        setRevealed({ name: clientName, key: issued.key });
        closeRegister();
      } else {
        toast.push({name:clientName,message:'Key already issued',note:'Rotate key'}, 'info');
        closeRegister();
      }
      await load();
    } catch (error) {
      toast.push({subject:'Clients', message:'Creation failed', cause:error}, 'error');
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
        eyebrow={t('Integrations')}
        title={t('Clients')}
        description={t("Issue a separate key to track each client's usage.")}
        actions={
          <>
            <Button size="sm" variant="primary" onClick={() => setRegisterOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              {t('Register client')}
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
            <label className="mb-1.5 block text-[12.5px] font-medium text-slate-300">{t('Base URL')}</label>
            <Input
              value={draftBaseUrl}
              onChange={(event) => {
                draftDirty.current = event.target.value !== baseUrl;
                setDraftBaseUrl(event.target.value);
              }}
              placeholder="http://localhost:8787"
            />
            <p className="mt-1.5 text-[11.5px] text-slate-500">
              {t('For client setup only. Does not change the listening address.')}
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
            title={t('Clients') + ' · ' + t('Unavailable')}
            description={t('Loading failed') + ' · ' + t('Retry')}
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
              <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-ember-400">{t('Custom app')}</h2>
              <div className="space-y-3">
                {custom.map((client) => (
                  <ClientCard key={client.id} client={client} onChanged={load} onKey={(clientName, key) => setRevealed({ name: clientName, key })} />
                ))}
              </div>
            </section>
          ) : null}

          <div className="mb-3 flex items-center justify-between">
            <Tabs tabs={CATEGORIES.map((item) => ({ id: item.id, label: item.label === 'SDK · HTTP' ? item.label : t(item.label) }))} value={category} onChange={setCategory} />
            <span className="hidden text-[11.5px] text-slate-600 sm:block">
              {t('API key')} → <code className="font-mono text-slate-500">NEVERDARK_API_KEY</code>
            </span>
          </div>

          <div className="space-y-3">
            {visible.length === 0 ? (
              <Card>
                <EmptyState title={t('Clients') + ' · 0'} description={t('Register client')} />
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
            <strong className="font-medium text-slate-300">{t('Status')}</strong> · {clientStatus('tested')} · {clientStatus('documented')} · {clientStatus('unverified')}
            <div>{clientStatus('contract')} · {t('Client')} · {t('Not verified')}</div>
                        <code className="font-mono text-slate-400">GET /v1/gateway/capabilities</code>.
          </div>
        </div>
      </Card>

      <Modal
        open={registerOpen}
        onClose={closeRegister}
        title={t('Register client')}
        description={t("Issue a separate key to track each client's usage.")}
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
              {t('Register client')} · {t('Issue key')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label={t('Client')} hint={t('Custom app') + ' · ' + t('optional')}>
            <Select value={pick} onChange={(event) => setPick(event.target.value)} autoFocus>
              <option value={CUSTOM_OPTION}>{t('Custom app')}</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id} disabled={Boolean(client.key)}>
                  {client.name}
                  {client.key ? ' · ' + t('Key already issued') : ''}
                </option>
              ))}
            </Select>
          </Field>

          {pick === CUSTOM_OPTION ? (
            <Field label={t('Name')} hint="A–Z a–z 0–9 . _ &amp; + ( ) ' -">
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="my-app" autoComplete="off" />
            </Field>
          ) : null}

          <Field label={t('Budget')+' (USD)'} hint={budgetHelp(locale,true)}>
            <Input type="text" value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="25" />
          </Field>

          <div className="rounded-lg border border-line bg-panel-2/60 px-3 py-2.5 text-[11.5px] leading-relaxed text-slate-500">
            {t("Issue a separate key to track each client's usage.")} · 24 B → SHA-256
          </div>
        </div>
      </Modal>

      <Modal
        open={revealed !== null}
        onClose={() => setRevealed(null)}
        title={`${t('API key')} · ${revealed?.name ?? ''}`}
        description={t('Copy the key now. Only its hash is stored. If lost, rotate it.')}
      >
        <div className="flex items-center gap-2 rounded-xl border border-line bg-sunken px-3 py-2.5">
          <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-slate-200">{revealed?.key}</code>
          <CopyButton value={revealed?.key ?? ''} />
        </div>
      </Modal>
    </>
  );
}
