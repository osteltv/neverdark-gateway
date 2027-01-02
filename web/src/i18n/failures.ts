import { ApiRequestError } from '../lib/api-error.ts';
import { MessageError, type Message } from './messages.ts';

// Only predefined labels and numeric HTTP status codes are safe for presentation.
// In particular an upstream exception can contain headers, URLs or a response body.
export function failureKey(status?: number | null, code?: string): Message {
  switch (code) {
    case 'credentials_required': return 'Check the key and base URL.';
    case 'provider_in_use': return 'Deletion blocked by routes';
    case 'route_without_targets': return 'Add at least one target.';
    case 'unknown_cost_bound': return 'Limited keys require known prices and enough credit for the full context of every fallback target.';
    case 'budget_exceeded': return 'Budget reached';
  }
  switch (status) {
    case 401:
    case 403: return 'Security and access';
    case 402:
    case 429: return 'Usage and limits';
    case 404:
    case 503: return 'Unavailable';
    case 408:
    case 504: return 'Timed out';
    default: return 'Failed';
  }
}

export function safeFeedback(error: unknown, t: (key: Message) => string): string {
  if (error instanceof MessageError) return t(error.key);
  if (!(error instanceof ApiRequestError)) return '';
  if (error.code === 'workers_empty') return t('No models discovered');
  const upstream = /^workers_discovery_(\d{3})$/.exec(error.code);
  if (upstream) return t(failureKey(Number(upstream[1]))) + ' · HTTP ' + upstream[1];
  // Older admin endpoints return a message without a stable code.
  const message = error.message;
  if (message.startsWith('Provider name must be')) return t('Name') + ' · 2–32 · A–Z a–z 0–9 - _';
  if (message.startsWith('Alias must be')) return t('Alias') + ' · 2–64 · A–Z a–z 0–9 . : - _';
  if (message.startsWith('An alias named ')) return t('Alias already in use.');
  if (message.startsWith('A provider named ')) return t('Provider') + ' · ' + t('Name') + ' · HTTP 409';
  if (message.startsWith('Use an HTTP or HTTPS base URL')) return t('Base URL') + ' · https://host/v1';
  if (message.startsWith('Prices must be') || message.startsWith('Confirm both non-negative')) {
    return [t('Input'), t('Output'), 'USD ≥ 0'].join(' · ');
  }
  if (message === 'Add at least one target.') return t('Add at least one target.');
  if (message === 'Unsupported model endpoint.') return t('Model') + ' · API · ' + t('Unavailable');
  const key = failureKey(error.status, error.code);
  return Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
    ? t(key) + ' · HTTP ' + error.status : t(key);
}
