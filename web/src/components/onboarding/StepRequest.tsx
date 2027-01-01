import { locale } from '../../i18n/index.ts';
import { t, metric } from '../../i18n/index.ts';
import { useMemo, useRef, useState } from 'react';
import { CheckCircle2, Play, TriangleAlert } from 'lucide-react';
import { Badge, Button, Field, Select, Textarea, cn } from '../ui.tsx';
import { csrfToken } from '../../lib/api.ts';
import { formatMs, formatNumber, formatUsd } from '../../lib/format.ts';
import { evidenceFor, modelChoices, type StepProps } from './shared.tsx';

interface StreamEventPayload {
  type: 'start' | 'delta' | 'tool' | 'done' | 'error';
  text?: string;
  provider?: string | null;
  model?: string | null;
  latencyMs?: number;
  ttftMs?: number | null;
  promptTokens?: number;
  completionTokens?: number;
  costUsd?: number | null;
  unpriced?: boolean;
  finishReason?: string;
  message?: string;
}

interface Reply {
  provider: string | null;
  model: string | null;
  latencyMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  /** `null` when no price is configured: unknown, not zero. */
  costUsd: number | null;
  unpriced: boolean;
  finishReason: string;
}

const DEFAULT_PROMPT = 'Reply with a short greeting so I can confirm the gateway works.';

/**
 * Step 7 — a real completion through the gateway.
 *
 * This is the same endpoint the Playground uses: the request goes through the
 * router, the provider adapter and the request log, so a successful answer is
 * recorded as evidence and the checklist step is derived from that record.
 */
export function StepRequest({ data, refresh }: StepProps) {
  const choices = modelChoices(data);
  const targets = useMemo(() => {
    const aliases = data.routes.filter((route) => route.enabled).map((route) => ({ value: route.alias, label: `${route.alias} — route` }));
    const direct = choices.map((choice) => ({
      value: `${choice.providerName}/${choice.modelId}`,
      label: `${choice.label} — direct model`,
    }));
    return [...aliases, ...direct];
  }, [choices, data.routes]);

  const [target, setTarget] = useState(targets[0]?.value ?? '');
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState('');
  const [reply, setReply] = useState<Reply | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const evidence = evidenceFor(data, 'request');

  const chosen = targets.some((option) => option.value === target) ? target : (targets[0]?.value ?? '');

  const send = async () => {
    if (!chosen || !prompt.trim()) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setAnswer('');
    setReply(null);
    setFailure(null);
    try {
      const response = await fetch('/api/playground/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken() },
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify({
          model: chosen,
          messages: [{ role: 'user', content: prompt.trim() }],
          maxTokens: 256,
        }),
      });

      if (!response.ok || !response.body) {
        const detail = await response.json().catch(() => null);
        throw new Error(detail?.error?.message ?? `Request failed (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let text = '';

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
              payload = JSON.parse(trimmed.slice(5).trim()) as StreamEventPayload;
            } catch {
              continue;
            }
            if (payload.type === 'delta' && payload.text) {
              text += payload.text;
              setAnswer(text);
            } else if (payload.type === 'done') {
              setReply({
                provider: payload.provider ?? null,
                model: payload.model ?? null,
                latencyMs: payload.latencyMs ?? 0,
                promptTokens: payload.promptTokens ?? null,
                completionTokens: payload.completionTokens ?? null,
                costUsd: payload.costUsd ?? null,
                unpriced: payload.unpriced ?? payload.costUsd == null,
                finishReason: payload.finishReason ?? 'stop',
              });
            } else if (payload.type === 'error') {
              throw new Error(payload.message ?? 'The provider returned an error.');
            }
          }
          boundary = buffer.indexOf('\n\n');
        }
      }
      // The request was recorded by the gateway; re-read its records so the
      // checklist reflects the successful call.
      await refresh();
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        setFailure('The request was stopped before it finished.');
      } else {
        setFailure(error instanceof Error ? error.message : 'The request failed.');
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  return (
    <div>
      {evidence?.done ? (
        <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-mint-500/25 bg-mint-500/[0.06] px-3.5 py-2.5">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-mint-400" />
          <div className="min-w-0 text-[12px] leading-relaxed text-slate-400">
            <span className="text-slate-200">
              {metric('Successful requests',evidence.count)}
            </span>
            {evidence.at ? ` · last ${new Date(evidence.at).toLocaleString(locale)}` : ''}. This step is complete — send another if you want to see it again.
          </div>
        </div>
      ) : null}

      {targets.length === 0 ? (
        <div className="rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-4 py-3.5">
          <div className="flex items-center gap-2 text-[12.5px] font-medium text-amber-400">
            <TriangleAlert className="h-4 w-4" />
            Nothing to send a request to
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-slate-400">
            A request needs a route alias or a discovered model. Connect a provider and discover its models first, or finish this later from the
            Playground.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-line bg-sunken/40 px-4 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Send to" hint="A route alias uses your routing rules; a direct model names the provider model itself.">
              <Select value={chosen} onChange={(event) => setTarget(event.target.value)}>
                {targets.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="mt-3">
            <Field label={t('Message')}>
              <Textarea rows={3} value={prompt} onChange={(event) => setPrompt(event.target.value)} spellCheck={false} />
            </Field>
          </div>
          <div className="mt-3.5 flex items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => void send()} loading={busy} disabled={!chosen || !prompt.trim()}>
              <Play className="h-3.5 w-3.5" />
              Send test request
            </Button>
            {busy ? (
              <Button variant="ghost" size="sm" onClick={() => abortRef.current?.abort()}>
                {t('Stop')}
              </Button>
            ) : null}
            <span className="text-[11.5px] text-slate-600">This is a real call to the provider and may be billed by it.</span>
          </div>
        </div>
      )}

      {answer || reply || failure ? (
        <div
          className={cn(
            'mt-3 rounded-xl border px-3.5 py-3',
            failure ? 'border-rose-500/30 bg-rose-500/[0.07]' : 'border-line bg-panel-2/50',
          )}
        >
          {failure ? (
            <div className="flex items-start gap-2 text-[12px] leading-relaxed text-rose-400">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 break-words">{failure}</span>
            </div>
          ) : (
            <>
              <div className="text-[11px] uppercase tracking-[0.14em] text-slate-600">{t('Answer')}</div>
              <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-slate-200">{answer || '…'}</p>
              {reply ? (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-line/60 pt-2.5 text-[11.5px] text-slate-500">
                  <Badge tone="success">{t('Done')}</Badge>
                  <span className="font-mono text-slate-400">
                    {reply.provider ?? 'unknown'} · {reply.model ?? chosen}
                  </span>
                  <span>{formatMs(reply.latencyMs)}</span>
                  <span>
                    {reply.promptTokens == null || reply.completionTokens == null ? t('Tokens')+' · '+t('Unavailable') : <>{metric('Input',reply.promptTokens)} · {metric('Output',reply.completionTokens)}</>}
                  </span>
                  <span>{reply.costUsd == null && !reply.unpriced ? t('Cost')+' · '+t('Unavailable') : reply.unpriced ? t('Price unknown') : `${formatUsd(reply.costUsd ?? 0)} est.`}</span>
                  <span>finish: {reply.finishReason}</span>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      <p className="mt-4 text-[11.5px] leading-relaxed text-slate-600">
        The request runs through the same router, provider adapter and request log as a real client call. The cost shown is an estimate from the model's
        configured prices; a model with no price is recorded as unpriced, not free.
      </p>
    </div>
  );
}
