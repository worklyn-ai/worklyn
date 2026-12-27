import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, SquarePen } from 'lucide-react';
import { Link } from 'react-router';
import type { RequestStatus, RequestSummary } from '@worklyn/shared';
import { EmptyMark } from '@/components/effects/empty-mark';
import { NextUp } from '@/components/plan/next-up';
import { Timeline } from '@/components/plan/timeline';
import { Rows } from '@/components/requests/request-list';
import { STATUS } from '@/components/requests/request-status';
import { Button } from '@/components/ui/button';
import { ListLoading } from '@/components/ui/loading';
import { errorMessage } from '@/lib/api';
import { addDays, dayOf, dueState, formatDay, monthDays } from '@/lib/due';
import { planLine, weeksFrom, WINDOW_DAYS } from '@/lib/plan';
import { useRequests } from '@/lib/requests';
import { cn } from '@/lib/utils';

const AWAY: RequestStatus[] = ['declined', 'withdrawn'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** Per day; the others are on the day's own title. */
const PER_DAY = 3;

function Chip({ r }: { r: RequestSummary }) {
  const late = dueState(r)?.tone === 'late';
  return (
    <Link
      to={`/requests/${r.id}`}
      title={`${r.title}: ${STATUS[r.status].label}`}
      className="flex items-center gap-1.5 rounded-md border bg-card px-1.5 py-1 text-xs outline-none transition-colors hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <span
        className={cn(
          'size-1.5 shrink-0 rounded-full',
          late ? 'bg-destructive' : STATUS[r.status].dot,
        )}
      />
      <span className="truncate">{r.title}</span>
    </Link>
  );
}

type View = 'timeline' | 'month';
const KEY = 'worklyn.plan-view';
const readView = (): View => {
  try {
    return localStorage.getItem(KEY) === 'month' ? 'month' : 'timeline';
  } catch {
    return 'timeline';
  }
};

function Month({
  month,
  today,
  byDay,
}: {
  month: Date;
  today: string;
  byDay: Map<string, RequestSummary[]>;
}) {
  const prefix = dayOf(month).slice(0, 7);
  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <div className="grid grid-cols-7 border-b text-xs text-muted-foreground">
        {DAYS.map((d) => (
          <span key={d} className="px-2.5 py-2">
            {d}
          </span>
        ))}
      </div>
      <div className="-mr-px -mb-px grid grid-cols-7">
        {monthDays(month.getFullYear(), month.getMonth()).map((day) => {
          const items = byDay.get(day) ?? [];
          return (
            <div
              key={day}
              className={cn(
                'flex min-h-24 min-w-0 flex-col gap-1 border-r border-b p-1.5',
                !day.startsWith(prefix) && 'bg-muted/30 text-muted-foreground',
              )}
            >
              <span
                className={cn(
                  'grid size-6 place-items-center rounded-full text-xs tabular-nums',
                  day === today && 'bg-ember font-medium text-white',
                )}
                {...(day === today && { 'aria-label': 'Today' })}
              >
                {Number(day.slice(8))}
              </span>
              {items.slice(0, PER_DAY).map((r) => (
                <Chip key={r.id} r={r} />
              ))}
              {items.length > PER_DAY && (
                <span
                  className="px-1.5 text-xs text-muted-foreground"
                  title={items
                    .slice(PER_DAY)
                    .map((r) => r.title)
                    .join('\n')}
                >
                  {items.length - PER_DAY} more
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The plan (D220, D244): the nearest deadlines, every request as a line in time or in a month,
 * and what has no date.
 */
export function BusinessPlanPage() {
  const requests = useRequests();
  const [today] = useState(dayOf);
  const [view, setView] = useState(readView);
  const [shift, setShift] = useState(0);
  const pick = (v: View) => {
    setView(v);
    setShift(0);
    try {
      localStorage.setItem(KEY, v);
    } catch {
      // Not saved in private windows; fine.
    }
  };
  const now = new Date();
  const month = new Date(now.getFullYear(), now.getMonth() + shift, 1);
  const from = weeksFrom(today, shift);
  const until = addDays(from, WINDOW_DAYS - 1);
  const list = (requests.data ?? []).filter((r) => !AWAY.includes(r.status));
  const byDay = new Map<string, RequestSummary[]>();
  for (const r of list) if (r.dueOn) byDay.set(r.dueOn, [...(byDay.get(r.dueOn) ?? []), r]);
  const next = list
    .filter((r) => dueState(r, today))
    .sort((a, b) => a.dueOn!.localeCompare(b.dueOn!) || a.number - b.number)
    .slice(0, 3);
  const undated = list.filter((r) => !r.dueOn && !['done', 'later'].includes(r.status));
  const prefix = dayOf(month).slice(0, 7);
  const days = [...byDay.keys()]
    .filter((d) => (view === 'month' ? d.startsWith(prefix) : d >= from && d <= until))
    .sort();

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Plan</h1>
          {/* Not a paragraph: the desktop app hides that one with the title, and this is news. */}
          <div className="mt-1 text-muted-foreground">
            {requests.data ? planLine(list, today) : ' '}
          </div>
        </div>
        <Button asChild>
          <Link to="/chat">
            <SquarePen className="size-4" />
            New request
          </Link>
        </Button>
      </header>

      {requests.isPending ? (
        <ListLoading rows={3} />
      ) : requests.isError ? (
        <p className="text-sm text-destructive">{errorMessage(requests.error)}</p>
      ) : (
        <>
          {next.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold">Next up</h2>
              <NextUp items={next} today={today} />
            </section>
          )}
          {byDay.size === 0 ? (
            <div className="flex flex-col items-center gap-4 rounded-2xl border bg-card px-4 py-16 text-center">
              <EmptyMark icon={CalendarDays} />
              <div>
                <h2 className="font-semibold">No deadlines yet</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Give a request a date and you see it here in time.
                </p>
              </div>
            </div>
          ) : (
            <section>
              <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <div role="radiogroup" aria-label="Show the plan as" className="flex text-sm">
                  {(['timeline', 'month'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={view === v}
                      onClick={() => pick(v)}
                      className={cn(
                        'rounded-md px-3 py-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
                        view === v
                          ? 'bg-accent font-medium'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {v === 'timeline' ? 'Timeline' : 'Month'}
                    </button>
                  ))}
                </div>
                <div className="ml-auto flex items-center gap-1">
                  {/* Before the arrows, so they stay under the pointer. */}
                  {shift !== 0 && (
                    <Button size="sm" variant="outline" onClick={() => setShift(0)}>
                      Today
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={view === 'month' ? 'Month before' : 'Weeks before'}
                    onClick={() => setShift(shift - 1)}
                  >
                    <ChevronLeft className="size-4" />
                  </Button>
                  <span
                    className="min-w-36 text-center text-sm font-medium tabular-nums"
                    aria-live="polite"
                  >
                    {view === 'month'
                      ? month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
                      : `${formatDay(from)} – ${formatDay(until)}`}
                  </span>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={view === 'month' ? 'Month after' : 'Weeks after'}
                    onClick={() => setShift(shift + 1)}
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                </div>
              </div>
              <div className="hidden md:block">
                {view === 'month' ? (
                  <Month month={month} today={today} byDay={byDay} />
                ) : (
                  <Timeline items={list} from={from} today={today} />
                )}
              </div>
              {/* Neither fits a phone: the days one under the other. */}
              <div className="flex flex-col gap-5 md:hidden">
                {days.map((day) => (
                  <section key={day}>
                    <h3 className="mb-2 text-sm font-semibold">{formatDay(day)}</h3>
                    <Rows items={byDay.get(day)!} />
                  </section>
                ))}
                {!days.length && (
                  <p className="rounded-2xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                    No deadlines {view === 'month' ? 'this month' : 'in these weeks'}
                  </p>
                )}
              </div>
            </section>
          )}
          {undated.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold">No date yet</h2>
              <Rows items={undated} />
            </section>
          )}
        </>
      )}
    </div>
  );
}
