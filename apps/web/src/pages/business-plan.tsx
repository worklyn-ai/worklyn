import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import type { RequestStatus, RequestSummary } from '@worklyn/shared';
import { Rows } from '@/components/requests/request-list';
import { STATUS } from '@/components/requests/request-status';
import { Button } from '@/components/ui/button';
import { ListLoading } from '@/components/ui/loading';
import { errorMessage } from '@/lib/api';
import { dayOf, dueState, formatDay, monthDays } from '@/lib/due';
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

/** Deadlines in a calendar (D220): what comes when, what is late, what has no date. */
export function BusinessPlanPage() {
  const requests = useRequests();
  const [today] = useState(dayOf);
  const [shift, setShift] = useState(0);
  const now = new Date();
  const month = new Date(now.getFullYear(), now.getMonth() + shift, 1);
  const list = (requests.data ?? []).filter((r) => !AWAY.includes(r.status));
  const byDay = new Map<string, RequestSummary[]>();
  for (const r of list) if (r.dueOn) byDay.set(r.dueOn, [...(byDay.get(r.dueOn) ?? []), r]);
  const late = list.filter((r) => dueState(r, today)?.tone === 'late');
  const undated = list.filter((r) => !r.dueOn && !['done', 'later'].includes(r.status));
  const prefix = dayOf(month).slice(0, 7);
  const inMonth = [...byDay.keys()].filter((d) => d.startsWith(prefix)).sort();

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Plan</h1>
          <p className="mt-1 text-muted-foreground">What is wanted, and by when.</p>
        </div>
        <div className="flex items-center gap-1">
          {/* Before the arrows, so they stay under the pointer. */}
          {shift !== 0 && (
            <Button size="sm" variant="outline" onClick={() => setShift(0)}>
              Today
            </Button>
          )}
          <Button
            size="icon"
            variant="ghost"
            aria-label="Month before"
            onClick={() => setShift(shift - 1)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <span className="min-w-36 text-center text-sm font-medium" aria-live="polite">
            {month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}
          </span>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Month after"
            onClick={() => setShift(shift + 1)}
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </header>

      {requests.isPending ? (
        <ListLoading rows={3} />
      ) : requests.isError ? (
        <p className="text-sm text-destructive">{errorMessage(requests.error)}</p>
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-2xl border md:block">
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
          {/* Seven columns don't fit a phone: the month's days one under the other. */}
          <div className="flex flex-col gap-5 md:hidden">
            {inMonth.map((day) => (
              <section key={day}>
                <h2 className="mb-2 text-sm font-semibold">{formatDay(day)}</h2>
                <Rows items={byDay.get(day)!} />
              </section>
            ))}
            {!inMonth.length && (
              <p className="rounded-2xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                No deadlines this month
              </p>
            )}
          </div>
          {late.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold">Late</h2>
              <Rows items={late} />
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
