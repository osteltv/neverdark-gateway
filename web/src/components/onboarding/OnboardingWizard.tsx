import { t, label as localLabel } from '../../i18n/index.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronLeft, Circle, MinusCircle, Sparkles } from 'lucide-react';
import { Mark } from '../Shell.tsx';
import { Badge, Button, Card, ProgressBar, Spinner, cn, useToast } from '../ui.tsx';
import { get, patch } from '../../lib/api.ts';
import type { GatewayClient, GatewayRoute, Model, OnboardingState, Provider, SettingsValues, WizardStepId } from '../../lib/types.ts';
import { WIZARD_STEPS, isSkipped, stepDone, stepIndex, type StepProps, type WizardData } from './shared.tsx';
import { StepWelcome, StepAdministrator, StepComplete } from './SimpleSteps.tsx';
import { StepProvider } from './StepProvider.tsx';
import { StepModels } from './StepModels.tsx';
import { StepRoute } from './StepRoute.tsx';
import { StepClient } from './StepClient.tsx';
import { StepRequest } from './StepRequest.tsx';

interface SavedProgress {
  step: WizardStepId;
  skipped: WizardStepId[];
  completedAt: number | null;
  dismissedAt: number | null;
}

function progressOf(state: OnboardingState): SavedProgress {
  return {
    step: state.wizard.step,
    skipped: state.wizard.skipped,
    completedAt: state.wizard.completedAt,
    dismissedAt: state.wizard.dismissedAt,
  };
}

/**
 * The guided first-run setup.
 *
 * Every screen drives the gateway's existing endpoints, and every tick comes
 * from the records those endpoints create — the same evidence the dashboard
 * checklist reads. The only state this wizard stores is the operator's own
 * progress (which screen, what was deferred, whether it was finished), so
 * leaving and restarting resumes exactly where it stopped without ever
 * claiming an unfinished step is done.
 */
