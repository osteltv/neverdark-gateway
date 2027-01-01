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
  title: string;
  description: string;
  /** Where the operator configures it after leaving the guided setup. */
  to: string;
  action: string;
}

export const CHECKLIST_COPY: Record<OnboardingStepId, ChecklistCopy> = {
  administrator: {
    title: 'Create the administrator account',
    description: 'The only account this gateway has. It is never seeded, so first run claims it.',
    to: '/settings',
    action: 'Security',
  },
  provider: {
    title: 'Connect a provider',
    description: 'Add a provider key, or point the gateway at a local OpenAI-compatible server, and test the connection.',
    to: '/providers',
    action: 'Open providers',
  },
  models: {
    title: 'Discover its models',
    description: 'The gateway asks the provider what it serves. Prices stay unknown until you set them.',
    to: '/providers',
    action: 'Refresh models',
  },
  route: {
    title: 'Create a route',
    description: 'An alias like “fast” lets a client name one route while the gateway chooses the provider.',
    to: '/routes',
    action: 'Create a route',
  },
  client: {
    title: 'Register a client',
    description: 'Any application that can send an authenticated request is a client. Give it a key so its traffic is attributed to it.',
    to: '/clients',
    action: 'Open clients',
  },
  request: {
    title: 'Send the first request',
    description: 'One completion from the playground proves the whole path: key, route, provider, answer.',
    to: '/playground',
    action: 'Open playground',
  },
};

export const CHECKLIST_IDS = Object.keys(CHECKLIST_COPY) as OnboardingStepId[];
