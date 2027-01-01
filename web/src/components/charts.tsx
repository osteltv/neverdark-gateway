import { locale, t } from '../i18n/index.ts';
import { useId, useMemo, useState } from 'react';
import { cn } from './ui.tsx';

export interface ChartPoint {
  label: string;
  value: number;
  secondary?: number;
  meta?: string;
}

function buildPath(values: number[], max: number, width: number, height: number, close: boolean): string {
  if (values.length === 0) return '';
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const y = (value: number) => height - (max <= 0 ? 0 : (value / max) * height);
  const points = values.map((value, index) => `${(index * step).toFixed(2)},${y(value).toFixed(2)}`);
  if (!close) return `M${points.join(' L')}`;
  return `M0,${height} L${points.join(' L')} L${width},${height} Z`;
}

export function AreaChart({
  points,
  height = 190,
  primaryLabel = 'requests',
  secondaryLabel,
  valueFormatter = (value: number) => value.toLocaleString(locale),
}: {
  points: ChartPoint[];
  height?: number;
  primaryLabel?: string;
  secondaryLabel?: string;
  valueFormatter?: (value: number) => string;
}) {
  const gradientId = useId().replace(/:/g, '');
  const [hover, setHover] = useState<number | null>(null);

  const max = useMemo(() => {
    const values = points.flatMap((point) => [point.value, point.secondary ?? 0]);
    return Math.max(1, ...values) * 1.15;
  }, [points]);

  const values = points.map((point) => point.value);
  const secondary = points.map((point) => point.secondary ?? 0);
  const hasSecondary = points.some((point) => (point.secondary ?? 0) > 0);
  const active = hover !== null ? points[hover] : null;

  if (points.length === 0) {
    return <div className="flex h-[190px] items-center justify-center text-[13px] text-slate-600">{t('No traffic in this period')}</div>;
  }

  return (
    <div className="relative" style={{ height }}>
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
        {[0, 1, 2, 3].map((line) => (
          <div key={line} className="h-px w-full bg-ink/[0.045]" />
        ))}
      </div>

      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full overflow-visible"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const ratio = (event.clientX - rect.left) / rect.width;
          const index = Math.round(ratio * (points.length - 1));
          setHover(Math.min(points.length - 1, Math.max(0, index)));
        }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: 'var(--color-ember-500)' }} stopOpacity="0.34" />
            <stop offset="100%" style={{ stopColor: 'var(--color-ember-500)' }} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={buildPath(values, max, 100, 100, true)} fill={`url(#${gradientId})`} />
        <path
          d={buildPath(values, max, 100, 100, false)}
          fill="none"
          className="stroke-ember-500"
          strokeWidth={1.6}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {hasSecondary ? (
          <path
            d={buildPath(secondary, max, 100, 100, false)}
            fill="none"
            className="stroke-rose-400"
            strokeWidth={1.3}
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        ) : null}
        {hover !== null ? (
          <line
            x1={(hover / Math.max(1, points.length - 1)) * 100}
            x2={(hover / Math.max(1, points.length - 1)) * 100}
            y1="0"
            y2="100"
            style={{ stroke: 'var(--color-line)' }}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
      </svg>

      {active ? (
        <div
          className="pointer-events-none absolute top-1 z-10 min-w-[130px] -translate-x-1/2 rounded-lg border border-line bg-panel-2/95 px-2.5 py-2 text-[11.5px] shadow-xl"
          style={{ left: `${(hover! / Math.max(1, points.length - 1)) * 100}%` }}
        >
          <div className="mb-1 font-medium text-slate-300">{active.label}</div>
          <div className="flex items-center justify-between gap-3 text-ember-400">
            <span>{primaryLabel}</span>
            <span className="font-mono">{valueFormatter(active.value)}</span>
          </div>
          {hasSecondary ? (
            <div className="mt-0.5 flex items-center justify-between gap-3 text-rose-400">
              <span>{secondaryLabel ?? t('Errors')}</span>
              <span className="font-mono">{valueFormatter(active.secondary ?? 0)}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="pointer-events-none absolute inset-x-0 -bottom-6 flex justify-between text-[10.5px] text-slate-600">
        <span>{points[0]?.label}</span>
        <span>{points[Math.floor(points.length / 2)]?.label}</span>
        <span>{points[points.length - 1]?.label}</span>
      </div>
    </div>
  );
}

export function Sparkline({ values, tone = '#ff8a3d', height = 34 }: { values: number[]; tone?: string; height?: number }) {
  const max = Math.max(1, ...values);
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="w-full" style={{ height }}>
      <path
        d={buildPath(values, max, 100, 100, false)}
        fill="none"
        stroke={tone}
        strokeWidth={1.8}
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function BarList({
  items,
  valueFormatter = (value: number) => value.toLocaleString(locale),
}: {
  items: { label: string; sublabel?: string; value: number; tone?: string }[];
  valueFormatter?: (value: number) => string;
}) {
  const max = Math.max(1, ...items.map((item) => item.value));
  if (items.length === 0) {
    return <p className="px-5 py-8 text-center text-[13px] text-slate-600">{t('Nothing to rank yet.')}</p>;
  }
  return (
    <div className="space-y-3">
      {items.map((item) => (
        <div key={`${item.label}-${item.sublabel ?? ''}`} className="group">
          <div className="mb-1 flex items-baseline justify-between gap-3 text-[12.5px]">
            <span className="truncate text-slate-300">
              {item.label}
              {item.sublabel ? <span className="ml-1.5 text-slate-600">{item.sublabel}</span> : null}
            </span>
            <span className="shrink-0 font-mono text-slate-400">{valueFormatter(item.value)}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-ink/5">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{ width: `${Math.max(2, (item.value / max) * 100)}%`, background: item.tone ?? '#ff8a3d' }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function StatTile({
  label,
  value,
  hint,
  tone = 'default',
  icon,
  className,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'accent' | 'danger' | 'success';
  icon?: React.ReactNode;
  className?: string;
}) {
  const valueTone = {
    default: 'text-ink',
    accent: 'text-ember-400',
    danger: 'text-rose-400',
    success: 'text-mint-400',
  }[tone];
  return (
    <div className={cn('rounded-2xl border border-line bg-panel/80 px-5 py-4 panel-glow', className)}>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">{label}</span>
        {icon ? <span className="text-slate-600">{icon}</span> : null}
      </div>
      <div className={cn('mt-2 font-mono text-[26px] font-medium leading-none tracking-tight', valueTone)}>{value}</div>
      {hint ? <div className="mt-2 text-[12px] text-slate-500">{hint}</div> : null}
    </div>
  );
}
