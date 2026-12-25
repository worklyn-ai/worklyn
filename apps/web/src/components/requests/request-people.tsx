import { Building2, CalendarDays } from 'lucide-react';
import type { RequestDoing, RequestPerson, RequestSummary } from '@worklyn/shared';
import { UserAvatar } from '@/components/user-avatar';
import { dueState, formatDay, type DueTone } from '@/lib/due';
import { useIsClient } from '@/lib/business-view';
import { cn } from '@/lib/utils';

const TONE: Record<DueTone, string> = {
  late: 'text-destructive',
  soon: 'text-warning',
  calm: '',
};

/** The deadline and how close it is; words when no date was named (D220). */
export function Due({ r, days = true }: { r: RequestSummary; days?: boolean }) {
  if (!r.dueOn && !r.due) return null;
  const state = dueState(r);
  return (
    <span
      className={cn('inline-flex min-w-0 items-center gap-1.5', state && TONE[state.tone])}
      title={r.dueOn ? `Wanted by ${formatDay(r.dueOn)}` : `Wanted: ${r.due}`}
    >
      <CalendarDays className="size-3.5 shrink-0" />
      <span className="truncate">
        {r.dueOn ? formatDay(r.dueOn) : r.due}
        {days && state && ` · ${state.text}`}
      </span>
    </span>
  );
}

/** Which company outside the team asked (D224); a client knows their own. */
export function ClientMark({ r }: { r: Pick<RequestSummary, 'client'> }) {
  const own = useIsClient();
  if (!r.client || own) return null;
  return (
    <span
      className="inline-flex max-w-44 min-w-0 shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] text-foreground"
      title={`From a client: ${r.client}`}
    >
      <Building2 className="size-3 shrink-0" />
      <span className="truncate">{r.client}</span>
    </span>
  );
}

export function Person({ who, className }: { who: RequestPerson; className?: string }) {
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)}>
      <UserAvatar name={who.name} url={who.avatarUrl} className="size-5 text-[9px]" />
      <span className="truncate">{who.name}</span>
    </span>
  );
}

export const DOING: Record<RequestDoing, string> = {
  planning: 'Planning the work',
  working: 'Agents are building it',
  checking: 'A developer checks it',
  stuck: 'A developer looks at a problem',
  preparing: 'Getting it ready to try',
  change: 'Waiting for a developer to start the change',
};

export function Progress({ p }: { p: NonNullable<RequestSummary['progress']> }) {
  return (
    <span className="flex flex-col gap-1.5">
      <span>
        {DOING[p.doing]}
        {p.parts > 1 && (
          <span className="text-muted-foreground tabular-nums">
            {' '}
            · {p.done} of {p.parts} parts done
          </span>
        )}
      </span>
      {p.parts > 1 && (
        <span className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
          <span
            className="block h-full rounded-full bg-running transition-[width] duration-500"
            style={{ width: `${(p.done / p.parts) * 100}%` }}
          />
        </span>
      )}
    </span>
  );
}
