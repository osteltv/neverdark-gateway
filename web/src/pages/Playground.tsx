import { locale } from '../i18n/index.ts';
import { t, metric } from '../i18n/index.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CornerDownLeft, Eraser, Gauge, RefreshCw, Sparkles, Square, Terminal, TriangleAlert, Zap } from 'lucide-react';
import { PageHeader } from '../components/Shell.tsx';
import { Badge, Button, Card, Input, Select, Spinner, Textarea, cn } from '../components/ui.tsx';
import { get, csrfToken } from '../lib/api.ts';
import { formatMs, formatNumber, formatUsd } from '../lib/format.ts';
import type { GatewayRoute, Model, Provider } from '../lib/types.ts';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta?: {
    provider: string | null;
    model: string | null;
    latencyMs: number;
    ttftMs: number | null;
    promptTokens: number | null;
    completionTokens: number | null;
    /** `null` when no price is configured: unknown, not zero. */
    costUsd: number | null;
    unpriced: boolean;
    attempts: { provider: string; model: string; ok: boolean; error?: string }[];
    finishReason: string;
  };
  error?: boolean;
  pending?: boolean;
  status?: number;
  stopped?: boolean;
}

interface StreamEventPayload {
  type: 'start' | 'delta' | 'tool' | 'done' | 'error';
  text?: string;
  name?: string;
  provider?: string | null;
  model?: string | null;
  latencyMs?: number;
  ttftMs?: number | null;
  promptTokens?: number;
  completionTokens?: number;
  costUsd?: number | null;
  unpriced?: boolean;
  finishReason?: string;
  attempts?: { provider: string; model: string; ok: boolean; error?: string }[];
  message?: string;
}

