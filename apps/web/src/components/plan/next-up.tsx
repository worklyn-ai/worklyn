import { ProjectName } from '@/components/projects/project-mark';
import { motion } from 'motion/react';
import { Link } from 'react-router';
import type { RequestSummary } from '@worklyn/shared';
import { ClientMark } from '@/components/requests/request-people';
import { RequestStatusBadge } from '@/components/requests/request-status';
import { UserAvatar } from '@/components/user-avatar';
import { daysUntil, dueState, shortDay, type DueTone } from '@/lib/due';
import { howFar, timeUsed } from '@/lib/plan';
import { cn } from '@/lib/utils';

const RING: Record<DueTone, string> = {
  late: 'stroke-destructive',
  soon: 'stroke-ember',
  calm: 'stroke-foreground/55',
};
const R = 34;
const ROUND = 2 * Math.PI * R;

/** The days left, in a ring that fills as the time goes. */
function Countdown({ r, today }: { r: RequestSummary; today: string }) {
  const tone = dueState(r, today)!.tone;
  const days = daysUntil(r.dueOn!, today);
  return (
    <span className="relative grid size-20 shrink-0 place-items-center" aria-hidden>
      <svg viewBox="0 0 80 80" className="absolute inset-0 -rotate-90" fill="none">
        <circle cx="40" cy="40" r={R} className="stroke-foreground/10" strokeWidth="4" />
        <motion.circle
          cx="40"
          cy="40"
          r={R}
          className={RING[tone]}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={ROUND}
          initial={{ strokeDashoffset: ROUND }}
          // A little is always there, so the ring reads as one that fills.
          animate={{ strokeDashoffset: ROUND * (1 - Math.max(0.03, timeUsed(r, today))) }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      <span className="flex flex-col items-center leading-none">
        <span className="text-2xl font-semibold tracking-tight tabular-nums">{Math.abs(days)}</span>
        <span className="mt-1 text-[10px] text-muted-foreground">
          {Math.abs(days) === 1 ? 'day' : 'days'}
        </span>
      </span>
    </span>
  );
}

/** The nearest deadlines, what is late first. */
export function NextUp({ items, today }: { items: RequestSummary[]; today: string }) {
  return (
    <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
      {items.map((r, i) => {
        const state = dueState(r, today)!;
        const who = r.handler ?? r.by;
        return (
          <motion.li
            key={r.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: i * 0.06 }}
            // Three don't fit in two columns.
            className={cn('min-w-0', i === 2 && 'md:hidden lg:block')}
          >
            <Link
              to={`/requests/${r.id}`}
              className="flex h-full flex-col gap-4 rounded-2xl border bg-card p-5 outline-none transition-colors hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <span className="flex items-center gap-4">
                <Countdown r={r} today={today} />
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      'block text-xs font-medium',
                      state.tone === 'late' ? 'text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {state.text}
                  </span>
                  <span className="mt-1 line-clamp-2 leading-snug font-medium">{r.title}</span>
                </span>
              </span>
              <span className="h-1 overflow-hidden rounded-full bg-foreground/10" aria-hidden>
                <motion.span
                  className="block h-full origin-left rounded-full bg-foreground/60"
                  style={{ width: `${howFar(r) * 100}%` }}
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.8, delay: 0.15 + i * 0.06 }}
                />
              </span>
              <span className="mt-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                {who && (
                  <UserAvatar name={who.name} url={who.avatarUrl} className="size-5 text-[9px]" />
                )}
                <span className="truncate">
                  {shortDay(r.dueOn!)} · <ProjectName id={r.projectId} name={r.projectName} />
                </span>
                <ClientMark r={r} />
                <span className="ml-auto shrink-0 whitespace-nowrap">
                  <RequestStatusBadge status={r.status} checking={r.checking} />
                </span>
              </span>
            </Link>
          </motion.li>
        );
      })}
    </ul>
  );
}
