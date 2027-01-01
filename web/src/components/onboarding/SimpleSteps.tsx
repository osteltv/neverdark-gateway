import { t, metric } from '../../i18n/index.ts';
import { Link } from 'react-router-dom';
import { CheckCircle2, CircleAlert, KeyRound, Lock, Server, ShieldCheck, Waypoints, Zap } from 'lucide-react';
import { Badge, cn } from '../ui.tsx';
import { relativeTime } from '../../lib/format.ts';
import { CHECKLIST_COPY } from '../../lib/checklist.ts';
import { evidenceFor, WIZARD_STEPS, type WizardData } from './shared.tsx';
import type { OnboardingStepId } from '../../lib/types.ts';

export function StepWelcome({ data }: { data: WizardData }) {
  // The list below is derived from the screens the wizard actually has, so the
  // copy can never describe a different number of steps than the operator walks
  // through — and it names them the way the dashboard checklist does.
  const configSteps = WIZARD_STEPS.filter((step) => step.optional);
  const features = [
    { icon: Waypoints, title: t('Routing'), body: t('Use an alias to route requests to selected models.') },
    { icon: Server, title: t('Providers'), body: t('Add a provider key or local server, then test the connection.') },
    { icon: ShieldCheck, title: t('Usage and limits'), body: t('Limited keys require known prices and enough credit for the full context of every fallback target.') },
  ];

  return (
    <div>
      <p className="max-w-2xl text-[14px] leading-relaxed text-slate-300">
        {t('Your apps use Neverdark Gateway to send requests to models you choose. Provider keys stay encrypted on this device.')}
      </p>

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        {features.map((feature) => (
          <div key={feature.title} className="rounded-xl border border-line bg-sunken/60 px-3.5 py-3">
            <feature.icon className="h-4 w-4 text-ember-400" />
            <div className="mt-2 text-[12.5px] font-medium text-slate-200">{feature.title}</div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">{feature.body}</p>
          </div>
        ))}
      </div>

      <div className="mt-5 rounded-xl border border-line bg-panel-2/50 px-4 py-3.5">
        <div className="text-[12px] font-medium text-slate-300">
          {metric('optional', configSteps.length)}
        </div>
        <ol className="mt-2 space-y-1 text-[12px] leading-relaxed text-slate-500">
          {configSteps.map((step, position) => (
            <li key={step.id}>
              <span className="text-slate-300">{position + 1}.</span> {t(CHECKLIST_COPY[step.id as OnboardingStepId].title)} —{' '}
              {t(CHECKLIST_COPY[step.id as OnboardingStepId].description)}
            </li>
          ))}
        </ol>
        <p className="mt-2.5 text-[11.5px] leading-relaxed text-slate-600">
          {t('Optional. You can resume from Overview.')}
          {data.onboarding.username && <> · {t('Administrator')} · <bdi>{data.onboarding.username}</bdi></>}
        </p>
      </div>
    </div>
  );
}

export function StepAdministrator({ data }: { data: WizardData }) {
  const step = evidenceFor(data, 'administrator');
  const username = data.onboarding.username ?? t('Administrator');

  return (
    <div>
      <div className="flex items-start gap-3 rounded-xl border border-mint-500/25 bg-mint-500/[0.06] px-4 py-3.5">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-mint-500/30 bg-mint-500/10 text-mint-400">
          <Lock className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-ink">{t('Administrator')} · <bdi>{username}</bdi></div>
          <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
            {step?.done ? t('Signed in.') : t('Create your administrator account')}
          </p>
        </div>
        <Badge tone={step?.done ? 'success' : 'warning'} className="ml-auto shrink-0">
          {step?.done ? t('Done') : t('Unavailable')}
        </Badge>
      </div>

      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-sunken/60 px-3.5 py-3">
          <dt className="text-[11px] uppercase tracking-[0.14em] text-slate-500">{t('Username')}</dt>
          <dd className="mt-1 font-mono text-[12.5px] text-slate-200">{username}</dd>
        </div>
        <div className="rounded-xl border border-line bg-sunken/60 px-3.5 py-3">
          <dt className="text-[11px] uppercase tracking-[0.14em] text-slate-500">{t('Administrator')}</dt>
          <dd className="mt-1 font-mono text-[12.5px] text-slate-200">
            {metric('Administrator', step?.count ?? 0)} · {t('One local administrator. No default password.')}
          </dd>
        </div>
      </dl>

      <p className="mt-4 text-[12px] leading-relaxed text-slate-500">
        {t('Update password')} · {t('Settings')} → {t('Security and access')}
      </p>
    </div>
  );
}

