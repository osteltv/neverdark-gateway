import { formatMs } from '../lib/format.ts';
import { MessageError } from '../i18n/messages.ts';
import { t, locale, type Message } from '../i18n/index.ts';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Check, Copy, Loader2, X } from 'lucide-react';

export function cn(...values: (string | false | null | undefined)[]): string {
  return values.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------ buttons */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
type ButtonSize = 'sm' | 'md';

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    'bg-ember-500 text-[#1a0d03] hover:bg-ember-400 shadow-[0_8px_24px_-12px_rgba(255,138,61,0.9)] font-semibold',
  secondary: 'bg-panel-3 text-slate-100 border border-line hover:border-slate-600 hover:bg-panel-3',
  ghost: 'text-slate-300 hover:text-ink hover:bg-ink/5',
  danger: 'bg-rose-500/10 text-rose-400 border border-rose-500/30 hover:bg-rose-500/20',
  subtle: 'bg-ink/5 text-slate-200 hover:bg-ink/10',
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-[12.5px] gap-1.5 rounded-lg',
  md: 'h-10 px-4 text-sm gap-2 rounded-xl',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  loading,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean }) {
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap transition-all duration-150',
        'disabled:opacity-45 disabled:pointer-events-none select-none',
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------- cards */

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn('rounded-2xl border border-line bg-panel/80 panel-glow backdrop-blur-sm', className)}>
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  subtitle,
  action,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex items-start justify-between gap-4 border-b border-line/70 px-5 py-4', className)}>
      <div className="min-w-0">
        <h2 className="text-[13px] font-semibold uppercase tracking-[0.14em] text-slate-400">{title}</h2>
        {subtitle ? <p className="mt-1 text-[13px] leading-relaxed text-slate-500">{subtitle}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------- inputs */

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn('block', className)}>
      {label ? <span className="mb-1.5 block text-[12.5px] font-medium text-slate-300">{label}</span> : null}
      {children}
      {error ? (
        <span className="mt-1.5 block text-[12px] text-rose-400">{error}</span>
      ) : hint ? (
        <span className="mt-1.5 block text-[12px] leading-relaxed text-slate-500">{hint}</span>
      ) : null}
    </label>
  );
}

const inputBase =
  'w-full rounded-xl border border-line bg-sunken px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 transition-colors focus:border-ember-500/60 focus:outline-none focus:ring-2 focus:ring-ember-500/15 disabled:opacity-50';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(inputBase, 'h-10', className)} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(inputBase, 'min-h-[88px] resize-y leading-relaxed', className)} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...props} className={cn(inputBase, 'h-10 appearance-none bg-sunken pr-8', className)}>
      {children}
    </select>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ?? 'Toggle'}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors',
        checked ? 'border-ember-500/60 bg-ember-500/80' : 'border-line bg-panel-3',
        disabled && 'opacity-50',
      )}
    >
      <span
        className={cn(
          'ml-0.5 inline-block h-4 w-4 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-4' : 'translate-x-0',
        )}
      />
    </button>
  );
}

/* ------------------------------------------------------------------- badges */

type Tone = 'neutral' | 'success' | 'danger' | 'warning' | 'accent' | 'iris';

const toneClasses: Record<Tone, string> = {
  neutral: 'border-line bg-ink/5 text-slate-300',
  success: 'border-mint-500/30 bg-mint-500/10 text-mint-400',
  danger: 'border-rose-500/30 bg-rose-500/10 text-rose-400',
  warning: 'border-amber-400/30 bg-amber-400/10 text-amber-400',
  accent: 'border-ember-500/30 bg-ember-500/10 text-ember-400',
  iris: 'border-iris-500/30 bg-iris-500/10 text-iris-400',
};

