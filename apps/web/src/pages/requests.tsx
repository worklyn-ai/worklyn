import { useState } from 'react';
import { motion } from 'motion/react';
import { ChevronDown, ChevronRight, MessageSquarePlus, SquarePen } from 'lucide-react';
import { Link } from 'react-router';
import type { RequestStatus, RequestSummary } from '@worklyn/shared';
import { EmptyMark } from '@/components/effects/empty-mark';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Dot, Rows } from '@/components/requests/request-list';
import { ClientMark, Due, Progress } from '@/components/requests/request-people';
import { Also, Crew } from '@/components/requests/request-together';
import { KindMark, RequestStatusBadge } from '@/components/requests/request-status';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { ListLoading } from '@/components/ui/loading';
import { Pick } from '@/components/ui/select';
import { useListView, ViewSwitch } from '@/components/ui/view-switch';
import { errorMessage } from '@/lib/api';
import { useBusinessView, useIsClient } from '@/lib/business-view';
import { useMe } from '@/lib/queries';
import { useRequests } from '@/lib/requests';
import { cn } from '@/lib/utils';

const COLUMNS: { title: string; has: RequestStatus[] }[] = [
  { title: 'New', has: ['review', 'question', 'approval'] },
  { title: 'Accepted', has: ['accepted'] },
  { title: 'Building', has: ['building'] },
  { title: 'Ready to try', has: ['try'] },
  { title: 'Done', has: ['done'] },
];
const ASIDE: RequestStatus[] = ['later', 'declined', 'withdrawn'];
/** Per column at first; the rest behind "Show more". */
const SHOWN = 8;

function Card({ r }: { r: RequestSummary }) {
  return (
    <Link
      to={`/requests/${r.id}`}
      className="block rounded-xl border bg-card p-3 outline-none transition-colors hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <span className="flex items-center gap-2">
        <KindMark kind={r.kind} />
        <span className="ml-auto flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
          <Also r={r} />
          {r.needsYou && <Dot />}R-{r.number}
        </span>
      </span>
      <span className="mt-2 line-clamp-3 text-sm leading-snug font-medium break-words">
        {r.title}
      </span>
      {r.need && (
        <span className="mt-1 block truncate text-xs text-muted-foreground" title={r.need.title}>
          Part {r.need.part} of {r.need.of}: {r.need.title}
        </span>
      )}
      {r.client && (
        <span className="mt-2 flex empty:hidden">
          <ClientMark r={r} />
        </span>
      )}
      {(r.status === 'question' || r.status === 'approval' || r.checking) && (
        <span className="mt-2 block">
          <RequestStatusBadge status={r.status} checking={r.checking} />
        </span>
      )}
      {r.progress && (
        <span className="mt-2 block text-xs">
          <Progress p={r.progress} />
        </span>
      )}
      {(r.dueOn || r.due) && (
        <span className="mt-2 flex text-xs text-muted-foreground">
          <Due r={r} />
        </span>
      )}
      <span className="mt-2 block truncate text-xs text-muted-foreground">
        {r.by?.name ?? 'Former member'} · {timeAgo(r.updatedAt)}
      </span>
      {r.handler && (
        <span className="mt-2 flex items-center gap-1.5 border-t pt-2 text-xs text-muted-foreground">
          <span className="sr-only">Handled by</span>
          <span className="min-w-0 text-foreground">
            <Crew r={r} />
          </span>
        </span>
      )}
    </Link>
  );
}

