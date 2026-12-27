import { useMemo } from 'react';
import { Link } from 'react-router';
import type { RequestStatus, RequestSummary } from '@worklyn/shared';
import { DOING } from '@/components/requests/request-people';
import { STATUS } from '@/components/requests/request-status';
import { UserAvatar } from '@/components/user-avatar';
import { dueState } from '@/lib/due';
import { STEPS, underWay, wayDone } from '@/lib/request-steps';
import { useRequests } from '@/lib/requests';
import { cn } from '@/lib/utils';
import { BottomBar, Count } from './pulse';

const NONE: RequestSummary[] = [];
const FILL: Partial<Record<RequestStatus, string>> = {
  question: 'bg-warning/30',
  approval: 'bg-warning/30',
  try: 'bg-warning/30',
  accepted: 'bg-running/25',
  building: 'bg-running/30',
  done: 'bg-success/25',
};

/** What happens with it now, in a few words. */
function newsOf(r: RequestSummary): string {
  if (r.status === 'building' && r.progress) {
    const { doing, done, parts } = r.progress;
    return parts > 1 ? `${DOING[doing]}, ${done} of ${parts} parts done` : DOING[doing];
  }
  if (r.status === 'question') return r.needsYou ? 'Waits for your answer' : 'A question is open';
  if (r.status === 'approval') return r.needsYou ? 'Waits for your approval' : 'Waits for approval';
  if (r.status === 'try') return r.needsYou ? 'Ready: try it' : 'Ready to try';
  if (r.status === 'review') return r.checking ? 'Business checks it' : 'Waits for a developer';
  if (r.status === 'accepted') return 'Accepted, not started yet';
  return STATUS[r.status].label;
}

/**
 * For people who ask (D247): how far each request is, along the bottom, as the agents' day is
 * for those who build.
 */
export function RequestPulse() {
  const all = useRequests().data ?? NONE;
  const list = useMemo(() => underWay(all), [all]);
  const building = list.filter((r) => r.status === 'building').length;
  const forYou = list.filter((r) => r.needsYou).length;
  return (
    <BottomBar
      label="Requests"
      hint="How far each request is"
      counts={
        <>
          <Count to="/requests" dot="bg-running" n={building} what="being built" />
          <Count to="/requests" dot="bg-warning" n={forYou} what="for you" />
        </>
      }
      line={
        <span className="absolute inset-0 flex gap-1">
          {(list.length ? list : [null]).map((r, i) => (
            <span
              key={r?.id ?? i}
              className="relative min-w-1 flex-1 overflow-hidden rounded-full bg-foreground/7"
            >
              {r && (
                <span
                  className={cn('absolute inset-y-0 left-0 rounded-full', STATUS[r.status].dot)}
                  style={{ width: `${wayDone(r) * 100}%` }}
                />
              )}
            </span>
          ))}
        </span>
      }
    >
      {list.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">
          Nothing is under way. What you ask for shows up here, step by step.
        </p>
      ) : (
        <Rows list={list} />
      )}
    </BottomBar>
  );
}

const GRID = 'grid grid-cols-[13rem_minmax(0,1fr)_6.5rem] items-center';

function Rows({ list }: { list: RequestSummary[] }) {
  return (
    <div className="text-xs">
      <div className={cn(GRID, 'h-5 text-[10px] text-muted-foreground')} aria-hidden>
        <span />
        <span className="grid grid-cols-5">
          {STEPS.map((s) => (
            <span key={s} className="px-2">
              {s}
            </span>
          ))}
        </span>
        <span />
      </div>
      <ul>
        {list.map((r) => {
          const who = r.handler ?? r.by;
          const due = dueState(r);
          return (
            <li key={r.id} className="border-t">
              <Link
                to={`/requests/${r.id}`}
                title={`${r.title}: ${newsOf(r)}`}
                className={cn(
                  GRID,
                  'h-8 outline-none transition-colors hover:bg-foreground/5 focus-visible:bg-foreground/5',
                )}
              >
                <span className="flex min-w-0 items-center gap-2 px-2">
                  {who && (
                    <UserAvatar
                      name={who.name}
                      url={who.avatarUrl}
                      className="size-5 shrink-0 text-[9px]"
                    />
                  )}
                  <span className="truncate">{r.title}</span>
                </span>
                <span className="relative h-6 overflow-hidden rounded-md">
                  {STEPS.slice(1).map((s, i) => (
                    <span
                      key={s}
                      className="absolute inset-y-0 w-px bg-foreground/7"
                      style={{ left: `${(i + 1) * 20}%` }}
                    />
                  ))}
                  <span
                    className={cn(
                      'absolute inset-y-0 left-0 rounded-md transition-[width] duration-700',
                      FILL[r.status] ?? 'bg-foreground/10',
                    )}
                    style={{ width: `${wayDone(r) * 100}%` }}
                  />
                  <span className="absolute inset-0 flex items-center gap-2 px-2 text-[11px]">
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        STATUS[r.status].dot,
                        STATUS[r.status].live && 'animate-pulse',
                      )}
                    />
                    <span className="truncate">{newsOf(r)}</span>
                  </span>
                </span>
                <span
                  className={cn(
                    'truncate px-2 text-right text-[11px] text-muted-foreground',
                    due?.tone === 'late' && 'text-destructive',
                  )}
                >
                  {due?.text}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
