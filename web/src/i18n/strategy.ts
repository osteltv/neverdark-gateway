import { locale, t } from './index.ts';

export const strategies = ['priority', 'cheapest', 'fastest', 'balanced', 'auto'] as const;
export type Strategy = (typeof strategies)[number];

export function strategyLabel(id: string) {
  switch (id) {
    case 'auto': return t('Auto-route');
    case 'priority': return t('Targets') + ' · 1 → 2 → 3';
    case 'cheapest': return t('Lowest combined token price');
    case 'fastest': return t('Lowest latency');
    case 'balanced': return t('Balance');
    default: return id;
  }
}

export function strategyHint(id: Strategy) {
  switch (id) {
    case 'auto': return [t('Verified'), '$0', t('Latency'), t('Success rate'), t('On failure, try the next target.')].join(' · ');
    case 'priority': return t('On failure, try the next target.');
    case 'cheapest': return [t('Cost'), t('Input'), t('Output')].join(' · ');
    case 'fastest': return t('Latency') + ' · ' + new Intl.RelativeTimeFormat(locale).format(-7, 'day') + ' → ' + new Intl.RelativeTimeFormat(locale, {numeric:'auto'}).format(0, 'day');
    case 'balanced': return [t('Cost'), t('Latency'), t('Success rate')].join(' · ');
  }
}
