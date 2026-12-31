import { Link } from 'react-router-dom';
import { CheckCircle2, CircleAlert, KeyRound, Lock, Server, ShieldCheck, Waypoints, Zap } from 'lucide-react';
import { Badge, cn } from '../ui.tsx';
import { relativeTime } from '../../lib/format.ts';
import { evidenceFor, type WizardData } from './shared.tsx';
import type { WizardStepId } from '../../lib/types.ts';

const SKIPPED_LABEL: Record<WizardStepId, string> = {
  welcome: 'the welcome screen',
  administrator: 'the administrator step',
  provider: 'provider setup',
  models: 'model discovery',
  route: 'routing',
  client: 'client setup',
  request: 'the first request',
  complete: 'the completion screen',
};

export function StepWelcome({ data }: { data: WizardData }) {
  const features = [
    {
      icon: Waypoints,
      title: 'One endpoint for every client',
      body: 'Coding agents, SDKs and editors point at this gateway instead of holding provider keys themselves.',
    },
    {
      icon: Server,
      title: 'Providers behind stable aliases',
      body: 'Each route names the models that serve it, so a client asks for “fast” and the gateway picks the provider.',
    },
    {
      icon: ShieldCheck,
      title: 'Every call accounted for',
      body: 'Requests, failures, tokens and estimated spend are recorded locally — nothing leaves this machine except the calls you make.',
    },
  ];

  return (
    <div>
      <p className="max-w-2xl text-[14px] leading-relaxed text-slate-300">
        Neverdark Gateway sits between the AI clients you use and the providers that answer them. It holds the provider keys, routes each request to a
        model you chose, and records what happened — all on this computer.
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
        <div className="text-[12px] font-medium text-slate-300">This setup takes five short steps</div>
        <ol className="mt-2 space-y-1 text-[12px] leading-relaxed text-slate-500">
          <li>
            <span className="text-slate-300">1.</span> Connect a provider, or a local OpenAI-compatible server such as Ollama.
          </li>
          <li>
            <span className="text-slate-300">2.</span> Discover the models it actually serves and see what their pricing looks like.
          </li>
          <li>
            <span className="text-slate-300">3.</span> Create a route: one alias your clients can name.
          </li>
          <li>
            <span className="text-slate-300">4.</span> Issue a gateway key to the client you use.
          </li>
          <li>
            <span className="text-slate-300">5.</span> Send a real request through the gateway and see the answer.
          </li>
        </ol>
        <p className="mt-2.5 text-[11.5px] leading-relaxed text-slate-600">
          Any step can be left for later. Nothing is marked done here unless this gateway holds the configuration behind it
          {data.onboarding.username ? `, and the account you signed in with — ${data.onboarding.username} — is the administrator this setup runs as` : ''}.
        </p>
      </div>
    </div>
  );
}

