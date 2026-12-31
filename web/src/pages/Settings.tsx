import { useCallback, useEffect, useState } from 'react';
import { Database, Info, KeyRound, Lock, Server, Trash2 } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import { Badge, Button, Card, CardHeader, CopyButton, Field, Input, Spinner, useToast } from '../components/ui.tsx';
import { del, get, post } from '../lib/api.ts';
import { formatDuration } from '../lib/format.ts';
import type { SystemInfo } from '../lib/types.ts';

export default function Settings() {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setInfo(await get<SystemInfo>('/api/system/info'));
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not load system information', 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const changePassword = async () => {
    if (newPassword !== confirmPassword) {
      toast.push('The new passwords do not match.', 'error');
      return;
    }
    setSaving(true);
    try {
      await post('/api/auth/password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.push('Password changed. All sessions were signed out.', 'success');
      setTimeout(() => window.location.reload(), 1200);
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not change password', 'error');
    } finally {
      setSaving(false);
    }
  };

  const clearLog = async () => {
    if (!window.confirm('Delete every recorded request? Spend already charged to API keys is kept.')) return;
    setClearing(true);
    try {
      await del('/api/requests');
      toast.push('Request log cleared.', 'success');
      await load();
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Could not clear the log', 'error');
    } finally {
      setClearing(false);
    }
  };

  const base = info?.baseUrl ?? 'http://localhost:8787';

  return (
    <>
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        description="Endpoint reference, security controls and what this gateway does and does not do."
      />

      {loading && !info ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="Endpoints" subtitle="Point clients at these paths." action={<Badge tone="neutral">v{info?.version}</Badge>} />
            <div className="divide-y divide-line/60">
              {[
                { path: info?.endpoints.openai ?? '/v1/chat/completions', label: 'OpenAI-compatible chat', note: 'Streaming and non-streaming, tool calls passed through.' },
                { path: info?.endpoints.models ?? '/v1/models', label: 'Model list', note: 'Route aliases plus provider/model identifiers.' },
                { path: info?.endpoints.anthropic ?? '/v1/messages', label: 'Anthropic Messages', note: 'For Claude Code and Anthropic SDK clients.' },
              ].map((endpoint) => (
                <div key={endpoint.path} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <code className="font-mono text-[12px] text-ember-400">{endpoint.path}</code>
                    <CopyButton value={`${base}${endpoint.path}`} />
                  </div>
                  <div className="mt-1 text-[12px] text-slate-300">{endpoint.label}</div>
                  <div className="text-[11.5px] leading-relaxed text-slate-600">{endpoint.note}</div>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader title="Runtime" subtitle="Where this instance keeps its state." />
            <div className="divide-y divide-line/60">
              {[
                { icon: Server, label: 'Base URL', value: base },
                { icon: Database, label: 'Database', value: 'SQLite · local file in the data directory' },
                { icon: Lock, label: 'Credentials', value: 'AES-256-GCM, key held on this machine' },
                { icon: Info, label: 'Uptime', value: info ? formatDuration(info.uptimeMs) : '—' },
              ].map((row) => (
                <div key={row.label} className="flex items-start gap-3 px-5 py-3">
                  <row.icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" />
                  <div className="min-w-0">
                    <div className="text-[11px] uppercase tracking-[0.1em] text-slate-600">{row.label}</div>
                    <div className="truncate font-mono text-[12px] text-slate-300">{row.value}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-4 gap-px border-t border-line/70 bg-line/40 text-center">
              {[
                { label: 'providers', value: info?.counts.providers ?? 0 },
                { label: 'models', value: info?.counts.models ?? 0 },
                { label: 'routes', value: info?.counts.routes ?? 0 },
                { label: 'keys', value: info?.counts.keys ?? 0 },
              ].map((stat) => (
                <div key={stat.label} className="bg-panel/80 px-2 py-2.5">
                  <div className="font-mono text-[14px] text-slate-200">{stat.value}</div>
                  <div className="text-[10px] uppercase tracking-[0.1em] text-slate-600">{stat.label}</div>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader title="Administrator password" subtitle="Changing it signs out every active session." action={<KeyRound className="h-4 w-4 text-slate-600" />} />
            <div className="space-y-3 px-5 py-4">
              <Field label="Current password">
                <Input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" />
              </Field>
              <Field label="New password" hint="At least 10 characters.">
                <Input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" />
              </Field>
              <Field label="Confirm new password">
                <Input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" />
              </Field>
              <Button variant="secondary" onClick={() => void changePassword()} loading={saving} disabled={!currentPassword || newPassword.length < 10}>
                Update password
              </Button>
            </div>
          </Card>

          <Card>
            <CardHeader title="Data & retention" subtitle="This gateway stores everything locally and sends nothing to a third party." />
            <div className="space-y-3 px-5 py-4">
              <p className="text-[12px] leading-relaxed text-slate-500">
                Request records — prompt and completion token counts, latency, cost and the routing decision — are kept in the local
                database. Message content is never stored: only metadata about each call.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="danger" onClick={() => void clearLog()} loading={clearing}>
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear request log
                </Button>
                <span className="text-[11.5px] text-slate-600">{info?.counts.requests ?? 0} records stored</span>
              </div>
            </div>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader title="Scope and known limits" subtitle="Stated plainly, so nothing here is mistaken for something it is not." />
            <div className="grid gap-x-8 gap-y-2.5 px-5 py-4 text-[12px] leading-relaxed text-slate-500 sm:grid-cols-2">
              {[
                ['Implemented', 'OpenAI Chat Completions and Anthropic Messages ingress, including streaming and tool calls.'],
                ['Implemented', 'Anthropic, Google Gemini and any OpenAI-compatible upstream, with model discovery and failover.'],
                ['Implemented', 'Circuit breaking, budget enforcement, per-request audit trail and MCP tool discovery.'],
                ['Not implemented', 'OpenAI Responses API, embeddings, image and audio endpoints are not proxied.'],
                ['Not implemented', 'MCP tool invocation — the gateway discovers capabilities but does not execute tools.'],
                ['Cost estimates', 'Token counts come from the provider. Prices are editable list-price references, not invoices.'],
              ].map(([tag, text]) => (
                <div key={text} className="flex gap-2">
                  <span
                    className={
                      tag === 'Implemented'
                        ? 'mt-0.5 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-mint-400'
                        : tag === 'Not implemented'
                          ? 'mt-0.5 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-amber-400'
                          : 'mt-0.5 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500'
                    }
                  >
                    {tag}
                  </span>
                  <span>{text}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
