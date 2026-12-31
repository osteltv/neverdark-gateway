import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpRight, BadgeCheck, KeyRound, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import { Badge, Button, Card, CopyButton, EmptyState, Input, ProgressBar, Spinner, useToast } from '../components/ui.tsx';
import { del, get, post } from '../lib/api.ts';
import { formatNumber, formatUsd, relativeTime } from '../lib/format.ts';
import type { AgentIntegration } from '../lib/types.ts';

const STRATEGY_LABEL: Record<string, string> = {
  priority: 'priority',
  cheapest: 'cheapest',
  fastest: 'fastest',
  balanced: 'balanced',
};

export default function Jael() {
  const [agent, setAgent] = useState<AgentIntegration | null>(null);
  const [loading, setLoading] = useState(true);
  const [budget, setBudget] = useState('50');
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await get<{ agents: AgentIntegration[] }>('/api/agents');
      setAgent(data.agents.find((entry) => entry.id === 'jael') ?? null);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not load the Jael integration', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const provision = async (rotate: boolean) => {
    setBusy(true);
    try {
      const result = await post<{ key?: string }>('/api/agents/jael/provision', {
        budgetUsd: budget ? Number(budget) : 0,
        rotate,
      });
      setRevealed(result.key ?? null);
      toast.push(rotate ? 'Jael key rotated.' : 'Jael key saved.', 'success');
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not provision the key', 'error');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (!window.confirm('Revoke the Jael key? Jael will be rejected by the gateway until a new key is issued.')) return;
    try {
      await del('/api/agents/jael');
      setRevealed(null);
      toast.push('Jael key revoked.', 'success');
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not revoke the key', 'error');
    }
  };

  if (loading && !agent) {
    return (
      <div className="flex h-60 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (!agent) {
    return (
      <Card>
        <EmptyState icon={<KeyRound className="h-5 w-5" />} title="Agent registry unavailable" description="The gateway did not return the Jael integration." />
      </Card>
    );
  }

  const { key, usage, manifest } = agent;
  const routeModels = manifest.models.filter((model) => model.source === 'route');
  const providerModels = manifest.models.filter((model) => model.source === 'provider');
  const budgetUsage = key && key.budgetUsd > 0 ? key.spendUsd / key.budgetUsd : 0;

  return (
    <>
      <PageHeader
        eyebrow="Flagship agent"
        title="Jael"
        description="Jael is the coding agent this gateway is built alongside. It reaches every provider through one key, so provider credentials stay here and are never copied into the agent."
        actions={
          <Button size="sm" variant="secondary" onClick={() => void load()} loading={loading}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <Card className="px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[14px] font-medium text-white">Gateway access</h2>
                {key ? (
                  <Badge tone={key.enabled ? 'success' : 'neutral'}>
                    <BadgeCheck className="h-3 w-3" />
                    {key.enabled ? 'connected' : 'disabled'}
                  </Badge>
                ) : (
                  <Badge tone="neutral">not provisioned</Badge>
                )}
              </div>
              <p className="mt-1 max-w-xl text-[12.5px] leading-relaxed text-slate-500">
                {key
                  ? `Jael authenticates with its own gateway key, so its traffic, tokens and spend are attributed to the agent rather than guessed from a user agent.`
                  : 'Issue Jael its own key. Provider configuration stays in the gateway: Jael discovers models and routes from it at startup.'}
              </p>
            </div>
          </div>

          {revealed ? (
            <div className="mt-3 space-y-2">
              <div className="flex items-center gap-2 rounded-xl border border-ember-500/30 bg-ember-500/5 px-3 py-2.5">
                <code className="min-w-0 flex-1 break-all font-mono text-[12.5px] text-ember-300">{revealed}</code>
                <CopyButton value={revealed} />
              </div>
              <div className="flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/5 px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-300">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Shown once. The gateway stores only a hash, so this is the only time it can be copied.
              </div>
            </div>
          ) : null}

          {key ? (
            <>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-line bg-[#080a0f] px-3 py-2">
                  <div className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">key</div>
                  <div className="mt-0.5 font-mono text-[12px] text-slate-300">{key.prefix}…</div>
                </div>
                <div className="rounded-lg border border-line bg-[#080a0f] px-3 py-2">
                  <div className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">requests</div>
                  <div className="mt-0.5 font-mono text-[12px] text-slate-300">{formatNumber(usage?.requests ?? 0)}</div>
                </div>
                <div className="rounded-lg border border-line bg-[#080a0f] px-3 py-2">
                  <div className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">tokens</div>
                  <div className="mt-0.5 font-mono text-[12px] text-slate-300">
                    {formatNumber((usage?.promptTokens ?? 0) + (usage?.completionTokens ?? 0))}
                  </div>
                </div>
                <div className="rounded-lg border border-line bg-[#080a0f] px-3 py-2">
                  <div className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">last call</div>
                  <div className="mt-0.5 font-mono text-[12px] text-slate-300">{relativeTime(usage?.lastRequestAt ?? null)}</div>
                </div>
              </div>

              <div className="mt-4">
                <div className="mb-1.5 flex items-center justify-between text-[11.5px]">
                  <span className="text-slate-500">Estimated spend</span>
                  <span className="font-mono text-slate-400">
                    {formatUsd(key.spendUsd)} {key.budgetUsd > 0 ? `/ ${formatUsd(key.budgetUsd)}` : '· no budget'}
                  </span>
                </div>
                <ProgressBar value={budgetUsage} tone={budgetUsage >= 1 ? 'danger' : budgetUsage > 0.8 ? 'accent' : 'success'} />
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 rounded-lg border border-line bg-[#080a0f] px-3 py-1.5">
                  <span className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">budget $</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={budget}
                    onChange={(event) => setBudget(event.target.value)}
                    className="w-20 bg-transparent font-mono text-[12px] text-slate-200 outline-none"
                  />
                </label>
                <Button size="sm" variant="secondary" onClick={() => void provision(false)} loading={busy}>
                  Save budget
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void provision(true)} loading={busy}>
                  <KeyRound className="h-3.5 w-3.5" />
                  Rotate key
                </Button>
                <Button size="sm" variant="ghost" className="text-slate-500 hover:text-rose-400" onClick={() => void revoke()}>
                  <Trash2 className="h-3.5 w-3.5" />
                  Revoke
                </Button>
              </div>
            </>
          ) : (
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <label className="flex items-center gap-2 rounded-lg border border-line bg-[#080a0f] px-3 py-2">
                <span className="text-[10.5px] uppercase tracking-[0.1em] text-slate-600">budget $</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={budget}
                  onChange={(event) => setBudget(event.target.value)}
                  className="w-20 bg-transparent font-mono text-[12px] text-slate-200 outline-none"
                />
              </label>
              <Button variant="primary" onClick={() => void provision(false)} loading={busy}>
                <KeyRound className="h-4 w-4" />
                Provision Jael key
              </Button>
              <span className="text-[11.5px] text-slate-600">Zero or empty means no spend cap.</span>
            </div>
          )}
        </Card>

        <Card className="px-5 py-4">
          <h2 className="text-[14px] font-medium text-white">What the gateway gives Jael</h2>
          <ul className="mt-3 space-y-2.5">
            {agent.provides.map((item) => (
              <li key={item} className="flex items-start gap-2 text-[12.5px] leading-relaxed text-slate-400">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember-500/70" />
                {item}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 px-5 py-3.5">
          <div>
            <h2 className="text-[14px] font-medium text-white">The contract Jael reads</h2>
            <p className="mt-0.5 text-[11.5px] text-slate-500">
              One authenticated call at startup replaces any duplicated provider configuration. Built live from this gateway.
            </p>
          </div>
          <CopyButton value={`curl ${manifest.dialects.openai.models} -H "Authorization: Bearer ndg_your_jael_key"`} label="Copy probe" />
        </div>
        <div className="divide-y divide-line/60">
          {[
            { label: 'Agent manifest', url: `${manifest.gateway.baseUrl}/v1/agents/manifest`, note: 'Dialects, catalogue, budget, limits' },
            { label: 'OpenAI chat completions', url: manifest.dialects.openai.chatCompletions, note: 'Streaming and tool calls' },
            { label: 'OpenAI models', url: manifest.dialects.openai.models, note: 'Route aliases and provider models' },
            { label: 'Anthropic messages', url: manifest.dialects.anthropic.messages, note: 'Streaming and tool calls' },
          ].map((row) => (
            <div key={row.label} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
              <div className="min-w-0">
                <div className="text-[12.5px] text-slate-300">{row.label}</div>
                <div className="text-[11px] text-slate-600">{row.note}</div>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <code className="truncate font-mono text-[11.5px] text-slate-500">{row.url}</code>
                <CopyButton value={row.url} />
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 px-5 py-3.5">
          <div>
            <h2 className="text-[14px] font-medium text-white">Catalogue Jael sees now</h2>
            <p className="mt-0.5 text-[11.5px] text-slate-500">
              {routeModels.length} route {routeModels.length === 1 ? 'alias' : 'aliases'} and {providerModels.length} provider{' '}
              {providerModels.length === 1 ? 'model' : 'models'}, exactly as the manifest reports them.
            </p>
          </div>
          <Badge tone="neutral">{manifest.tools.mcpServers.length} MCP servers</Badge>
        </div>

        {manifest.models.length === 0 ? (
          <EmptyState
            icon={<ArrowUpRight className="h-5 w-5" />}
            title="No models to offer yet"
            description="Add a provider and sync its catalogue, then create a route alias. Jael sees the catalogue as soon as it exists."
          />
        ) : (
          <div className="divide-y divide-line/60">
            {routeModels.map((model) => {
              const route = manifest.routes.find((entry) => entry.alias === model.id);
              return (
                <div key={`route-${model.id}`} className="flex items-center justify-between gap-3 px-5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <Badge tone="success">route</Badge>
                    <span className="truncate font-mono text-[12.5px] text-slate-200">{model.id}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-[11px] text-slate-500">
                    <span>{STRATEGY_LABEL[route?.strategy ?? ''] ?? route?.strategy}</span>
                  </div>
                </div>
              );
            })}
            {providerModels.map((model) => (
              <div key={`model-${model.id}`} className="flex items-center justify-between gap-3 px-5 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <Badge tone="neutral">model</Badge>
                  <span className="truncate font-mono text-[12.5px] text-slate-300">{model.id}</span>
                </div>
                <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] text-slate-500">
                  <span>{model.contextWindow ? `${formatNumber(model.contextWindow)} ctx` : 'ctx —'}</span>
                  <span>
                    {formatUsd(model.inputPrice)}/{formatUsd(model.outputPrice)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="mt-4 px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-panel-2 text-slate-500">
            <AlertTriangle className="h-3.5 w-3.5" />
          </div>
          <div className="text-[12px] leading-relaxed text-slate-500">
            <strong className="font-medium text-slate-300">Boundaries.</strong> Everything on this page is served by the gateway and
            reflects its live state. Jael defines its own configuration format, so this page does not prescribe one: it gives the
            contract and the credential, and Jael consumes them. Prices are editable references, so spend is an estimate.
            <ul className="mt-2 space-y-1">
              {manifest.limits.map((limit) => (
                <li key={limit} className="flex gap-2">
                  <span className="text-slate-700">·</span>
                  {limit}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>
    </>
  );
}