export function StepAdministrator({ data }: { data: WizardData }) {
  const step = evidenceFor(data, 'administrator');
  const username = data.onboarding.username ?? 'administrator';

  return (
    <div>
      <div className="flex items-start gap-3 rounded-xl border border-mint-500/25 bg-mint-500/[0.06] px-4 py-3.5">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-mint-500/30 bg-mint-500/10 text-mint-400">
          <Lock className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-ink">Signed in as {username}</div>
          <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
            {step?.done
              ? 'This is the administrator account you created when you claimed this gateway. Setup runs as that account and does not create another one.'
              : 'The gateway has no administrator account yet. Create one from the sign-in screen, then return here.'}
          </p>
        </div>
        <Badge tone={step?.done ? 'success' : 'warning'} className="ml-auto shrink-0">
          {step?.done ? 'exists' : 'missing'}
        </Badge>
      </div>

      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-sunken/60 px-3.5 py-3">
          <dt className="text-[11px] uppercase tracking-[0.14em] text-slate-500">Account</dt>
          <dd className="mt-1 font-mono text-[12.5px] text-slate-200">{username}</dd>
        </div>
        <div className="rounded-xl border border-line bg-sunken/60 px-3.5 py-3">
          <dt className="text-[11px] uppercase tracking-[0.14em] text-slate-500">Administrators</dt>
          <dd className="mt-1 font-mono text-[12.5px] text-slate-200">
            {step?.count ?? 0} of 1 <span className="font-sans text-slate-600">— never seeded, never duplicated</span>
          </dd>
        </div>
      </dl>

      <p className="mt-4 text-[12px] leading-relaxed text-slate-500">
        The password can be changed later in <span className="text-slate-300">Settings → Security</span>. There is exactly one administrator in this
        gateway, so this step needs no action from you.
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
        {remaining.length === 0
          ? 'Every setup step is backed by configuration this gateway holds. It is ready to serve requests.'
          : `${data.onboarding.total - remaining.length} of ${data.onboarding.total} setup steps are backed by stored configuration. The rest can be finished from the dashboard.`}
      </p>

      <div className="mt-4 divide-y divide-line/60 rounded-xl border border-line bg-sunken/40">
        {summaryRow({
          icon: Lock,
          label: 'Administrator',
          value: data.onboarding.username ? `${data.onboarding.username} — the only administrator` : 'no administrator account',
          done: Boolean(evidenceFor(data, 'administrator')?.done),
        })}
        {summaryRow({
          icon: Server,
          label: 'Providers',
          value: providerStep?.done
            ? `${providerStep.count} enabled${verified > 0 ? ` · ${verified} verified by a connection test` : ' · not yet verified by a connection test'}`
            : 'none connected',
          done: Boolean(providerStep?.done),
        })}
        {summaryRow({
          icon: Zap,
          label: 'Models',
          value: modelStep?.done
            ? `${modelStep.count} discovered${unpriced > 0 ? ` · ${unpriced} without a price (cost unknown, not zero)` : ' · all priced'}`
            : 'nothing discovered yet',
          done: Boolean(modelStep?.done),
        })}
        {summaryRow({
          icon: Waypoints,
          label: 'Routes',
          value: routeStep?.done ? data.routes.map((route) => route.alias).join(', ') || `${routeStep.count} defined` : 'no alias defined',
          done: Boolean(routeStep?.done),
        })}
        {summaryRow({
          icon: KeyRound,
          label: 'Client keys',
          value: clientStep?.done ? `${clientStep.count} client key${clientStep.count === 1 ? '' : 's'} issued` : 'no client has a key yet',
          done: Boolean(clientStep?.done),
        })}
        {summaryRow({
          icon: ShieldCheck,
          label: 'Requests',
          value: requestStep?.done
            ? `${requestStep.count} successful request${requestStep.count === 1 ? '' : 's'}${requestStep.at ? ` · last ${relativeTime(requestStep.at)}` : ''}`
            : 'no successful request recorded',
          done: Boolean(requestStep?.done),
        })}
      </div>

      {data.onboarding.wizard.skipped.length > 0 ? (
        <div className="mt-4 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-4 py-3">
          <div className="text-[12px] font-medium text-amber-400">Left for later</div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-slate-400">
            You skipped{' '}
            {data.onboarding.wizard.skipped.map((id) => SKIPPED_LABEL[id]).join(', ')}
            . Skipped steps are not counted as done — the dashboard checklist keeps showing them until the configuration exists.
          </p>
        </div>
      ) : null}

      {remaining.length > 0 ? (
        <div className="mt-4 rounded-xl border border-line bg-panel-2/50 px-4 py-3">
          <div className="text-[12px] font-medium text-slate-300">Still to do</div>
          <ul className="mt-1.5 space-y-1 text-[11.5px] leading-relaxed text-slate-500">
            {remaining.map((step) => (
              <li key={step.id} className="flex items-start gap-1.5">
                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-600" />
                <span>
                  <span className="text-slate-300">
                    {{
                      administrator: 'Administrator account',
                      provider: 'A provider',
                      models: 'Model discovery',
                      route: 'A route',
                      client: 'A client key',
                      request: 'The first request',
                    }[step.id] ?? step.id}
                  </span>
                  {step.note ? ` — ${step.note}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="mt-4 text-[11.5px] leading-relaxed text-slate-600">
        The dashboard keeps the six-step checklist as ongoing setup progress, and each screen — <Link to="/providers" className="text-slate-400 underline decoration-line hover:text-ember-400">Providers</Link>,{' '}
        <Link to="/routes" className="text-slate-400 underline decoration-line hover:text-ember-400">Routes</Link>,{' '}
        <Link to="/clients" className="text-slate-400 underline decoration-line hover:text-ember-400">Clients</Link>,{' '}
        <Link to="/playground" className="text-slate-400 underline decoration-line hover:text-ember-400">Playground</Link> — remains available.
      </p>
    </div>
  );
}
