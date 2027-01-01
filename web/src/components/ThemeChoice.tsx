import { t } from '../i18n/index.ts';
import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from './ui.tsx';
import { useTheme, type ThemePreference } from '../lib/theme.tsx';

const OPTIONS: { id: ThemePreference; label: 'Light' | 'Dark' | 'System'; icon: typeof Sun }[] = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor },
];

/**
 * Appearance selection. It applies immediately — the theme is a CSS variable
 * switch, not a second UI — and is remembered in this browser.
 */
export function ThemeChoice() {
  const { preference, resolved, setPreference } = useTheme();

  return (
    <div role="radiogroup" aria-label={t('Appearance')} className="grid gap-2 sm:grid-cols-3">
      {OPTIONS.map((option) => {
        const active = preference === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setPreference(option.id)}
            className={cn(
              'flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-start transition-colors',
              active ? 'border-ember-500/60 bg-ember-500/10' : 'border-line bg-sunken hover:border-slate-600',
            )}
          >
            <option.icon className={cn('h-4 w-4 shrink-0', active ? 'text-ember-400' : 'text-slate-500')} />
            <span className="min-w-0">
              <span className={cn('block text-[13px]', active ? 'text-slate-100' : 'text-slate-300')}>{t(option.label)}</span>
              <span className="block break-words text-[11px] text-slate-500">
                {option.id === 'system' ? t('Follows your system')+' · '+t(resolved==='light'?'Light':'Dark') : option.id === 'light' ? t('Light background') : t('Original theme')}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
