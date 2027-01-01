import { t, metric } from '../../i18n/index.ts';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Database, Server, Waypoints } from 'lucide-react';
import { Badge, Button, Card, CardHeader, CopyButton, Field, Input } from '../ui.tsx';
import { formatBytes, formatDuration } from '../../lib/format.ts';
import type { SettingsValues, SystemInfo } from '../../lib/types.ts';

/**
 * Gateway runtime and endpoint reference.
 *
 * The listening address and port come from the process environment, so they are
 * shown rather than edited: a control that could not change them would be a lie.
 * The public base URL is stored, because it is only used to print client
 * configuration and can change without restarting anything.
 */
export function GatewayCard({
  info,
  settings,
  onSave,
}: {
  info: SystemInfo | null;
  settings: SettingsValues;
  onSave: (patch: Partial<SettingsValues>) => Promise<boolean>;
}) {
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setBaseUrl(settings.baseUrl);
  }, [settings.baseUrl]);

  const dirty = baseUrl.trim().replace(/\/+$/, '') !== settings.baseUrl;

  const save = async () => {
    setSaving(true);
    const ok = await onSave({ baseUrl });
    setSaving(false);
    if (ok) setBaseUrl(baseUrl.trim().replace(/\/+$/, ''));
  };

  const runtime = info?.runtime;

  return (
    <Card>
      <CardHeader
        title="Gateway"
        subtitle="Where clients reach this instance and how it is running."
        action={<Server className="h-4 w-4 text-slate-600" />}
      />
      <div className="space-y-3 px-5 py-4">
        <Field
          label="Public base URL"
          hint="Printed in client configuration and copy buttons. It does not change where the server listens."
        >
          <div className="flex gap-2">
            <Input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="http://localhost:8787" />
            <Button variant="secondary" onClick={() => void save()} loading={saving} disabled={!dirty}>
              {t('Save')}
            </Button>
          </div>
        </Field>

        <div className="divide-y divide-line/60 rounded-xl border border-line">
          {[
            {
              icon: Waypoints,
              label: 'Listening on',
              value: runtime ? `${runtime.host}:${runtime.port}` : '—',
              note: 'Set by HOST and PORT; change them in the environment and restart.',
            },
            {
              icon: Database,
              label: 'Database',
              value: runtime ? `${formatBytes(runtime.dbBytes)} · ${runtime.dbPath}` : '—',
              note: runtime && runtime.walBytes > 0 ? `${formatBytes(runtime.walBytes)} write-ahead log` : 'SQLite, local file',
            },
            {
              icon: Server,
              label: 'Runtime',
              value: runtime ? `Node ${runtime.node} · ${runtime.platform}/${runtime.arch}` : '—',
              note: info ? `${formatDuration(info.uptimeMs)} uptime` : '',
            },
          ].map((row) => (
            <div key={row.label} className="flex items-start gap-3 px-4 py-3">
              <row.icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" />
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-[0.1em] text-slate-600">{row.label}</div>
                <div className="break-all font-mono text-[11.5px] text-slate-300">{row.value}</div>
                {row.note ? <div className="mt-0.5 text-[11.5px] text-slate-600">{row.note}</div> : null}
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-line">
          <div className="flex items-center justify-between border-b border-line/70 px-4 py-2.5">
            <span className="text-[11px] uppercase tracking-[0.1em] text-slate-600">Endpoints</span>
            <Badge tone="neutral">{info ? `v${info.version}` : '—'}</Badge>
          </div>
          <div className="divide-y divide-line/60">
            {[
              { path: info?.endpoints.openai ?? '/v1/chat/completions', label: 'OpenAI-compatible chat' },
              { path: info?.endpoints.models ?? '/v1/models', label: 'Model list' },
              { path: info?.endpoints.anthropic ?? '/v1/messages', label: 'Anthropic Messages' },
            ].map((endpoint) => (
              <div key={endpoint.path} className="flex items-center justify-between gap-2 px-4 py-2">
                <div className="min-w-0">
                  <code className="block truncate font-mono text-[11.5px] text-ember-400">{endpoint.path}</code>
                  <span className="text-[11.5px] text-slate-600">{endpoint.label}</span>
                </div>
                <CopyButton value={`${settings.baseUrl}${endpoint.path}`} />
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[12px]">
          <Link to="/providers" className="text-slate-500 transition-colors hover:text-ember-400">
            Manage providers and models →
          </Link>
          <span className="text-slate-600">
            {metric('Providers',info?.counts.providers ?? 0)} · {metric('Models',info?.counts.models ?? 0)} · {metric('Routes',info?.counts.routes ?? 0)}
          </span>
        </div>
      </div>
    </Card>
  );
}
