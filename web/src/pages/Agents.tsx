import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Info, RefreshCw } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import { Badge, Button, Card, CopyButton, Input, Spinner, Tabs, useToast } from '../components/ui.tsx';
import { get, patch } from '../lib/api.ts';
import type { AgentTemplate } from '../lib/types.ts';

const CATEGORIES = [
  { id: 'coding-agent', label: 'Coding agents' },
  { id: 'sdk', label: 'SDKs & HTTP' },
  { id: 'editor', label: 'Editors' },
] as const;

export default function Agents() {
  const [agents, setAgents] = useState<AgentTemplate[]>([]);
  const [baseUrl, setBaseUrl] = useState('');
  const [draftBaseUrl, setDraftBaseUrl] = useState('');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]['id']>('coding-agent');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await get<{ baseUrl: string; agents: AgentTemplate[] }>('/api/system/agents');
      setAgents(data.agents);
      setBaseUrl(data.baseUrl);
      setDraftBaseUrl(data.baseUrl);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not load integrations', 'error');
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
      toast.push('Base URL updated. Snippets now use it.', 'success');
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not update base URL', 'error');
    } finally {
      setSaving(false);
    }
  };

  const visible = agents.filter((agent) => agent.category === category);

  return (
    <>
      <PageHeader
        eyebrow="Integrations"
        title="Agents & SDKs"
        description="Point an existing client at the gateway by changing one URL. Every snippet below is generated from your configured base URL."
        actions={
          <Button size="sm" variant="secondary" onClick={() => void load()} loading={loading}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        }
      />

      <Card className="mb-4 p-4">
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

      <div className="mb-3 flex items-center justify-between">
        <Tabs tabs={CATEGORIES.map((item) => ({ id: item.id, label: item.label }))} value={category} onChange={setCategory} />
        <span className="hidden text-[11.5px] text-slate-600 sm:block">Replace <code className="font-mono text-slate-500">ndg_your_gateway_key</code> with a key from API keys</span>
      </div>

      {loading && agents.length === 0 ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map((agent) => (
            <Card key={agent.id}>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/70 px-5 py-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[14px] font-medium text-white">{agent.name}</h3>
                    {agent.verified ? (
                      <Badge tone="success">
                        <BadgeCheck className="h-3 w-3" />
                        documented configuration
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-slate-500">{agent.summary}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-slate-600">{agent.filename}</span>
                  <CopyButton value={agent.body} />
                </div>
              </div>

              <pre className="overflow-x-auto px-5 py-4 font-mono text-[12px] leading-relaxed text-slate-300">
                <code>{agent.body}</code>
              </pre>

              {agent.notes ? (
                <div className="flex items-start gap-2 border-t border-line/70 px-5 py-3 text-[11.5px] leading-relaxed text-slate-500">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" />
                  {agent.notes}
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}

      <Card className="mt-4 px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-panel-2 text-slate-500">
            <Info className="h-3.5 w-3.5" />
          </div>
          <div className="text-[12px] leading-relaxed text-slate-500">
            <strong className="font-medium text-slate-300">Scope of support.</strong> The gateway speaks the OpenAI Chat Completions
            API and the Anthropic Messages API. Any client that can override a base URL and an API key works. Tools that require a
            provider-native endpoint the gateway does not implement — for example OpenAI's Responses API or Anthropic's batch API —
            are not proxied. Jael is the flagship agent and has its own page: it takes a gateway key and reads the agent manifest,
            so its catalogue, routes and budget come from the gateway instead of a copied provider config. Grok Build and
            Antigravity are not verified here — they are not part of this repository's test coverage, so no configuration is
            claimed for them.
          </div>
        </div>
      </Card>
    </>
  );
}
