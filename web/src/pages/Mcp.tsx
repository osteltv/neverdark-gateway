import { dialogText, t } from '../i18n/index.ts';
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Plug, Plus, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Spinner,
  StatusDot,
  useToast,
  cn,
} from '../components/ui.tsx';
import { del, get, post } from '../lib/api.ts';
import { relativeTime } from '../lib/format.ts';
import type { McpServer } from '../lib/types.ts';

interface ToolResult {
  isError: boolean;
  content: Array<{
    type: string;
    text?: string;
    name?: string;
    uri?: string;
    mimeType?: string;
    resource?: { uri: string; text?: string; mimeType?: string };
  }>;
  structuredContent?: unknown;
  _meta?: unknown;
}

function ResultView({ result }: { result: ToolResult }) {
  return (
    <div role="status" className="max-h-80 space-y-2 overflow-auto [overflow-wrap:anywhere]">
      {result.isError && <p className="text-red-400">{t('Tool execution failed.')}</p>}
      {result.content.map((part, index) => (
        <div key={index} className="border-s-2 border-line ps-2">
          <code dir="ltr">{part.type} {part.resource?.mimeType ?? part.mimeType}</code>
          {part.name && <p dir="auto">{part.name}</p>}
          {(part.uri || part.resource) && <p dir="ltr">{part.resource?.uri ?? part.uri}</p>}
          <pre dir="auto" className="whitespace-pre-wrap">{part.resource?.text ?? part.text}</pre>
        </div>
      ))}
      {result.structuredContent !== undefined && (
        <pre dir="ltr" className="whitespace-pre-wrap">{JSON.stringify(result.structuredContent, null, 2)}</pre>
      )}
      <details>
        <summary className="cursor-pointer">JSON</summary>
        <pre dir="ltr" className="whitespace-pre-wrap">{JSON.stringify(result, null, 2)}</pre>
      </details>
    </div>
  );
}

function ToolCall({ server, tool }: { server: McpServer; tool: McpServer['tools'][number] }) {
  const [draft, setDraft] = useState('{}');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | ToolResult | null>('');
  const run = async () => {
    let args: unknown;
    try {
      args = JSON.parse(draft);
      if (!args || Array.isArray(args) || typeof args !== 'object') throw new TypeError();
    }
    catch { setResult(null); return; }
    const identifier = tool.name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, c => '\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
    if (!window.confirm([t('Send these arguments? This may change external data or incur charges.'),
      '\u2066'+server.url+'\u2069','\u2066'+identifier+'\u2069'].join('\n'))) return;
    setBusy(true);
    setResult('');
    try {
      const answer = await post<ToolResult>('/api/mcp/' + server.id + '/call', {
        name: tool.name, arguments: args, checkedAt: server.checkedAt, confirmed: true,
      });
      const { isError, content, structuredContent, _meta } = answer;
      setResult({ isError, content, structuredContent, _meta });
    } catch (error) {
      setResult(error instanceof Error ? error.message : 'Call failed. Check the remote server before retrying.');
    } finally { setBusy(false); }
  };
  if (!tool.executable || !server.enabled || server.status !== 'connected')
    return <p className="text-xs text-slate-500">{t('Discovery only')} · {t('Discover tools')}</p>;
  return (
    <details className="mt-2 space-y-2 text-xs">
      <summary className="cursor-pointer">{t('Parameters')} · {t('Run tool')}</summary>
      <pre className="max-h-48 overflow-auto">{JSON.stringify(tool.inputSchema, null, 2)}</pre>
      <textarea className="block w-full rounded border border-line bg-sunken p-2 font-mono" rows={4}
        dir="ltr" aria-label={t('Parameters')+' · JSON · '+tool.name} disabled={busy} value={draft} onChange={e => setDraft(e.target.value)} />
      <Button size="sm" loading={busy} onClick={() => void run()}>{t('Run tool')}</Button>
      {result===null ? <p role="alert">{t('Enter a valid JSON object.')}</p> : typeof result === 'object' ? <ResultView result={result} /> : result && <pre role="status" className="max-h-64 overflow-auto whitespace-pre-wrap">{result}</pre>}
    </details>
  );
}

