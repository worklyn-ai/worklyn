import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { InfoTip } from '@/components/ui/info-tip';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/** One bordered block of rows, each the same height, with an optional heading above it. */
export function SettingsList({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="flex flex-col gap-2">
      {label && <h3 className="px-1 text-xs font-medium text-muted-foreground">{label}</h3>}
      <div
        role="list"
        {...(label && { 'aria-label': label })}
        className="divide-y overflow-hidden rounded-2xl border bg-card"
      >
        {children}
      </div>
    </div>
  );
}

/** Something in a list that opens: what it is, and its current state on the right. */
export function SettingsRow({
  icon,
  title,
  status,
  onOpen,
}: {
  icon: ReactNode;
  title: string;
  status?: ReactNode;
  onOpen: () => void;
}) {
  return (
    <div role="listitem">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={onOpen}
        className="group flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
      >
        {icon}
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
        {status && <span className="shrink-0 text-xs text-muted-foreground">{status}</span>}
        <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" />
      </button>
    </div>
  );
}

/** A switch with its name, one short line at most, and the rest behind an ⓘ. */
export function ToggleRow({
  title,
  note,
  info,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  /** What someone must know before switching it. */
  note?: ReactNode;
  info?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div role="listitem" className="flex items-center gap-3 px-3.5 py-3">
      <div className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-sm font-medium">
          {title}
          {info && <InfoTip about={title}>{info}</InfoTip>}
        </span>
        {note && <span className="mt-0.5 block text-xs text-muted-foreground">{note}</span>}
      </div>
      <Switch aria-label={title} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/** Pick one of a few, each with a short line under it. */
export function ChoiceList<T extends string>({
  label,
  options,
  value,
  disabled,
  onPick,
}: {
  label: string;
  options: readonly { value: T; label: string; hint: string }[];
  value: T | undefined;
  disabled?: boolean;
  onPick: (option: { value: T; label: string }) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => value !== o.value && onPick(o)}
          className={cn(
            'flex flex-col gap-0.5 rounded-xl border p-3 text-left transition-colors disabled:cursor-default',
            value === o.value ? 'border-foreground/40 bg-accent/40' : 'enabled:hover:bg-accent/30',
          )}
        >
          <span className="text-sm font-medium">{o.label}</span>
          <span className="text-xs text-muted-foreground">{o.hint}</span>
        </button>
      ))}
    </div>
  );
}

/** One setting's own page (D198): its name, one line, and what it holds. */
export function SettingsPane({
  title,
  description,
  info,
  docs,
  action,
  children,
}: {
  title: string;
  description?: ReactNode;
  info?: ReactNode;
  /** Its page in the docs, behind the ⓘ. */
  docs?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <Link
          to="/settings"
          className="-ml-1.5 mb-1 inline-flex w-fit items-center gap-0.5 py-1 pr-2 text-sm text-muted-foreground hover:text-foreground lg:hidden"
        >
          <ChevronLeft className="size-4" />
          Settings
        </Link>
        <div className="flex min-h-8 items-center justify-between gap-4">
          <h2 className="flex items-center gap-1.5 text-xl font-semibold tracking-tight">
            {title}
            {info && (
              <InfoTip about={title} {...(docs && { docs })}>
                {info}
              </InfoTip>
            )}
          </h2>
          {action}
        </div>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </header>
      {children}
    </section>
  );
}

export const OwnersOnly = () => (
  <p className="text-xs text-muted-foreground">Only workspace owners can change this.</p>
);

/** A small status dot and label. */
export function RowStatus({
  tone = 'muted',
  children,
}: {
  tone?: 'muted' | 'success' | 'danger';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5',
        tone === 'success' && 'text-success',
        tone === 'danger' && 'text-destructive',
      )}
    >
      {tone !== 'muted' && (
        <span
          className={cn(
            'h-1.5 w-1.5 rounded-full',
            tone === 'success' ? 'bg-success' : 'bg-destructive',
          )}
        />
      )}
      {children}
    </span>
  );
}
