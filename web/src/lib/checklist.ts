import type { Message } from '../i18n/messages.ts';
import type { OnboardingStepId } from './types.ts';

/**
 * The six items of the dashboard setup checklist, in one place.
 *
 * The checklist, the guided setup and its closing summary all describe the same
 * steps, so they read their copy from here. The five configuration items are the
 * optional screens of the guided setup; the administrator account is the one
 * thing that already exists before it opens.
 */
export interface ChecklistCopy {
  title: Message;
  description: Message;
  /** Where the operator configures it after leaving the guided setup. */
  to: string;
  action: Message;
}

export const CHECKLIST_COPY: Record<OnboardingStepId, ChecklistCopy> = {
  administrator: {
    title: "Create your administrator account",
    description: "One local administrator. No default password.",
    to: '/settings',
    action: "Security and access",
  },
  provider: {
    title: "Add a provider",
    description: "Add a provider key or local server, then test the connection.",
    to: '/providers',
    action: "Providers",
  },
  models: {
    title: "Models",
    description: "Discover models. Prices stay unknown until configured.",
    to: '/providers',
    action: "Providers",
  },
  route: {
    title: "Create route",
    description: "Use an alias to route requests to selected models.",
    to: '/routes',
    action: "Routes",
  },
  client: {
    title: "AI client",
    description: "Issue a separate key to track each client's usage.",
    to: '/clients',
    action: "Clients",
  },
  request: {
    title: "First request",
    description: "Test the route in the Playground. Provider charges may apply.",
    to: '/playground',
    action: "Playground",
  },
};

export const CHECKLIST_IDS = Object.keys(CHECKLIST_COPY) as OnboardingStepId[];
