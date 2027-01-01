import { requestCount } from '../i18n/index.ts';
import { t } from '../i18n/index.ts';
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, KeyRound, Plus, RefreshCw, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  Field,
  Input,
  Modal,
  ProgressBar,
  Spinner,
  Switch,
  useToast,
} from '../components/ui.tsx';
import { del, get, patch, post } from '../lib/api.ts';
import { formatNumber, formatUsd, relativeTime } from '../lib/format.ts';
import type { ApiKey } from '../lib/types.ts';

export default function Keys() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [budget, setBudget] = useState('');
  const [created, setCreated] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await get<{ keys: ApiKey[] }>('/api/keys');
      setKeys(data.keys);
      setError(null);
    } catch (loadError) {
      // Kept as visible state: "No API keys yet" must never stand in for a
      // request that failed.
      setError(loadError instanceof Error ? loadError.message : 'Could not load keys');
      toast.push({subject:'API keys', message:'Loading failed', cause:loadError}, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setSaving(true);
    try {
      const result = await post<{ key: string }>('/api/keys', { name, budgetUsd: budget.trim() ? (budget.trim() === 'unlimited' ? 'unlimited' : Number(budget)) : undefined });
      setCreated(result.key);
      setName('');
      setBudget('');
      await load();
    } catch (error) {
      toast.push({subject:'API key', message:'Creation failed', cause:error}, 'error');
    } finally {
      setSaving(false);
    }
  };

  const update = async (key: ApiKey, body: { enabled?: boolean; budgetUsd?: number | 'unlimited' }) => {
    setKeys((current) => current.map((item) => (item.id === key.id ? { ...item, ...body } : item)));
    try {
      await patch(`/api/keys/${key.id}`, body);
    } catch (error) {
      toast.push({subject:'API key', message:'Save failed', cause:error}, 'error');
      await load();
    }
  };

  const rotate = async (key: ApiKey) => {
    if (!window.confirm('Replace ' + key.name + '? The previous key will stop working immediately.')) return;
    setSaving(true);
    try {
      const result = await post<{ key: string }>('/api/keys/' + key.id + '/rotate');
      setCreated(result.key);
      setCreateOpen(true);
      await load();
    } catch (error) {
      toast.push({subject:'Rotate key', message:'Error', cause:error}, 'error');
    } finally {
      setSaving(false);
    }
  };

  const resetSpend = async (key: ApiKey) => {
    if (!window.confirm('Reset recorded spend and release any reservation? Confirm that requests have finished and check provider charges first.')) return;
    try {
      await post(`/api/keys/${key.id}/reset-spend`);
      toast.push({name:key.name,subject:'Reset spending',message:'Done'}, 'success');
      await load();
    } catch (error) {
      toast.push({subject:'Reset spending', message:'Error', cause:error}, 'error');
    }
  };

  const remove = async (key: ApiKey) => {
    if (!window.confirm(`Delete the key "${key.name}"? Clients using it will be rejected immediately.`)) return;
    try {
      await del(`/api/keys/${key.id}`);
      toast.push({subject:'API key', message:'Deleted'}, 'success');
      await load();
    } catch (error) {
      toast.push({subject:'API key', message:'Deletion failed', cause:error}, 'error');
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Access control"
        title={t('API keys')}
        description="Keys authenticate clients against the gateway's /v1 endpoints. Each key can carry a spend budget that blocks traffic when reached."
        actions={
          <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Create key
          </Button>
        }
      />

      {loading && keys.length === 0 ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : error && keys.length === 0 ? (
        <Card>
          <EmptyState
            icon={<KeyRound className="h-5 w-5" />}
            title="Keys unavailable"
            description={`The key list did not load, so this is not an empty installation: ${error}`}
            action={
              <Button variant="secondary" onClick={() => void load()}>
                <RefreshCw className="h-3.5 w-3.5" />
                {t('Retry')}
              </Button>
            }
          />
        </Card>
      ) : keys.length === 0 ? (
        <Card>
          <EmptyState
            icon={<KeyRound className="h-5 w-5" />}
            title="No API keys yet"
            description="Create a key for each client, agent or machine that should reach the gateway. Keys are shown once and stored only as a hash."
            action={
              <Button variant="primary" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" />
                Create key
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {keys.map((key) => {
            const usage = key.budgetUsd === 'unlimited' ? 0 : key.budgetUsd === 0 ? 1 : key.spendUsd / key.budgetUsd;
            return (
              <Card key={key.id} className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[14px] font-medium text-ink">{key.name}</h3>
                      <Badge tone={key.enabled ? 'success' : 'neutral'}>{key.enabled ? 'active' : 'disabled'}</Badge>
                      {key.unsettled && <Badge tone="danger">In progress or missing usage. Check charges before resetting.</Badge>}
                      {key.budgetUsd !== 'unlimited' && usage >= 1 ? <Badge tone="danger">budget reached</Badge> : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-slate-500">
                      <span className="font-mono text-slate-400">{key.prefix}…</span>
                      {key.client ? <span>bound to <span className="text-slate-400">{key.client}</span></span> : null}
                      <span>{requestCount(key.requestCount)}</span>
                      <span>last used {relativeTime(key.lastUsedAt)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" disabled={saving} onClick={() => void rotate(key)}>Rotate</Button>
                    <Switch checked={key.enabled} onChange={(value) => void update(key, { enabled: value })} />
                    <Button size="sm" variant="ghost" onClick={() => void resetSpend(key)}>
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset spend
                    </Button>
                    <Button size="sm" variant="ghost" className="text-slate-500 hover:text-rose-400" onClick={() => void remove(key)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="mt-3 grid gap-4 sm:grid-cols-[1fr_220px]">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[11.5px]">
                      <span className="text-slate-500">Spend</span>
                      <span className="font-mono text-slate-400">
                        {formatUsd(key.spendUsd)} {key.budgetUsd !== 'unlimited' ? `/ ${formatUsd(key.budgetUsd)}` : '· unlimited'}
                      </span>
                    </div>
                    <ProgressBar value={key.budgetUsd !== 'unlimited' ? usage : 0} tone={usage >= 1 ? 'danger' : usage > 0.8 ? 'accent' : 'success'} />
                  </div>
                  <label className="flex items-center gap-2 rounded-lg border border-line bg-sunken px-3 py-1.5">
                    <span className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">{t('Budget')} (USD)</span>
                    <input
                      type="text"
                      min="0"
                      step="1"
                      key={key.budgetUsd}
                      defaultValue={key.budgetUsd}
                      onBlur={({ currentTarget }) => {
                        if (currentTarget.value.trim() === 'unlimited') { void update(key, { budgetUsd: 'unlimited' }); return; }
                        const amount = currentTarget.value.trim() ? Number(currentTarget.value) : NaN;
                        if (!Number.isFinite(amount) || amount < 0) currentTarget.value = String(key.budgetUsd);
                        else if (amount !== key.budgetUsd) void update(key, { budgetUsd: amount });
                      }}
                      className="w-full bg-transparent font-mono text-[12px] text-slate-200 outline-none"
                    />
                  </label>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setCreated(null);
        }}
        title={created ? 'Key created' : 'Create an API key'}
        description={
          created
            ? 'Copy this key now. It is stored only as a SHA-256 hash and cannot be shown again.'
            : 'Give the key a recognisable name so you can revoke it later without guessing.'
        }
        footer={
          created ? (
            <Button variant="primary" onClick={() => { setCreated(null); setCreateOpen(false); }}>
              {t('Done')}
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setCreateOpen(false)}>
                {t('Cancel')}
              </Button>
              <Button variant="primary" onClick={() => void create()} loading={saving} disabled={name.trim().length < 2}>
                Create key
              </Button>
            </>
          )
        }
      >
        {created ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-xl border border-ember-500/30 bg-ember-500/5 px-3 py-2.5">
              <code className="min-w-0 flex-1 break-all font-mono text-[12.5px] text-ember-300">{created}</code>
              <CopyButton value={created} />
            </div>
            <div className="flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/5 px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-400">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              This is the only time the key is displayed. Store it in your client's configuration now.
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label={t('Name')} hint="For example: laptop, ci-runner, claude-code.">
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="claude-code" autoFocus />
            </Field>
            <div className="flex items-start gap-2 rounded-lg border border-line bg-panel-2/60 px-3 py-2.5 text-[11.5px] leading-relaxed text-slate-500">
              <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" />
              A key created here is unattached. To give a key to a known client — with its own budget and usage — provision it from
              Clients instead.
            </div>
            <Field label={t('Budget')+' (USD)'} hint="Leave empty to use the default, or enter unlimited for no limit (0 blocks requests). Limited keys require known prices and enough remaining credit for the full model context across fallback targets.">
              <Input type="text" value={budget} onChange={(event) => setBudget(event.target.value)} placeholder="25" />
            </Field>
            <div className="flex items-start gap-2 rounded-lg border border-line bg-panel-2/60 px-3 py-2.5 text-[11.5px] leading-relaxed text-slate-500">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" />
              Keys are generated with 24 random bytes and compared by hash, so the gateway never stores the secret itself.
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
