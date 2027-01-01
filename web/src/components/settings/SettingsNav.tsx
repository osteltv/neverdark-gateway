import { label as localLabel } from '../../i18n/index.ts';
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
  label: string;
  /** Short line used in the navigation. */
  blurb: string;
  /** Full sentence printed above the category's controls. */
  description: string;
  icon: ComponentType<{ className?: string }>;
}

export const SETTINGS_CATEGORIES: SettingsCategory[] = [
  {
    id: 'general',
    label: 'General',
    blurb: 'Appearance and gateway runtime',
    description: 'How the interface looks, where clients reach this instance, and how the gateway process is running.',
    icon: SlidersHorizontal,
  },
  {
    id: 'security',
    label: 'Security and access',
    blurb: 'Password and sessions',
    description: 'The administrator password, how long a signed-in session lasts, and the sessions that are open right now.',
    icon: ShieldCheck,
  },
  {
    id: 'privacy',
    label: 'Privacy and data',
    blurb: 'Logging, retention and backups',
    description: 'What this instance records, how long it keeps it, and the copies of the local database you can take.',
    icon: Database,
  },
  {
    id: 'usage',
    label: 'Usage and limits',
    blurb: 'Budgets for new keys',
    description: 'The spend budget a newly created API key starts with. Per-key budgets live on the API keys screen.',
    icon: Gauge,
  },
  {
    id: 'system',
    label: 'System and diagnostics',
    blurb: 'Health, failures and version',
    description: 'Live runtime information, circuit breakers, recent failures and what this build does and does not implement.',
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
                <span className="block whitespace-nowrap text-[12.5px] font-medium lg:whitespace-normal lg:text-[13px]">{localLabel(category.label)}</span>
                <span className="mt-0.5 hidden text-[11.5px] leading-snug text-slate-600 lg:block">{category.blurb}</span>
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
          {localLabel(category.label)}
        </h2>
        <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-slate-500">{category.description}</p>
      </div>
      {children}
    </section>
  );
}