function Column({ title, items }: { title: string; items: RequestSummary[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <section className={cn('min-w-0', items.length === 0 && 'hidden lg:block')}>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-medium">
        {title}
        <span className="text-xs font-normal text-muted-foreground tabular-nums">
          {items.length}
        </span>
      </h2>
      <ul className="flex flex-col gap-2">
        {shown.map((r) => (
          <motion.li key={r.id} layout="position" transition={{ duration: 0.25 }}>
            <Card r={r} />
          </motion.li>
        ))}
        {items.length > shown.length && (
          <li>
            <button
              type="button"
              onClick={() => setAll(true)}
              className="flex w-full items-center justify-center gap-1 rounded-lg py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ChevronDown className="size-3.5" />
              Show {items.length - shown.length} more
            </button>
          </li>
        )}
        {items.length === 0 && (
          <li className="rounded-xl border border-dashed py-6 text-center text-xs text-muted-foreground">
            Nothing here
          </li>
        )}
      </ul>
    </section>
  );
}

const TEXT = {
  all: { title: 'Requests', text: 'What the team asked for, from the first idea to done.' },
  try: { title: 'Try it', text: 'Built for you. Try it, and say if it is good.' },
  approve: { title: 'Approvals', text: 'Large or sensitive requests that wait for a yes.' },
};

/** Requests (D218): a board for everyone; `only` is a Business person's shorter list. */
export function RequestsPage({ only = 'all' }: { only?: keyof typeof TEXT }) {
  const requests = useRequests();
  const business = useBusinessView();
  const me = useMe().data?.user.id;
  const [view, setView] = useListView('worklyn.requestsView', 'cards');
  const [project, setProject] = useState('');
  const [who, setWho] = useState('');
  const client = useIsClient();
  const [from, setFrom] = useState('');
  const ask = client ? '/new' : '/chat';
  // Reviewing is done in the developers' view: nothing waits for an owner here.
  const every = (requests.data ?? []).map((r) =>
    business && r.status === 'review' && !r.checking ? { ...r, needsYou: false } : r,
  );
  const projects = [...new Map(every.map((r) => [r.projectId, r.projectName]))];
  const companies = client ? [] : [...new Set(every.flatMap((r) => r.client ?? []))].sort();
  const list = every.filter(
    (r) =>
      (!from || (from === 'team' ? !r.client : r.client === from.slice(2))) &&
      (!project || r.projectId === project) &&
      (!who || r.by?.id === me || r.joined) &&
      (only === 'all' || (r.needsYou && r.status === (only === 'try' ? 'try' : 'approval'))),
  );
  const aside = list.filter((r) => ASIDE.includes(r.status));
  const { title, text } =
    client && only === 'all'
      ? { title: 'Requests', text: 'What your company asked for, from the first idea to done.' }
      : TEXT[only];

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-muted-foreground">{text}</p>
        </div>
        {every.length > 0 && only === 'all' && (
          <div className="flex flex-wrap items-center gap-2">
            <ViewSwitch value={view} onChange={setView} label="Show requests as" />
            {projects.length > 1 && (
              <Pick
                value={project}
                onChange={setProject}
                aria-label="Project"
                className="w-40"
                options={[
                  { value: '', label: 'All projects' },
                  ...projects.map(([value, label]) => ({ value, label })),
                ]}
              />
            )}
            {companies.length > 0 && (
              <Pick
                value={from}
                onChange={setFrom}
                aria-label="Who asked"
                className="w-40"
                options={[
                  { value: '', label: 'Team and clients' },
                  { value: 'team', label: 'Our team' },
                  ...companies.map((c) => ({ value: `c:${c}`, label: c })),
                ]}
              />
            )}
            {business && (
              <>
                <Pick
                  value={who}
                  onChange={setWho}
                  aria-label="Whose requests"
                  className="w-32"
                  options={[
                    { value: '', label: 'Everyone' },
                    { value: 'me', label: 'Mine' },
                  ]}
                />
                <Button asChild>
                  <Link to={ask}>
                    <SquarePen className="size-4" />
                    New request
                  </Link>
                </Button>
              </>
            )}
          </div>
        )}
      </header>

      {requests.isPending ? (
        <ListLoading rows={3} />
      ) : requests.isError ? (
        <p className="text-sm text-destructive">{errorMessage(requests.error)}</p>
      ) : list.length === 0 ? (
        <SpotlightCard className="flex flex-col items-center gap-4 px-6 py-20 text-center">
          <EmptyMark icon={MessageSquarePlus} />
          <div>
            <div className="text-lg font-semibold">
              {only === 'try'
                ? 'Nothing to try right now'
                : only === 'approve'
                  ? 'Nothing waits for your yes'
                  : every.length
                    ? 'No request matches'
                    : 'No requests yet'}
            </div>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              {only !== 'all'
                ? 'It shows up here and in your Inbox.'
                : client
                  ? 'Ask for something new, a change, or tell about a problem.'
                  : business
                    ? 'Tell the AI what you need. It writes the request for you.'
                    : 'Invite business people or clients in Settings → Team. What they ask for lands here.'}
            </p>
          </div>
          {business && only === 'all' && (
            <Button asChild>
              <Link to={ask}>
                <SquarePen className="size-4" />
                New request
              </Link>
            </Button>
          )}
        </SpotlightCard>
      ) : only !== 'all' || view === 'list' ? (
        <Rows items={list} />
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-5 lg:gap-4">
            {COLUMNS.map((c) => (
              <Column
                key={c.title}
                title={c.title}
                items={list
                  .filter((r) => c.has.includes(r.status))
                  .sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || b.also - a.also)}
              />
            ))}
          </div>
          {aside.length > 0 && (
            <details className="group">
              <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
                <ChevronRight className="size-4 transition-transform group-open:rotate-90" />
                Later or not now ({aside.length})
              </summary>
              <div className="mt-3">
                <Rows items={aside} />
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