export default function Mcp() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await get<{ servers: McpServer[] }>('/api/mcp');
      setServers(data.servers);
      setError(null);
    } catch (loadError) {
      // A failed request is not "no MCP servers registered".
      setError(loadError instanceof Error ? loadError.message : 'Could not load MCP servers');
      toast.push({subject:'MCP servers', message:'Loading failed', cause:loadError}, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const closeForm = () => {
    setToken('');
    setModalOpen(false);
  };

  const add = async () => {
    if (token.trim() && !url.trim().startsWith('https://')) {
      toast.push({message:'Credentials require HTTPS.'},'error');
      return;
    }
    setSaving(true);
    try {
      const headers = token.trim() ? { authorization: `Bearer ${token.trim()}` } : undefined;
      const created = await post<{ server: McpServer }>('/api/mcp', { name, url, headers });
      setModalOpen(false);
      setName('');
      setUrl('');
      setToken('');
      await load();
      await refresh(created.server);
    } catch (error) {
      toast.push({subject:'MCP servers', message:'Creation failed', cause:error}, 'error');
    } finally {
      setSaving(false);
    }
  };

  const refresh = async (server: McpServer) => {
    setRefreshing(server.id);
    try {
      const result = await post<{ server: McpServer }>(`/api/mcp/${server.id}/refresh`);
      toast.push({name:result.server.name,message:'Tools discovered',count:result.server.toolCount}, 'success');
      await load();
    } catch (error) {
      toast.push({subject:'MCP servers', message:'Discovery failed', cause:error}, 'error');
      await load();
    } finally {
      setRefreshing(null);
    }
  };

  const remove = async (server: McpServer) => {
    if (!window.confirm(dialogText('Delete',server.name,undefined,'MCP servers'))) return;
    try {
      await del(`/api/mcp/${server.id}`);
      await load();
    } catch (error) {
      toast.push({subject:'MCP servers', message:'Deletion failed', cause:error}, 'error');
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="MCP"
        title={t('MCP servers')}
        description="Register remote Model Context Protocol servers over the Streamable HTTP transport. The gateway performs a real initialize + tools/list handshake to discover their capabilities."
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => void load()} loading={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
              {t('Refresh')}
            </Button>
            <Button size="sm" variant="primary" onClick={() => setModalOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              {t('Add server')}
            </Button>
          </>
        }
      />

      {loading && servers.length === 0 ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : error && servers.length === 0 ? (
        <Card>
          <EmptyState
            icon={<TriangleAlert className="h-5 w-5" />}
            title={t('MCP servers')+' · '+t('Unavailable')}
            description={`The server list did not load, so this is not an empty installation: ${error}`}
            action={
              <Button variant="secondary" onClick={() => void load()}>
                <RefreshCw className="h-3.5 w-3.5" />
                {t('Retry')}
              </Button>
            }
          />
        </Card>
      ) : servers.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Plug className="h-5 w-5" />}
            title={t('No servers registered')}
            description="Add a remote MCP endpoint to inspect the tools it exposes. Tools with supported schemas can run after you confirm their arguments."
            action={
              <Button variant="primary" onClick={() => setModalOpen(true)}>
                <Plus className="h-4 w-4" />
                {t('Add server')}
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {servers.map((server) => (
            <Card key={server.id}>
              <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[14px] font-medium text-ink">{server.name}</h3>
                    <Badge tone={server.status === 'connected' ? 'success' : server.status === 'error' ? 'danger' : 'neutral'}>
                      <StatusDot tone={server.status === 'connected' ? 'success' : server.status === 'error' ? 'danger' : 'neutral'} />
                      {server.status}
                    </Badge>
                    <Badge tone="neutral">tools/list · {server.toolCount}</Badge>
                  </div>
                  <div className="mt-1 truncate font-mono text-[11px] text-slate-600">{server.url}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-600">{t('Last checked')} · {relativeTime(server.checkedAt)}</span>
                  <Button size="sm" variant="secondary" onClick={() => void refresh(server)} loading={refreshing === server.id}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    {t('Discover tools')}
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={t('Delete')+' · '+server.name} className="text-slate-500 hover:text-rose-400" onClick={() => void remove(server)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              {server.lastError ? (
                <div className="flex items-start gap-2 border-t border-line/70 bg-rose-500/5 px-5 py-2.5 text-[11.5px] text-rose-400">
                  <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="break-words">{server.lastError}</span>
                </div>
              ) : null}

              {server.tools.length > 0 ? (
                <div className="border-t border-line/70">
                  <button
                    onClick={() => setExpanded((current) => (current === server.id ? null : server.id))}
                    className="flex w-full items-center justify-between px-5 py-2.5 text-[12px] text-slate-400 transition-colors hover:text-slate-200"
                  >
                    {t('Discover tools')} · tools/list
                    <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', expanded === server.id && 'rotate-180')} />
                  </button>
                  {expanded === server.id ? (
                    <div className="space-y-2 px-5 pb-4">
                      {server.tools.map((tool) => (
                        <div key={tool.name} className="rounded-lg border border-line bg-panel-2/60 px-3 py-2.5">
                          <div className="font-mono text-[12px] text-ember-400">{tool.name}</div>
                          <div className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500">{tool.description || '—'}</div>
                          <ToolCall server={server} tool={tool} />
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={closeForm}
        title={t('Add server')+' · MCP'}
        description="The URL must expose the MCP Streamable HTTP transport (a JSON-RPC endpoint that answers POST requests)."
        footer={
          <>
            <Button variant="ghost" onClick={closeForm}>
              {t('Cancel')}
            </Button>
            <Button variant="primary" onClick={() => void add()} loading={saving} disabled={name.trim().length < 2 || !url.trim()}>
              {t('Add server')} + {t('Discover tools')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label={t('Name')}>
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder={t('Name')} autoFocus />
          </Field>
          <Field label="MCP URL" hint={t('Credentials require HTTPS.')}>
            <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/mcp" />
          </Field>
          <Field label="Bearer token" hint="Optional. Sent as an Authorization header and stored encrypted.">
            <Input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder={t('optional')} autoComplete="off" />
          </Field>
        </div>
      </Modal>
    </>
  );
}
