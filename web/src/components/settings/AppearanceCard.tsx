import { t } from '../../i18n/index.ts';
import { Language } from '../../i18n/Language.tsx';
import { Palette } from 'lucide-react';
import { Card, CardHeader } from '../ui.tsx';
import { ThemeChoice } from '../ThemeChoice.tsx';

export function AppearanceCard() {
  return (
    <Card>
      <CardHeader
        title={t('Appearance')}
        subtitle="Applied immediately, on every screen, and remembered in this browser."
        action={<Palette className="h-4 w-4 text-slate-600" />}
      />
      <div className="space-y-3 px-5 py-4">
        <Language />
        <ThemeChoice />
        <p className="text-[12px] leading-relaxed text-slate-500">
          Dark stays the default. System follows your operating system's light or dark setting and keeps following it while this
          page is open.
        </p>
      </div>
    </Card>
  );
}
