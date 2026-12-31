import type { GatewayClient, GatewayRoute, Model, OnboardingState, OnboardingStep, Provider, WizardStepId } from '../../lib/types.ts';

/** Everything the wizard screens read, loaded once and refreshed after each action. */
export interface WizardData {
  onboarding: OnboardingState;
  providers: Provider[];
  models: Model[];
  routes: GatewayRoute[];
  clients: GatewayClient[];
  /** The address a client should be pointed at, from the operator's settings. */
  baseUrl: string;
}

export interface StepProps {
  data: WizardData;
  /** Re-read the gateway's own records after an action changed them. */
  refresh: () => Promise<void>;
  /** Move to the next screen, saving progress. */
  goNext: () => void;
}

export interface WizardStepMeta {
  id: WizardStepId;
  title: string;
  summary: string;
  /**
   * A configuration step the operator may defer. Leaving one is recorded as a
   * skip — never as completion.
   */
  optional: boolean;
}

export const WIZARD_STEPS: WizardStepMeta[] = [
  { id: 'welcome', title: 'Welcome', summary: 'What this gateway is for', optional: false },
  { id: 'administrator', title: 'Administrator', summary: 'The account you already created', optional: false },
  { id: 'provider', title: 'Provider', summary: 'An AI provider or local endpoint', optional: true },
  { id: 'models', title: 'Models', summary: 'What the provider actually serves', optional: true },
  { id: 'route', title: 'Routing', summary: 'The first model alias', optional: true },
  { id: 'client', title: 'AI client', summary: 'A key and how to connect', optional: true },
  { id: 'request', title: 'First request', summary: 'A real completion through the gateway', optional: true },
  { id: 'complete', title: 'Done', summary: 'Summary and dashboard', optional: false },
];

export function stepIndex(id: WizardStepId): number {
  const index = WIZARD_STEPS.findIndex((step) => step.id === id);
  return index === -1 ? 0 : index;
}

/**
 * A step is complete only when the gateway holds the evidence for it: a stored
 * provider, discovered models, a stored route, a key bound to a client, a
 * recorded successful request. The welcome screen is a screen, not a
 * configuration step, and the last one completes when the operator finishes.
 */
export function evidenceFor(data: WizardData, id: WizardStepId): OnboardingStep | null {
  return data.onboarding.steps.find((step) => step.id === id) ?? null;
}

export function stepDone(data: WizardData, id: WizardStepId): boolean {
  if (id === 'welcome') return true;
  if (id === 'complete') return data.onboarding.wizard.completedAt !== null;
  return Boolean(evidenceFor(data, id)?.done);
}

export function isSkipped(data: WizardData, id: WizardStepId): boolean {
  return data.onboarding.wizard.skipped.includes(id);
}

/** Every enabled model with the provider it belongs to, for pickers. */
export function modelChoices(data: WizardData): { providerId: string; providerName: string; modelId: string; label: string }[] {
  return data.providers
    .filter((provider) => provider.enabled)
    .flatMap((provider) =>
      data.models
        .filter((model) => model.providerId === provider.id && model.enabled)
        .map((model) => ({
          providerId: provider.id,
          providerName: provider.name,
          modelId: model.modelId,
          label: `${provider.name} · ${model.modelId}`,
        })),
    );
}

export function priceLabel(model: Model): string {
  return model.priced ? `$${model.inputPrice} in / $${model.outputPrice} out per 1M tokens` : 'No price configured — cost is unknown, not zero';
}