export function Badge({ children, tone = 'neutral', className }: { children: ReactNode; tone?: Tone; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium tracking-wide',
        toneClasses[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StatusDot({ tone = 'neutral', pulse }: { tone?: Tone; pulse?: boolean }) {
  const colors: Record<Tone, string> = {
    neutral: 'bg-slate-500',
    success: 'bg-mint-400',
    danger: 'bg-rose-400',
    warning: 'bg-amber-400',
    accent: 'bg-ember-500',
    iris: 'bg-iris-400',
  };
  return <span className={cn('inline-block h-1.5 w-1.5 rounded-full', colors[tone], pulse && 'animate-soft-pulse')} />;
}

/* ------------------------------------------------------------------ overlays */

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto scrim p-4 pt-[8vh] backdrop-blur-sm">
      <div className={cn('w-full animate-rise rounded-2xl border border-line bg-panel shadow-2xl', width)}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
            {description ? <p className="mt-1 text-[13px] leading-relaxed text-slate-500">{description}</p> : null}
          </div>
          <button
            onClick={onClose}
            aria-label={t('Close')}
            title={t('Close')}
            className="rounded-lg p-1 text-slate-500 transition-colors hover:bg-ink/5 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer ? <div className="flex justify-end gap-2 border-t border-line px-5 py-3.5">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end scrim backdrop-blur-sm" onClick={onClose}>
      <div
        className="h-full w-full max-w-xl animate-rise overflow-y-auto border-l border-line bg-panel"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-panel/95 px-5 py-4 backdrop-blur">
          <div className="text-[15px] font-semibold text-ink">{title}</div>
          <button onClick={onClose} aria-label={t('Close')} title={t('Close')} className="rounded-lg p-1 text-slate-500 hover:bg-ink/5 hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 py-5">{children}</div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- small parts */

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon ? (
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-panel-2 text-slate-500">
          {icon}
        </div>
      ) : null}
      <p className="text-sm font-medium text-slate-200">{title}</p>
      {description ? <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-slate-500">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-4 w-4 animate-spin text-slate-500', className)} />;
}

export function ProgressBar({ value, tone = 'accent' }: { value: number; tone?: 'accent' | 'danger' | 'success' }) {
  const colors = { accent: 'bg-ember-500', danger: 'bg-rose-500', success: 'bg-mint-400' };
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink/8">
      <div className={cn('h-full rounded-full transition-all', colors[tone])} style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />
    </div>
  );
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }, [value]);
  return (
    <Button variant="subtle" size="sm" onClick={copy} className="shrink-0">
      {copied ? <Check className="h-3.5 w-3.5 text-mint-400" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? t('Copied') : label === 'Copy' ? t('Copy') : label}
    </Button>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="inline-flex rounded-xl border border-line bg-sunken p-1">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          onClick={() => onChange(tab.id)}
          className={cn(
            'rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors',
            value === tab.id ? 'bg-panel-3 text-ink shadow-sm' : 'text-slate-500 hover:text-slate-200',
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-line bg-ink/5 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-400">{children}</kbd>
  );
}

/* ------------------------------------------------------------------- toasts */

type ToastTone = 'success' | 'error' | 'info';
type ToastMessage = {
  subject?:Message;
  message:Message;
  cause?:unknown;
  name?:string;
  count?:number;
  countLabel?:Message;
  latency?:number;
  note?:Message;
  disabled?:string[];
};

function NotificationText({notice}: {notice:ToastMessage}) {
  const detail=notice.cause instanceof Error ? notice.cause.message : notice.cause;
  return <>
    {notice.name && <><bdi>{notice.name}</bdi> · </>}
    {notice.subject && <>{t(notice.subject)} · </>}
    {t(notice.message)}
    {notice.count!=null && <div>{notice.countLabel && <>{t(notice.countLabel)} · </>}{new Intl.NumberFormat(locale).format(notice.count)}</div>}
    {notice.latency!=null && <> · {formatMs(notice.latency)}</>}
    {notice.note && <div>{t(notice.note)}</div>}
    {!!notice.disabled?.length && <div>{t('Disabled')} · <bdi>{new Intl.ListFormat(locale).format(notice.disabled)}</bdi></div>}
    {typeof detail==='string' && detail && <div dir="auto" className="mt-1 break-words">{notice.cause instanceof MessageError ? t(notice.cause.key) : detail}</div>}
  </>;
}
interface Toast {
  id: number;
  message: ToastMessage;
  tone: ToastTone;
}

const ToastContext = createContext<{ push: (message: ToastMessage, tone?: ToastTone) => void }>({ push: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const push = useCallback((message: ToastMessage, tone: ToastTone = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, message, tone }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 4200);
  }, []);

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-5 end-5 z-[60] flex w-[calc(100%-2.5rem)] max-w-sm flex-col gap-2 break-words">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className={cn(
              'pointer-events-auto animate-rise rounded-xl border px-4 py-3 text-[13px] shadow-2xl backdrop-blur',
              toast.tone === 'error'
                ? 'border-rose-500/40 bg-panel text-rose-400'
                : toast.tone === 'success'
                  ? 'border-mint-500/40 bg-panel text-mint-400'
                  : 'border-line bg-panel-2/95 text-slate-200',
            )}
          >
            <NotificationText notice={toast.message} />
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
