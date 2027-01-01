import { t } from '../i18n/index.ts';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Check, Circle, Rocket, X } from 'lucide-react';
import { Button, Card, ProgressBar, cn } from './ui.tsx';
import { relativeTime } from '../lib/format.ts';
import { CHECKLIST_COPY } from '../lib/checklist.ts';
import type { OnboardingState } from '../lib/types.ts';

/**
 * First-run checklist.
 *
 * Every state below comes from the server's own records (a stored provider, a
 * stored model, a stored route, a key bound to a client, a recorded successful
 * request). Nothing is marked done because the user visited a page, and a step
 * that was already true when the gateway was configured is already ticked.
 */
export function OnboardingCard({
  state,
  loading,
  onDismiss,
  error,
  onRetry,
}: {
  state: OnboardingState | null;
  loading: boolean;
  onDismiss: () => Promise<void> | void;
  /** Set when the checklist could not be loaded; the card then says so instead of vanishing. */
  error?: string | null;
  onRetry?: () => void;
}) {
  if (loading && !state) {
    return (
      <Card className="mb-4">
        <div className="h-24 animate-soft-pulse rounded-2xl bg-ink/[0.02]" />
      </Card>
    );
  }
  if (!state) {
    if (!error) return null;
    // An empty checklist and a failed request look the same if this renders
    // nothing, so the failure is stated with a way to try again.
    return (
      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-3 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-[14px] font-semibold text-ink">Setup checklist unavailable</h2>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-slate-500">
              Progress could not be read from the gateway: {error}
            </p>
          </div>
          {onRetry ? (
            <Button size="sm" variant="secondary" onClick={onRetry} loading={loading}>
              {t('Retry')}
            </Button>
          ) : null}
        </div>
      </Card>
    );
  }
  if (state.dismissed) return null;

  const remaining = state.total - state.completed;

  return (
    <Card className="mb-4 overflow-hidden">
      <div className="grid-noise flex items-start justify-between gap-4 border-b border-line/70 px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-ember-500/30 bg-ember-500/10 text-ember-400">
            <Rocket className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-[14px] font-semibold text-ink">{t('Getting started')}</h2>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-slate-500">
              {remaining === 0
                ? 'Every step is complete. This checklist stays out of the way from here.'
                : `${state.completed} of ${state.total} steps done — each one is checked against what this gateway has actually stored. None of them is required to use the dashboard.`}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="font-mono text-[12px] text-slate-500">
            {state.completed}/{state.total}
          </span>
          <button
            onClick={() => void onDismiss()}
            className="rounded-lg p-1 text-slate-500 transition-colors hover:bg-ink/5 hover:text-ink"
            aria-label={t('Close')+' · '+t('Checklist')}
            title={t('Close')+' · '+t('Checklist')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="px-5 pt-3">
        <ProgressBar value={state.completed / state.total} tone={remaining === 0 ? 'success' : 'accent'} />
      </div>

      <ol className="divide-y divide-line/50">
        {state.steps.map((step) => {
          const copy = CHECKLIST_COPY[step.id];
          const detail = step.done
            ? step.id === 'administrator'
              ? state.username
                ? `Signed in as ${state.username}`
                : 'Account exists'
              : step.id === 'provider'
                ? `${step.count} provider${step.count === 1 ? '' : 's'}${step.at ? ` · connection verified ${relativeTime(step.at)}` : ''}`
                : step.id === 'models'
                  ? `${step.count} model${step.count === 1 ? '' : 's'} discovered`
                  : step.id === 'route'
                    ? `${step.count} route${step.count === 1 ? '' : 's'} defined`
                    : step.id === 'client'
                      ? `${step.count} client key${step.count === 1 ? '' : 's'} issued`
                      : `${step.count} successful request${step.count === 1 ? '' : 's'}${step.at ? ` · last ${relativeTime(step.at)}` : ''}`
            : step.note;

          return (
            <li key={step.id} className="flex items-start gap-3 px-5 py-3">
              <span className="mt-0.5 shrink-0">
                {step.done ? (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-mint-500/15 text-mint-400">
                    <Check className="h-3 w-3" />
                  </span>
                ) : (
                  <Circle className={cn('h-5 w-5', step.note ? 'text-amber-400' : 'text-slate-600')} strokeWidth={1.5} />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className={cn('text-[13px]', step.done ? 'text-slate-400' : 'text-slate-200')}>{copy.title}</div>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-600">{step.done ? detail : copy.description}</p>
                {!step.done && detail ? <p className="mt-1 text-[11.5px] leading-relaxed text-amber-400">{detail}</p> : null}
              </div>
              {!step.done ? (
                <Link to={copy.to} className="shrink-0">
                  <Button size="sm" variant="secondary">
                    {copy.action}
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Button>
                </Link>
              ) : null}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
