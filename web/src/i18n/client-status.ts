import type { ClientStatus } from '../lib/types.ts';
import { t } from './index.ts';

export function clientStatus(status: ClientStatus) {
  switch (status) {
    case 'tested': return t('Automated tests') + ' · ' + t('Succeeded');
    case 'documented': return t('Documentation only');
    case 'contract': return 'Neverdark Gateway API · ' + t('Automated tests');
    case 'unverified': return t('Not verified');
  }
}