export function OnboardingWizard() {
  const [data, setData] = useState<WizardData | null>(null);
  const [progress, setProgress] = useState<SavedProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const initialised = useRef(false);
  const navigate = useNavigate();
  const toast = useToast();
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [onboarding, providerRes, routeRes, clientRes, settingsRes] = await Promise.all([
      get<OnboardingState>('/api/system/onboarding'),
      get<{ providers: Provider[] }>('/api/providers'),
      get<{ routes: GatewayRoute[] }>('/api/routes'),
      get<{ clients: GatewayClient[] }>('/api/clients'),
      get<{ settings: SettingsValues }>('/api/system/settings'),
    ]);
    const modelLists = await Promise.all(
      providerRes.providers.map((provider) =>
        get<{ models: Model[] }>(`/api/providers/${provider.id}/models`)
          .then((result) => result.models)
          .catch(() => [] as Model[]),
      ),
    );
    setData({
      onboarding,
      providers: providerRes.providers,
      models: modelLists.flat(),
      routes: routeRes.routes,
      clients: clientRes.clients,
      baseUrl: settingsRes.settings.baseUrl,
    });
    return onboarding;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const onboarding = await refresh();
      // The saved screen wins on the first load only: a refresh after an action
      // must not move the operator away from the screen they are on.
      if (!initialised.current) {
        setProgress(progressOf(onboarding));
        initialised.current = true;
      } else {
        setProgress((current) => (current ? { ...progressOf(onboarding), step: current.step } : progressOf(onboarding)));
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The gateway API did not answer.');
    } finally {
      setLoading(false);
    }
  }, [refresh]);

  useEffect(() => {
    void load();
  }, [load]);

  const persist = useCallback(
    async (next: SavedProgress): Promise<boolean> => {
      if (savingRef.current) return false;
      savingRef.current = true;
      setSaving(true);
      setSaveError(null);
      try {
        const result = await patch<{ settings: SettingsValues }>('/api/system/settings', { onboardingWizard: next });
        const saved = result.settings.onboardingWizard;
        if (saved.step !== next.step || saved.dismissedAt !== next.dismissedAt || saved.completedAt !== next.completedAt ||
            saved.skipped.join(',') !== next.skipped.join(',')) throw new Error('The gateway did not confirm this step.');
        setProgress(saved);
        // A failed read after a confirmed write is not a failed save.
        await refresh().catch(() => toast.push('Progress saved. Could not refresh the checklist.', 'error'));
        return true;
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : 'Could not save setup progress');
        return false;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [refresh, toast],
  );

  const current = progress?.step ?? 'welcome';
  const index = stepIndex(current);
  const done = data ? stepDone(data, current) : false;
  const optional = WIZARD_STEPS[index]?.optional ?? false;
  const isFirst = index === 0;
  const isLast = index === WIZARD_STEPS.length - 1;

  const goTo = useCallback(
    async (id: WizardStepId) => {
      if (!progress) return;
      await persist({ ...progress, step: id });
    },
    [persist, progress],
  );

  /**
   * Moving on from a configuration screen without configuring it is the same
   * thing as deferring it: it is recorded as left for later, never as done, and
   * nothing is created on the operator's behalf.
   */
  const goNext = useCallback(() => {
    if (!progress) return;
    const next = WIZARD_STEPS[index + 1];
    if (!next) return;
    const defer = optional && !done && !progress.skipped.includes(current);
    void persist(defer ? { ...progress, step: next.id, skipped: [...progress.skipped, current] } : { ...progress, step: next.id });
  }, [current, done, index, optional, persist, progress]);

  const goBack = useCallback(() => {
    const previous = WIZARD_STEPS[index - 1];
    if (previous) void goTo(previous.id);
  }, [goTo, index]);

  const skip = useCallback(async () => {
    if (!progress) return;
    const next = WIZARD_STEPS[index + 1];
    if (!next) return;
    await persist({
      ...progress,
      step: next.id,
      skipped: progress.skipped.includes(current) ? progress.skipped : [...progress.skipped, current],
    });
  }, [current, index, persist, progress]);

  const leave = useCallback(async () => {
    if (!progress || !(await persist({ ...progress, dismissedAt: Date.now() }))) return;
    navigate('/');
  }, [navigate, persist, progress]);

  const finish = useCallback(async () => {
    if (!progress) return;
    const saved = await persist({ ...progress, step: 'complete', completedAt: Date.now(), dismissedAt: null });
    if (saved) navigate('/');
  }, [navigate, persist, progress]);

  const stepProps: StepProps | null = useMemo(
    () =>
      data
        ? {
            data,
            refresh: async () => {
              await refresh();
            },
            goNext,
          }
        : null,
    [data, refresh, goNext],
  );

  const body = (() => {
    if (!stepProps) return null;
    switch (current) {
      case 'welcome':
        return <StepWelcome data={stepProps.data} />;
      case 'administrator':
        return <StepAdministrator data={stepProps.data} />;
      case 'provider':
        return <StepProvider {...stepProps} />;
      case 'models':
        return <StepModels {...stepProps} />;
      case 'route':
        return <StepRoute {...stepProps} />;
      case 'client':
        return <StepClient {...stepProps} />;
      case 'request':
        return <StepRequest {...stepProps} />;
      case 'complete':
        return <StepComplete data={stepProps.data} />;
      default:
        return null;
    }
  })();

  const meta = WIZARD_STEPS[index];

  return (
    <div className="min-h-screen bg-void">
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-line bg-void/90 px-4 backdrop-blur sm:px-6">
        <Mark />
        <div className="flex items-center gap-3">
          <span className="hidden font-mono text-[11.5px] text-slate-500 sm:inline">
            Step {index + 1} of {WIZARD_STEPS.length}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void leave()}
            loading={saving}
            title="Close the guided setup and open the dashboard. You can resume it from the Overview."
          >
            {isLast ? 'Exit setup' : "I'll do this later"}
          </Button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-[1120px] px-4 py-6 sm:px-6 lg:py-9">
        <div className="lg:grid lg:grid-cols-[248px_minmax(0,1fr)] lg:gap-7">
          <nav aria-label="Setup steps" className="mb-5 lg:mb-0 lg:sticky lg:top-[4.5rem] lg:self-start">
            <div className="mb-3 lg:hidden">
              <div className="mb-2 flex items-center justify-between text-[11.5px] text-slate-500">
                <span className="text-slate-300">{meta && localLabel(meta.title)}</span>
                <span className="font-mono">
                  {index + 1}/{WIZARD_STEPS.length}
                </span>
              </div>
              <ProgressBar value={(index + 1) / WIZARD_STEPS.length} />
            </div>
            <ol className="hidden space-y-0.5 lg:block">
              {WIZARD_STEPS.map((step, position) => {
                const state = position === index ? 'current' : data && stepDone(data, step.id) ? 'done' : data && isSkipped(data, step.id) ? 'skipped' : 'pending';
                return (
                  <li key={step.id}>
                    <button
                      disabled={saving || !progress}
                      onClick={() => void goTo(step.id)}
                      className={cn(
                        'group flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                        state === 'current' ? 'bg-ink/[0.06]' : 'hover:bg-ink/[0.03]',
                      )}
                    >
                      <span className="mt-0.5 shrink-0">
                        {state === 'done' ? (
                          <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-mint-500/15 text-mint-400">
                            <Check className="h-2.5 w-2.5" />
                          </span>
                        ) : state === 'skipped' ? (
                          <MinusCircle className="h-[18px] w-[18px] text-slate-600" strokeWidth={1.6} />
                        ) : state === 'current' ? (
                          <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full border border-ember-500/60 bg-ember-500/15 font-mono text-[9.5px] text-ember-400">
                            {position + 1}
                          </span>
                        ) : (
                          <Circle className="h-[18px] w-[18px] text-slate-700" strokeWidth={1.6} />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span
                          className={cn(
                            'block truncate text-[12.5px]',
                            state === 'current' ? 'text-ink' : state === 'done' ? 'text-slate-400' : 'text-slate-500',
                          )}
                        >
                          {localLabel(step.title)}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-slate-600">
                          {state === 'skipped' ? 'Skipped for now' : step.summary}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <main className="min-w-0">
            <Card className="overflow-hidden">
              <div className="grid-noise flex items-start justify-between gap-4 border-b border-line/70 px-5 py-4 sm:px-6">
                <div className="min-w-0">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ember-400">{t('Guided setup')}</span>
                    {data && !done && optional ? <Badge tone="neutral">{t('optional')}</Badge> : null}
                    {data && done ? (
                      <Badge tone="success">
                        <Check className="h-3 w-3" /> done
                      </Badge>
                    ) : null}
                    {data && isSkipped(data, current) && !done ? <Badge tone="neutral">left for later</Badge> : null}
                  </div>
                  <h1 className="text-[19px] font-semibold tracking-tight text-ink">{meta && localLabel(meta.title)}</h1>
                  <p className="mt-1 text-[13px] leading-relaxed text-slate-500">{meta?.summary}</p>
                </div>
                <div className="hidden shrink-0 items-center gap-1.5 text-[11.5px] text-slate-500 sm:flex">
                  <Sparkles className="h-3.5 w-3.5 text-ember-400" />
                  <span className="font-mono">
                    {data ? `${data.onboarding.completed}/${data.onboarding.total}` : '—'}
                  </span>
                  <span>checklist</span>
                </div>
              </div>

              <div className="px-5 py-5 sm:px-6">
                {loading && !data ? (
                  <div className="flex h-52 items-center justify-center">
                    <Spinner />
                  </div>
                ) : error ? (
                  <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-[12.5px] text-rose-400">
                    {error} <Button size="sm" onClick={() => void load()} loading={loading}>{t('Retry')}</Button>
                  </div>
                ) : (
                  body
                )}
                {saveError && (
                  <p role="alert" className="mt-3 rounded-lg bg-rose-500/10 p-3 text-sm text-rose-400">
                    {saveError} Your entries are still here. Try the same action again.
                  </p>
                )}
                {data && optional && !done ? (
                  <p className="mt-4 rounded-lg border border-line bg-panel-2/50 px-3 py-2 text-[11.5px] leading-relaxed text-slate-500">
                    This step is optional. Nothing is created until you do it, and leaving it for later is not an error — the dashboard checklist
                    keeps tracking it until you configure it.
                  </p>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-line/70 bg-panel-2/40 px-5 py-3.5 sm:px-6">
                <Button variant="ghost" size="sm" onClick={goBack} disabled={saving || isFirst || !data} className="gap-1">
                  <ChevronLeft className="h-3.5 w-3.5" />
                  {t('Back')}
                </Button>
                <div className="flex items-center gap-2">
                  {!isLast && data && optional && !done ? (
                    <Button variant="secondary" size="sm" onClick={() => void skip()} loading={saving}>
                      {t('Skip for now')}
                    </Button>
                  ) : null}
                  {isLast ? (
                    <Button variant="primary" onClick={() => void finish()} loading={saving} disabled={!data}>
                      Finish onboarding
                    </Button>
                  ) : isFirst ? (
                    <Button variant="primary" onClick={goNext} disabled={!data} loading={saving}>
                      {t('Begin setup')}
                    </Button>
                  ) : (
                    <Button variant="primary" onClick={goNext} disabled={!data} loading={saving}>
                      {t('Continue')}
                    </Button>
                  )}
                </div>
              </div>
            </Card>

            <p className="mt-3 px-1 text-[11.5px] leading-relaxed text-slate-600">
              Progress is stored in this gateway, so leaving setup and reopening the application returns to the same screen. A step is only ticked
              when the gateway holds the configuration behind it — the same evidence the dashboard checklist uses.
            </p>
          </main>
        </div>
      </div>
    </div>
  );
}