export default function Playground() {
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [system, setSystem] = useState('');
  const [temperature, setTemperature] = useState(0.7);
  const [maxTokens, setMaxTokens] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  // Each request owns its controller and an id. A request's cleanup only
  // touches the shared state when it is still the active request, so an old
  // request finishing can never clear a newer one's controller or busy flag.
  const activeRef = useRef<{ id: number; controller: AbortController } | null>(null);
  const requestSeq = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const loadModels = useCallback(async () => {
    setModelsLoading(true);
    try {
      const [routeRes, providerRes] = await Promise.all([
        get<{ routes: GatewayRoute[] }>('/api/routes'),
        get<{ providers: Provider[] }>('/api/providers'),
      ]);
      const aliases = routeRes.routes.filter((route) => route.enabled).map((route) => route.alias);
      const modelLists = await Promise.all(
        providerRes.providers
          .filter((provider) => provider.enabled)
          .map(async (provider) => {
            const data = await get<{ models: Model[] }>(`/api/providers/${provider.id}/models`);
            return data.models.filter((item) => item.enabled).map((item) => `${provider.name}/${item.modelId}`);
          }),
      );
      const options = [...aliases, ...modelLists.flat()];
      setModels(options);
      setModelsError(null);
      if (options.length) setModel((current) => (current && options.includes(current) ? current : options[0]));
    } catch (error) {
      // A failed load is not an empty installation: say so and offer a retry
      // instead of telling the operator to add a provider they may already have.
      setModelsError('failed');
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const send = useCallback(async () => {
    const text = input.trim();
    // `busy` is React state and lags a second gesture in the same tick, so the
    // ref is what actually keeps one request in flight at a time.
    if (!text || busy || !model || activeRef.current) return;

    const requestId = ++requestSeq.current;
    // Message ids come from the request's own sequence, so two requests started
    // in the same millisecond cannot share a bubble and a stale stream can only
    // ever write to the reply it created.
    const userMessage: Message = { id: `u-${requestId}`, role: 'user', content: text };
    const assistantId = `a-${requestId}`;
    const history = [...messages, userMessage];
    setMessages([...history, { id: assistantId, role: 'assistant', content: '', pending: true }]);
    setInput('');
    setBusy(true);

    const controller = new AbortController();
    activeRef.current = { id: requestId, controller };

    const update = (updater: (message: Message) => Message) =>
      setMessages((current) => current.map((message) => (message.id === assistantId ? updater(message) : message)));

    try {
      const response = await fetch('/api/playground/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken() },
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify({
          model,
          system,
          temperature,
          maxTokens: maxTokens ? Number(maxTokens) : undefined,
          messages: history
            .filter((message) => !message.pending && !message.error)
            .map((message) => ({ role: message.role, content: message.content })),
        }),
      });

      if (!response.ok || !response.body) {
        update(message => ({ ...message, pending: false, error: true, status: response.status }));
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const raw = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          for (const line of raw.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            let payload: StreamEventPayload;
            try {
              payload = JSON.parse(trimmed.slice(5).trim());
            } catch {
              continue;
            }
            if (payload.type === 'delta' && payload.text) {
              update((message) => ({ ...message, content: message.content + payload.text }));
            } else if (payload.type === 'done') {
              update((message) => ({
                ...message,
                pending: false,
                meta: {
                  provider: payload.provider ?? null,
                  model: payload.model ?? null,
                  latencyMs: payload.latencyMs ?? 0,
                  ttftMs: payload.ttftMs ?? null,
                  promptTokens: payload.promptTokens ?? null,
                  completionTokens: payload.completionTokens ?? null,
                  costUsd: payload.costUsd ?? null,
                  unpriced: payload.unpriced ?? payload.costUsd == null,
                  attempts: payload.attempts ?? [],
                  finishReason: payload.finishReason ?? 'stop',
                },
              }));
            } else if (payload.type === 'error') {
              update((message) => ({ ...message, pending: false, error: true }));
            }
          }
          boundary = buffer.indexOf('\n\n');
        }
      }
      update((message) => (message.pending ? { ...message, pending: false } : message));
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        update((message) => ({ ...message, pending: false, stopped: !message.content, content: message.content || '(stopped)' }));
      } else {
        update((message) => ({ ...message, pending: false, error: true }));
      }
    } finally {
      // Only the request that is still active may release the composer.
      if (activeRef.current?.id === requestId) {
        activeRef.current = null;
        setBusy(false);
      }
    }
  }, [input, busy, model, messages, system, temperature, maxTokens]);

  const stop = () => {
    // Abort only, never the busy flag: the request stays busy until its own
    // cleanup runs, so a second request cannot start while the first is still
    // unwinding and the two cannot interleave their state.
    activeRef.current?.controller.abort();
  };

  const reset = () => {
    // Clearing the conversation also stops whatever is still streaming into it,
    // so the composer is not left busy against an invisible reply.
    activeRef.current?.controller.abort();
    setMessages([]);
    setInput('');
  };

  const modelGroups = useMemo(() => {
    const aliases = models.filter((option) => !option.includes('/'));
    const direct = models.filter((option) => option.includes('/'));
    return { aliases, direct };
  }, [models]);

  return (
    <>
      <PageHeader
        eyebrow={t('Test bench')}
        title={t('Playground')}
        description={t('Send a message to test the gateway.') + ' · ' + t('Streaming')}
        actions={
          <>
            <Button size="sm" variant="secondary" onClick={() => setShowSettings((value) => !value)}>
              <Gauge className="h-3.5 w-3.5" />
              {t('Parameters')}
            </Button>
            <Button size="sm" variant="ghost" onClick={reset} disabled={messages.length === 0}>
              <Eraser className="h-3.5 w-3.5" />
              {t('Clear')}
            </Button>
          </>
        }
      />

      {modelsLoading && models.length === 0 ? (
        <Card>
          <div className="flex items-center justify-center gap-2 px-6 py-14 text-[13px] text-slate-500">
            <Spinner /> {t('Loading models and route aliases…')}
          </div>
        </Card>
      ) : modelsError ? (
        <Card>
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
              <TriangleAlert className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-slate-200">{t('Could not load models')}</p>
            <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-slate-500">{t('Provider models')} · {t('Unavailable')}</p>
            <p className="mt-1 max-w-sm text-[12px] leading-relaxed text-slate-600">
              {t('Retry')}
            </p>
            <Button className="mt-4" variant="primary" onClick={() => void loadModels()}>
              <RefreshCw className="h-3.5 w-3.5" /> {t('Retry')}
            </Button>
          </div>
        </Card>
      ) : models.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-ember-500/30 bg-ember-500/10 text-ember-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-slate-200">{t('No models available yet')}</p>
            <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-slate-500">
              {t('Add a provider key or local server, then test the connection.')} {t('Use an alias to route requests to selected models.')}
            </p>
            <Link to="/providers" className="mt-4">
              <Button variant="primary">{t('Add a provider')}</Button>
            </Link>
          </div>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
          <Card className="flex h-[calc(100vh-14rem)] min-h-[480px] flex-col">
            <div className="flex items-center gap-2 border-b border-line/70 px-4 py-3">
              <Select value={model} onChange={(event) => setModel(event.target.value)} className="max-w-[260px]">
                {modelGroups.aliases.length ? (
                  <optgroup label={t('Route aliases')}>
                    {modelGroups.aliases.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {modelGroups.direct.length ? (
                  <optgroup label={t('Provider models')}>
                    {modelGroups.direct.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </Select>
              <Badge tone="neutral">{model.includes('/') ? t('Model') : t('Alias')}</Badge>
            </div>

            <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
              {messages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center">
                  <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-panel-2 text-slate-500">
                    <Terminal className="h-4 w-4" />
                  </div>
                  <p className="text-[13px] text-slate-400">{t('Send a message to test the gateway.')}</p>
                  <p className="mt-1 max-w-xs text-[12px] leading-relaxed text-slate-600">
                    {[t('Provider'), t('Latency'), t('Estimated spend')].join(' · ')}
                  </p>
                </div>
              ) : (
                messages.map((message) => (
                  <div key={message.id} className={cn('flex flex-col', message.role === 'user' ? 'items-end' : 'items-start')}>
                    <div
                      className={cn(
                        'max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed',
                        message.role === 'user'
                          ? 'bg-ember-500/15 text-ember-200 ring-1 ring-inset ring-ember-500/20'
                          : 'bg-panel-2 text-slate-200 ring-1 ring-inset ring-line',
                      )}
                    >
                      {message.stopped ? t('Streaming') + ' · ' + t('Stop') : message.content || (message.pending ? <span className="inline-flex gap-1"><Dot /><Dot delay={120} /><Dot delay={240} /></span> : '')}
                    </div>

                    {message.error ? (
                      <div className="mt-1.5 flex items-start gap-1.5 text-[11.5px] text-rose-400">
                        <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                        <span>{t('Failed')} · {message.status === 402 ? t('Budget reached') : message.status ?? t('Streaming')} · {t('Retry')}</span>
                      </div>
                    ) : null}

                    {message.meta ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-600">
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <Zap className="h-2.5 w-2.5" />
                          {message.meta.provider ?? '—'} · <span className="font-mono">{message.meta.model ?? '—'}</span>
                        </span>
                        <span>{formatMs(message.meta.latencyMs)}</span>
                        {message.meta.ttftMs ? <span>{t('First token')} · {formatMs(message.meta.ttftMs)}</span> : null}
                        <span>
                          {message.meta.promptTokens == null || message.meta.completionTokens == null ? t('Tokens') + ' · ' + t('Unavailable') :
                            <>{metric('Input',message.meta.promptTokens)} · {metric('Output',message.meta.completionTokens)}</>}
                        </span>
                        <span>
                          {message.meta.promptTokens == null ? t('Cost')+' · '+t('Unavailable') : message.meta.unpriced
                            ? t('Price unknown')
                            : t('Estimated spend') + ' · ' + (message.meta.costUsd == null ? t('Unavailable') : formatUsd(message.meta.costUsd))}
                        </span>
                        {message.meta.attempts.length > 1 ? (
                          <span className="text-amber-400">{metric('Routing attempts',message.meta.attempts.length)}</span>
                        ) : null}
                        {message.meta.finishReason !== 'stop' ? <span className="text-amber-400">{message.meta.finishReason}</span> : null}
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>

            <div className="border-t border-line/70 p-3">
              <div className="flex items-end gap-2">
                <Textarea
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                  placeholder={t('Message') + ' · Enter ↵ ' + t('Send') + ' · Shift+Enter ↵ ' + t('New line')}
                  className="min-h-[46px] max-h-40 py-2.5"
                  rows={1}
                />
                {busy ? (
                  <Button variant="danger" onClick={stop} className="h-[46px]">
                    <Square className="h-3.5 w-3.5" />
                    {t('Stop')}
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => void send()} disabled={!input.trim()} className="h-[46px]">
                    {t('Send')}
                    <CornerDownLeft className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          </Card>

          <div className="space-y-3">
            {showSettings ? (
              <Card className="p-4">
                <div className="mb-3 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500">{t('Parameters')}</div>
                <div className="space-y-4">
                  <label className="block">
                    <span className="mb-1.5 flex items-center justify-between text-[12px] text-slate-400">
                      {t('Temperature')}
                      <span className="font-mono text-slate-500">{temperature.toLocaleString(locale, {minimumFractionDigits:1, maximumFractionDigits:1})}</span>
                    </span>
                    <input
                      type="range"
                      min="0"
                      max="2"
                      step="0.1"
                      value={temperature}
                      onChange={(event) => setTemperature(Number(event.target.value))}
                      className="w-full"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-[12px] text-slate-400">{t('Max tokens')}</span>
                    <Input
                      type="number"
                      min="1"
                      value={maxTokens}
                      onChange={(event) => setMaxTokens(event.target.value)}
                      placeholder={t('Provider default')}
                    />
                  </label>
                </div>
              </Card>
            ) : null}

            <Card className="p-4">
              <div className="mb-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500">{t('System prompt')}</div>
              <Textarea
                value={system}
                onChange={(event) => setSystem(event.target.value)}
                placeholder={t('System prompt') + ' · ' + t('optional')}
                className="min-h-[120px] text-[12.5px]"
              />
            </Card>

            <Card className="p-4">
              <div className="text-[11px] leading-relaxed text-slate-500">
                {t('Administrator requests count toward usage without a client key.')} {t('Test the route in the Playground. Provider charges may apply.')}
              </div>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

function Dot({ delay = 0 }: { delay?: number }) {
  return (
    <span
      className="inline-block h-1.5 w-1.5 animate-soft-pulse rounded-full bg-slate-500"
      style={{ animationDelay: `${delay}ms` }}
    />
  );
}
