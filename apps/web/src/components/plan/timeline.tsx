import { useState } from 'react';
import { motion } from 'motion/react';
import { Check } from 'lucide-react';
import { Link } from 'react-router';
import type { RequestSummary } from '@worklyn/shared';
import { STATUS } from '@/components/requests/request-status';
import { UserAvatar } from '@/components/user-avatar';
import { addDays, daysUntil, dueState, formatDay, shortDay } from '@/lib/due';
import { spanIn, WINDOW_DAYS, type Span } from '@/lib/plan';
import { cn } from '@/lib/utils';

const at = (days: number) => `${(days / WINDOW_DAYS) * 100}%`;
/** More than this and the page gets long; the rest is a click away. */
const SHOWN = 12;

function Line({ r, span, i }: { r: RequestSummary; span: Span; i: number }) {
  const done = r.status === 'done';
  const late = span.lateEnd !== null;
  const grow = {
    initial: { scaleX: 0 },
    animate: { scaleX: 1 },
    transition: { duration: 0.6, delay: Math.min(i, 10) * 0.04, ease: [0.22, 1, 0.36, 1] },
  } as const;
  return (
    <>
      {span.end > span.start && (
        <motion.span
          {...grow}
          className={cn(
            'absolute top-1/2 h-7 origin-left -translate-y-1/2 overflow-hidden border bg-muted transition-colors group-hover:border-foreground/25',
            !span.before && 'rounded-l-lg',
            !span.after && 'rounded-r-lg',
            done && 'opacity-60',
          )}
          style={{ left: at(span.start), width: at(span.end - span.start) }}
        >
          {/* How far it is, as a part of its line. */}
          <span
            className="absolute inset-y-0 left-0 bg-foreground/18"
            style={{ width: `${((span.doneEnd - span.start) / (span.end - span.start)) * 100}%` }}
          />
          {done && <Check className="absolute top-1/2 right-1.5 size-3.5 -translate-y-1/2" />}
        </motion.span>
      )}
      {late && (
        <motion.span
          {...grow}
          className="absolute top-1/2 h-0.5 origin-left -translate-y-1/2 rounded-full bg-destructive/60"
          style={{ left: at(span.end), width: at(span.lateEnd! - span.end) }}
        />
      )}
      {/* The deadline, in the logo's own shape. */}
      {!done && !span.after && span.end > 0 && (
        <span
          className={cn(
            'absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[3px] ring-3 ring-card',
            late ? 'bg-destructive' : 'bg-foreground',
          )}
          style={{ left: at(span.end) }}
        />
      )}
    </>
  );
}

/** Every request as a line from the day it was asked to its deadline (D244). */
export function Timeline({
  items,
  from,
  today,
}: {
  items: RequestSummary[];
  from: string;
  today: string;
}) {
  const [all, setAll] = useState(false);
  const lines = items
    .flatMap((r) => {
      const span = spanIn(r, from, today);
      return span ? [{ r, span }] : [];
    })
    .sort((a, b) => a.r.dueOn!.localeCompare(b.r.dueOn!) || a.r.number - b.r.number);
  const shown = all ? lines : lines.slice(0, SHOWN);
  const now = daysUntil(today, from);
  const weeks = Array.from({ length: WINDOW_DAYS / 7 }, (_, w) => addDays(from, w * 7));

  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <div className="grid grid-cols-[minmax(11rem,17rem)_1fr]">
        <div className="border-r" />
        <div className="relative flex h-11 border-b text-xs text-muted-foreground">
          {weeks.map((day) => (
            <span key={day} className="flex flex-1 items-center border-l px-2.5 first:border-l-0">
              {shortDay(day)}
            </span>
          ))}
          {now >= 0 && now < WINDOW_DAYS && (
            <span
              className="absolute bottom-0 -translate-x-1/2 rounded-t-md bg-ember px-1.5 py-0.5 text-[10px] leading-none font-medium text-white"
              style={{ left: at(now + 0.5) }}
            >
              Today
            </span>
          )}
        </div>
        {/* The names and the lines share rows, so a long name never moves its line. */}
        <ul className="relative col-span-2">
          {shown.map(({ r, span }, i) => {
            const state = dueState(r, today);
            const who = r.handler ?? r.by;
            return (
              <li key={r.id} className="border-b last:border-b-0">
                <Link
                  to={`/requests/${r.id}`}
                  title={`${r.title}: ${STATUS[r.status].label}, wanted by ${formatDay(r.dueOn!)}`}
                  className="group grid grid-cols-[minmax(11rem,17rem)_1fr] outline-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/60"
                >
                  <span className="flex min-w-0 items-center gap-3 border-r px-4 py-3">
                    {who && (
                      <UserAvatar
                        name={who.name}
                        url={who.avatarUrl}
                        className="size-7 shrink-0 text-[10px]"
                      />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{r.title}</span>
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span
                          className={cn('size-1.5 shrink-0 rounded-full', STATUS[r.status].dot)}
                        />
                        <span
                          className={cn('truncate', state?.tone === 'late' && 'text-destructive')}
                        >
                          {state?.text ?? STATUS[r.status].label}
                        </span>
                      </span>
                    </span>
                  </span>
                  <span className="relative block overflow-hidden">
                    {weeks.slice(1).map((day, w) => (
                      <span
                        key={day}
                        className="absolute inset-y-0 border-l"
                        style={{ left: at((w + 1) * 7) }}
                      />
                    ))}
                    {now >= 0 && now < WINDOW_DAYS && (
                      <span
                        className="absolute inset-y-0 w-px bg-ember/70"
                        style={{ left: at(now + 0.5) }}
                      />
                    )}
                    <Line r={r} span={span} i={i} />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
      {!lines.length && (
        <p className="px-4 py-14 text-center text-sm text-muted-foreground">
          Nothing planned in these weeks
        </p>
      )}
      {lines.length > SHOWN && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="w-full border-t py-2.5 text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:bg-accent"
        >
          {all ? 'Show fewer' : `Show ${lines.length - SHOWN} more`}
        </button>
      )}
    </div>
  );
}
