import { t, locale, type Message } from '../../i18n/index.ts';
import type { ComponentType, ReactNode } from 'react';
import { Activity, Database, Gauge, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { cn } from '../ui.tsx';

/**
 * The five settings categories, in the order they appear.
 *
 * Each entry carries the wording shown in the navigation and the one-line
 * description printed above its controls, so the two never drift apart.
 */
export type SettingsCategoryId = 'general' | 'security' | 'privacy' | 'usage' | 'system';

export interface SettingsCategory {
  id: SettingsCategoryId;
  label: Message;
  /** Short line used in the navigation. */
  blurb: Message[];
  /** Full sentence printed above the category's controls. */
  description: Message[];
  icon: ComponentType<{ className?: string }>;
}

export const SETTINGS_CATEGORIES: SettingsCategory[] = [
  {
    id: 'general',
    label: 'General',
    blurb: ['Appearance', 'Uptime'],
    description: ['Appearance', 'Base URL', 'Connections', 'Uptime'],
    icon: SlidersHorizontal,
  },
  {
    id: 'security',
    label: 'Security and access',
    blurb: ['Password', 'Active sessions'],
    description: ['Administrator', 'Password', 'Session duration', 'Active sessions'],
    icon: ShieldCheck,
  },
  {
    id: 'privacy',
    label: 'Privacy and data',
    blurb: ['Logs', 'Retention', 'Backups'],
    description: ['Record requests', 'Retention', 'Scheduled backups', 'Restore on next start'],
    icon: Database,
  },
  {
    id: 'usage',
    label: 'Usage and limits',
    blurb: ['Default budget for a new key'],
    description: ['API keys', 'Default budget for a new key', 'Usage and limits'],
    icon: Gauge,
  },
  {
    id: 'system',
    label: 'System and diagnostics',
    blurb: ['Status', 'Errors', 'Version and updates'],
    description: ['Uptime', 'Provider health', 'Errors', 'Diagnostics', 'Version and updates'],
    icon: Activity,
  },
];

export const DEFAULT_SETTINGS_CATEGORY: SettingsCategoryId = 'general';

/** Resolve a URL value to a real category; anything unrecognised falls back to the default. */
export function isSettingsCategory(value: string | null): value is SettingsCategoryId {
  return SETTINGS_CATEGORIES.some((category) => category.id === value);
}

/**
 * Category navigation.
 *
 * A vertical list on desktop and a horizontally scrollable row of the same
 * controls on narrow widths, so the active category stays visible and reachable
 * without a separate mobile-only menu to maintain.
 */
export function SettingsNav({
  active,
  onSelect,
}: {
  active: SettingsCategoryId;
  onSelect: (id: SettingsCategoryId) => void;
}) {
  return (
    <nav aria-label="Settings categories" className="lg:w-[236px] lg:shrink-0">
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:mx-0 lg:sticky lg:top-4 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:px-0 lg:pb-0">
        {SETTINGS_CATEGORIES.map((category) => {
          const selected = category.id === active;
          return (
            <button
              key={category.id}
              type="button"
              onClick={() => onSelect(category.id)}
              aria-current={selected ? 'true' : undefined}
              className={cn(
                'group flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors lg:w-full lg:shrink lg:items-start lg:gap-2.5 lg:border-0 lg:px-3 lg:py-2',
                selected
                  ? 'border-ember-500/40 bg-ember-500/10 text-ink lg:bg-panel-3 lg:text-ink'
                  : 'border-line text-slate-400 hover:bg-ink/5 hover:text-slate-200 lg:border-0 lg:hover:bg-ink/5',
              )}
            >
              <category.icon
                className={cn('h-4 w-4 shrink-0 lg:mt-0.5', selected ? 'text-ember-400' : 'text-slate-600 group-hover:text-slate-500')}
              />
              <span className="min-w-0">
                <span className="block whitespace-nowrap text-[12.5px] font-medium lg:whitespace-normal lg:text-[13px]">{t(category.label)}</span>
                <span className="mt-0.5 hidden text-[11.5px] leading-snug text-slate-600 lg:block">{category.blurb.map(t).join(' · ')}</span>
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * One category's panel: a heading that names the active category, its
 * description, then the existing cards stacked in a single column.
 *
 * Hidden categories stay mounted — that is what keeps unsaved input in a field
 * the operator has not saved yet when they switch away and back.
 */
export function SettingsSection({
  category,
  active,
  children,
}: {
  category: SettingsCategory;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <section
      id={`settings-${category.id}`}
      aria-labelledby={`settings-${category.id}-heading`}
      hidden={!active}
      className={active ? 'space-y-4' : 'hidden'}
    >
      <div>
        <h2 id={`settings-${category.id}-heading`} className="text-[15px] font-semibold tracking-tight text-ink">
          {t(category.label)}
        </h2>
        <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-slate-500">{new Intl.ListFormat(locale).format(category.description.map(t))}</p>
      </div>
      {children}
    </section>
  );
}
