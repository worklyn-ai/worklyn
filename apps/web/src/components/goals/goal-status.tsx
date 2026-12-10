import { motion } from 'motion/react';
import type { GoalStatus } from '@worklyn/shared';
import { cn } from '@/lib/utils';

const META: Record<GoalStatus, { label: string; className: string; dot: string; live?: boolean }> =
  {
    planning: {
      label: 'Planning',
      className: 'border-primary/30 text-primary',
      dot: 'bg-primary',
      live: true,
    },
    awaiting_approval: {
      label: 'Plan ready for review',
      className: 'border-warning/40 text-warning',
      dot: 'bg-warning',
    },
    planning_failed: {
      label: 'Planning failed',
      className: 'border-destructive/40 text-destructive',
      dot: 'bg-destructive',
    },
    running: {
      label: 'In progress',
      className: 'border-primary/30 text-primary',
      dot: 'bg-primary',
      live: true,
    },
    completed: {
      label: 'Ready to ship',
      className: 'border-success/40 text-success',
      dot: 'bg-success',
    },
    shipped: {
      label: 'Shipped',
      className: 'border-success/40 text-success',
      dot: 'bg-success',
    },
  };

export function GoalStatusBadge({ status }: { status: GoalStatus }) {
  const m = META[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium',
        m.className,
      )}
    >
      <span className="relative flex h-1.5 w-1.5">
        {m.live && (
          <motion.span
            className={cn('absolute inset-0 rounded-full', m.dot)}
            animate={{ scale: [1, 2.4], opacity: [0.7, 0] }}
            transition={{ duration: 1.4, repeat: Infinity }}
          />
        )}
        <span className={cn('relative h-1.5 w-1.5 rounded-full', m.dot)} />
      </span>
      {m.label}
    </span>
  );
}

export function ProgressBar({ merged, total }: { merged: number; total: number }) {
  const pct = total ? (merged / total) * 100 : 0;
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
      <motion.div
        className="h-full rounded-full bg-gradient-to-r from-primary to-ember"
        initial={{ width: 0 }}
        animate={{ width: `${pct}%` }}
        transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
      />
    </div>
  );
}
