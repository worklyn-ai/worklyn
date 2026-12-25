import { motion } from 'motion/react';
import type { TaskStatus } from '@worklyn/shared';
import { cn } from '@/lib/utils';

export const TASK_STATUS_META: Record<
  TaskStatus,
  { label: string; className: string; dot: string }
> = {
  pending: {
    label: 'Waiting',
    className: 'text-muted-foreground',
    dot: 'bg-muted-foreground/40',
  },
  merged: { label: 'Merged', className: 'border-success/40 text-success', dot: 'bg-success' },
  merge_conflict: {
    label: 'Merge conflict',
    className: 'border-destructive/40 text-destructive',
    dot: 'bg-destructive',
  },
  ready: { label: 'Queued', className: 'text-muted-foreground', dot: 'bg-muted-foreground/60' },
  running: { label: 'Running', className: 'border-running/40 text-running', dot: 'bg-running' },
  review: { label: 'Needs review', className: 'border-warning/40 text-warning', dot: 'bg-warning' },
  accepted: { label: 'Accepted', className: 'border-success/40 text-success', dot: 'bg-success' },
  failed: {
    label: 'Failed',
    className: 'border-destructive/40 text-destructive',
    dot: 'bg-destructive',
  },
  cancelled: {
    label: 'Cancelled',
    className: 'text-muted-foreground',
    dot: 'bg-muted-foreground/60',
  },
};

export function TaskStatusBadge({ status, className }: { status: TaskStatus; className?: string }) {
  const meta = TASK_STATUS_META[status];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap',
        meta.className,
        className,
      )}
    >
      <span className="relative flex h-1.5 w-1.5">
        {status === 'running' && (
          <motion.span
            className={cn('absolute inset-0 rounded-full', meta.dot)}
            animate={{ scale: [1, 2.4], opacity: [0.7, 0] }}
            transition={{ duration: 1.4, repeat: Infinity }}
          />
        )}
        <span className={cn('relative h-1.5 w-1.5 rounded-full', meta.dot)} />
      </span>
      {meta.label}
    </span>
  );
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

/** Relative time ("5m ago") with the exact local date and time on hover. */
export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  const date = new Date(iso);
  const exact = Number.isNaN(date.getTime()) ? undefined : date.toLocaleString();
  return (
    <time dateTime={iso} title={exact} className={className}>
      {timeAgo(iso)}
    </time>
  );
}
