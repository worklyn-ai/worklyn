import { ArrowRight, Layers, Link2, Paperclip } from 'lucide-react';
import { Link } from 'react-router';
import type { RequestSummary } from '@worklyn/shared';
import { Dot } from '@/components/requests/request-list';
import { ClientMark, Due, Progress } from '@/components/requests/request-people';
import { RequestPicture } from '@/components/requests/request-picture';
import { KindTile, RequestStatusBadge } from '@/components/requests/request-status';
import { Also } from '@/components/requests/request-together';
import { timeAgo } from '@/components/tasks/task-status';
import { UserAvatar } from '@/components/user-avatar';
import { cn } from '@/lib/utils';

/** Who asked, when, and who takes care of it: faces first, names on hover. */
function People({ r }: { r: RequestSummary }) {
  const crew = r.handler ? [r.handler, ...r.team] : [];
  const names = crew.map((p) => p.name).join(', ');
  const by = r.by?.name ?? 'Former member';
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="flex min-w-0 items-center gap-1.5" title={`Asked by ${by}`}>
        <UserAvatar
          name={by}
          url={r.by?.avatarUrl ?? null}
          className="size-5 shrink-0 text-[9px]"
        />
        <span className="truncate">
          {by} · {timeAgo(r.updatedAt)}
        </span>
      </span>
      {crew.length > 0 && (
        <span className="ml-auto flex shrink-0 items-center" title={`Handled by ${names}`}>
          <ArrowRight className="mr-1 size-3 opacity-60" aria-hidden />
          <span className="flex -space-x-1.5" aria-hidden>
            {crew.slice(0, 3).map((p) => (
              <span key={p.id} className="flex rounded-full bg-card ring-2 ring-card">
                <UserAvatar name={p.name} url={p.avatarUrl} className="size-5 text-[9px]" />
              </span>
            ))}
          </span>
          {crew.length > 3 && <span className="ml-1">+{crew.length - 3}</span>}
          <span className="sr-only">Handled by {names}</span>
        </span>
      )}
    </span>
  );
}

/** A request on the board (D264): how it looks, what it is for, and who is on it. */
export function RequestCard({ r }: { r: RequestSummary }) {
  const done = r.status === 'done';
  const badge = r.status === 'question' || r.status === 'approval' || r.checking;
  const due = !!(r.dueOn || r.due);
  return (
    <Link
      to={`/requests/${r.id}`}
      className={cn(
        'group block overflow-hidden rounded-xl border bg-card outline-none transition-colors hover:border-foreground/25 focus-visible:ring-2 focus-visible:ring-ring/60',
        r.needsYou && 'border-warning/50 hover:border-warning',
      )}
    >
      {/* What is done needs no look any more, and each draft is a page of its own. */}
      {r.picture && !done && (
        <RequestPicture picture={r.picture} className="h-28 border-b transition-colors" />
      )}
      <span className="flex flex-col gap-2 p-3">
        <span className="flex items-center gap-2">
          <KindTile kind={r.kind} label />
          <span className="ml-auto flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <Also r={r} />
            {r.needsYou && <Dot />}R-{r.number}
          </span>
        </span>
        <span className="flex flex-col gap-1">
          <span className="line-clamp-3 text-sm leading-snug font-medium break-words">
            {r.title}
          </span>
          {r.about && !done && (
            <span className="line-clamp-2 text-xs leading-relaxed break-words text-muted-foreground">
              {r.about}
            </span>
          )}
        </span>
        {(badge || due || r.client || r.need || r.files > 0 || r.links.length > 0) && (
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-muted-foreground empty:hidden">
            {badge && <RequestStatusBadge status={r.status} checking={r.checking} />}
            <ClientMark r={r} />
            {!done && <Due r={r} />}
            {r.need && (
              <span
                className="inline-flex items-center gap-1 tabular-nums"
                title={`Part ${r.need.part} of ${r.need.of}: ${r.need.title}`}
              >
                <Layers className="size-3.5" aria-hidden />
                Part {r.need.part} of {r.need.of}
              </span>
            )}
            {r.links.length > 0 && (
              <span
                className="inline-flex items-center gap-1 tabular-nums"
                title={`${r.links.length} ${r.links.length === 1 ? 'link' : 'links'}`}
              >
                <Link2 className="size-3.5" aria-hidden />
                {r.links.length}
                <span className="sr-only">{r.links.length === 1 ? 'link' : 'links'}</span>
              </span>
            )}
            {r.files > 0 && (
              <span
                className="inline-flex items-center gap-1 tabular-nums"
                title={`${r.files} ${r.files === 1 ? 'file' : 'files'}`}
              >
                <Paperclip className="size-3.5" aria-hidden />
                {r.files}
                <span className="sr-only">{r.files === 1 ? 'file' : 'files'}</span>
              </span>
            )}
          </span>
        )}
        {r.progress && (
          <span className="block text-xs">
            <Progress p={r.progress} />
          </span>
        )}
        <span className="mt-0.5 border-t pt-2.5">
          <People r={r} />
        </span>
      </span>
    </Link>
  );
}
