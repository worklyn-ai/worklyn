import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Settings as a grouped list: one bordered block of rows, each the same height, so a long
 * setting never stretches its neighbours. A row shows what it is and its current state; the
 * setting itself opens in a side panel.
 */
export function SettingsList({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div
      role="list"
      aria-label={label}
      className="divide-y overflow-hidden rounded-2xl border bg-card"
    >
      {children}
    </div>
  );
}

export function SettingsRow({
  icon,
  title,
  description,
  status,
  onOpen,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  /** Its current state, on the right. */
  status?: ReactNode;
  /** Opens its panel; the whole row is the button. */
  onOpen?: () => void;
  /** A control in the row itself (e.g. a switch), instead of a panel. */
  action?: ReactNode;
}) {
  const body = (
    <>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-4">
        <span className="shrink-0 text-sm font-medium sm:w-40">{title}</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground sm:text-sm">
          {description}
        </span>
      </span>
      {status && (
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {status}
        </span>
      )}
    </>
  );
  const row = 'flex w-full items-center gap-3 px-4 py-3 text-left';
  if (onOpen) {
    return (
      <div role="listitem">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={onOpen}
          className={cn(
            row,
            'group transition-colors outline-none hover:bg-accent/40 focus-visible:bg-accent/40',
          )}
        >
          {body}
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </button>
      </div>
    );
  }
  return (
    <div role="listitem" className={row}>
      {body}
      {action}
    </div>
  );
}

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
