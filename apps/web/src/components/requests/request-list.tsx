import { ProjectName } from '@/components/projects/project-mark';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import type { RequestSummary } from '@worklyn/shared';
import { ClientMark, Due, Progress } from '@/components/requests/request-people';
import { Also, Crew } from '@/components/requests/request-together';
import { KindTile, RequestStatusBadge, RequestWay } from '@/components/requests/request-status';
import { timeAgo } from '@/components/tasks/task-status';
import { Pager, usePages } from '@/components/ui/pager';

export function Dot() {
  return (
    <span
      className="size-2 shrink-0 rounded-full bg-warning"
      title="Waits for you"
      aria-label="Waits for you"
    />
  );
}

const PER_PAGE = 20;

/** Requests one under the other. */
export function Rows({ items }: { items: RequestSummary[] }) {
  const { shown, pager } = usePages(items, PER_PAGE);
  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
        {shown.map((r) => (
          <li key={r.id}>
            <Link
              to={`/requests/${r.id}`}
              className="flex items-center gap-3 px-4 py-3 outline-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/60"
            >
              <span className="hidden shrink-0 sm:block">
                <KindTile kind={r.kind} />
              </span>
              <span className="min-w-0 flex-1">
                {/* On a phone the company goes under the name, which needs the room. */}
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm md:flex-nowrap">
                  <span className="max-w-full truncate font-medium">{r.title}</span>
                  <ClientMark r={r} />
                  <span className="text-xs text-muted-foreground">
                    <Also r={r} />
                  </span>
                </span>
                {r.need && (
                  <span className="block truncate text-xs text-muted-foreground">
                    Part {r.need.part} of {r.need.of}: {r.need.title}
                  </span>
                )}
                {r.follows && (
                  <span className="block truncate text-xs text-muted-foreground">
                    Follows R-{r.follows.number}: {r.follows.title}
                  </span>
                )}
                <span className="block truncate text-xs text-muted-foreground">
                  <span className="font-mono text-[11px]">R-{r.number}</span> ·{' '}
                  {r.by?.name ?? 'Former member'} ·{' '}
                  <ProjectName id={r.projectId} name={r.projectName} /> · {timeAgo(r.updatedAt)}
                </span>
                {(r.dueOn || r.due) && (
                  <span className="mt-1 flex text-xs text-muted-foreground md:hidden">
                    <Due r={r} />
                  </span>
                )}
                {r.progress && (
                  <span className="mt-1.5 block max-w-xs text-xs">
                    <Progress p={r.progress} />
                  </span>
                )}
              </span>
              <span className="hidden shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground md:flex">
                <Due r={r} />
                <Crew r={r} />
              </span>
              <span className="hidden shrink-0 lg:block">
                <RequestWay status={r.status} />
              </span>
              {r.needsYou && <Dot />}
              {/* One width, so the bars stand under each other. */}
              <span className="flex shrink-0 lg:w-30">
                <RequestStatusBadge status={r.status} checking={r.checking} />
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" />
            </Link>
          </li>
        ))}
      </ul>
      <Pager {...pager} />
    </div>
  );
}