function summaryRow({
  icon: Icon,
  label,
  value,
  done,
}: {
  icon: typeof Server;
  label: string;
  value: string;
  done: boolean;
}) {
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <span className={cn('mt-0.5 shrink-0', done ? 'text-mint-400' : 'text-slate-600')}>
        {done ? <CheckCircle2 className="h-4 w-4" /> : <CircleAlert className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[12.5px] text-slate-200">
          <Icon className="h-3.5 w-3.5 text-slate-500" />
          {label}
        </div>
        <div className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500">{value}</div>
      </div>
    </div>
  );
}

export function StepComplete({ data }: { data: WizardData }) {
  const providerStep = evidenceFor(data, 'provider');
  const modelStep = evidenceFor(data, 'models');
  const routeStep = evidenceFor(data, 'route');
  const clientStep = evidenceFor(data, 'client');
  const requestStep = evidenceFor(data, 'request');
  const unpriced = data.models.filter((model) => !model.priced).length;
  const verified = data.providers.filter((provider) => provider.enabled && provider.lastTestOk === true).length;
  const remaining = data.onboarding.steps.filter((step) => !step.done);

  return (
    <div>
      <p className="max-w-2xl text-[13.5px] leading-relaxed text-slate-400">
        {metric('Done', data.onboarding.total - remaining.length)} / {data.onboarding.total}
        {remaining.length > 0 && <> · {t('Optional. You can resume from Overview.')}</>}
      </p>

      <div className="mt-4 divide-y divide-line/60 rounded-xl border border-line bg-sunken/40">
        {summaryRow({
          icon: Lock,
          label: t('Administrator'),
          value: data.onboarding.username ? `${data.onboarding.username} — the only administrator` : 'no administrator account',
          done: Boolean(evidenceFor(data, 'administrator')?.done),
        })}
        {summaryRow({
          icon: Server,
          label: t('Providers'),
          value: providerStep?.done ? metric('Enabled',providerStep.count)+' · '+metric('Verified',verified) : t('No providers connected'),
          done: Boolean(providerStep?.done),
        })}
        {summaryRow({
          icon: Zap,
          label: t('Models'),
          value: modelStep?.done ? metric('Models',modelStep.count)+' · '+metric('Price unknown',unpriced) : t('No models discovered'),
          done: Boolean(modelStep?.done),
        })}
        {summaryRow({
          icon: Waypoints,
          label: t('Routes'),
          value: routeStep?.done ? data.routes.map((route) => route.alias).join(', ') || metric('Routes',routeStep.count) : t('No routes yet'),
          done: Boolean(routeStep?.done),
        })}
        {summaryRow({
          icon: KeyRound,
          label: t('API keys'),
          value: metric('API keys',clientStep?.count ?? 0),
          done: Boolean(clientStep?.done),
        })}
        {summaryRow({
          icon: ShieldCheck,
          label: t('Requests'),
          value: metric('Successful requests',requestStep?.count ?? 0)+(requestStep?.at ? ' · '+t('Last request')+' · '+relativeTime(requestStep.at) : ''),
          done: Boolean(requestStep?.done),
        })}
      </div>

      {data.onboarding.wizard.skipped.length > 0 ? (
        <div className="mt-4 rounded-xl border border-line bg-panel-2/50 px-4 py-3">
          <div className="text-[12px] font-medium text-slate-300">{t('Skipped for now')}</div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">
            {WIZARD_STEPS.filter(step => data.onboarding.wizard.skipped.includes(step.id)).map(step => t(step.title)).join(' · ')}
          </p>
        </div>
      ) : null}

      {remaining.length > 0 ? (
        <div className="mt-4 rounded-xl border border-line bg-panel-2/50 px-4 py-3">
          <div className="text-[12px] font-medium text-slate-300">{t('Checklist')}</div>
          <ul className="mt-1.5 space-y-1 text-[11.5px] leading-relaxed text-slate-500">
            {remaining.map((step) => (
              <li key={step.id} className="flex items-start gap-1.5">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-600" />
                <span>
                  <span className="text-slate-300">{t(CHECKLIST_COPY[step.id as OnboardingStepId].title)}</span>
                  {step.note ? ` — ${step.note}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="mt-4 text-[11.5px] leading-relaxed text-slate-600">
        {t('Optional. You can resume from Overview.')} <Link to="/providers" className="text-slate-400 underline decoration-line hover:text-ember-400">{t('Providers')}</Link>,{' '}
        <Link to="/routes" className="text-slate-400 underline decoration-line hover:text-ember-400">{t('Routes')}</Link>,{' '}
        <Link to="/clients" className="text-slate-400 underline decoration-line hover:text-ember-400">{t('Clients')}</Link>,{' '}
        <Link to="/playground" className="text-slate-400 underline decoration-line hover:text-ember-400">{t('Playground')}</Link>
      </p>
    </div>
  );
}
