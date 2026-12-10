import { motion } from 'motion/react';
import { Link } from 'react-router';
import type { TaskStatus } from '@worklyn/shared';
import { AnimatedNumber } from '@/components/effects/animated-number';
import { useTaskCounts } from '@/lib/queries';
import { cn } from '@/lib/utils';

const GROUPS: {
  key: string;
  label: string;
  statuses: TaskStatus[];
  dot: string;
  live?: boolean;
}[] = [
  {
    key: 'running',
    label: 'Running',
    statuses: ['running', 'ready'],
    dot: 'bg-primary',
    live: true,
  },
  { key: 'review', label: 'Needs review', statuses: ['review'], dot: 'bg-warning' },
  {
    key: 'blocked',
    label: 'Blocked',
    statuses: ['failed', 'merge_conflict'],
    dot: 'bg-destructive',
  },
  { key: 'done', label: 'Done', statuses: ['merged', 'accepted'], dot: 'bg-success' },
];

/** Live task counters for the sidebar (work tasks only). */
export function StatusCounters() {
  // Counts only (D84): the sidebar never loads the task list itself.
  const counts = useTaskCounts().data ?? {};

  return (
    <div>
      <div className="px-3 pb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
        Status
      </div>
      <ul className="flex flex-col">
        {GROUPS.map((g) => {
          const count = g.statuses.reduce((n, s) => n + (counts[s] ?? 0), 0);
          return (
            <li key={g.label}>
              <Link
                to={`/tasks?status=${g.key}`}
                className="flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                <span className="relative flex h-2 w-2">
                  {g.live && count > 0 && (
                    <motion.span
                      className={cn('absolute inset-0 rounded-full', g.dot)}
                      animate={{ scale: [1, 2.4], opacity: [0.7, 0] }}
                      transition={{ duration: 1.4, repeat: Infinity }}
                    />
                  )}
                  <span
                    className={cn(
                      'relative h-2 w-2 rounded-full',
                      g.dot,
                      count === 0 && 'opacity-40',
                    )}
                  />
                </span>
                <span className="flex-1">{g.label}</span>
                <span className={cn('font-mono text-xs', count > 0 && 'text-foreground')}>
                  <AnimatedNumber value={count} />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
