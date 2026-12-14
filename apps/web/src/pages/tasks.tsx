import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronRight, ListChecks, Loader2, Play, Search, Users } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { AgentAvatar } from '@/components/agent-avatar';
import { PersonAvatar, usePeople } from '@/components/people/people';
import { UserAvatar } from '@/components/user-avatar';
import { EmptyMark } from '@/components/effects/empty-mark';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { RunTaskSheet } from '@/components/tasks/run-task-sheet';
import { RelativeTime, TaskStatusBadge } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pager } from '@/components/ui/pager';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { useWorkProjects, useTaskCounts, useTaskPage } from '@/lib/queries';
import { AgentName } from '@/lib/agent-directory';
import { TASK_FILTERS } from '@/lib/task-filters';
import { cn } from '@/lib/utils';
import { PROMPT_LINK_PARAMS, readPromptLink } from '@/lib/prompt-link';
import { ListLoading } from '@/components/ui/loading';
import { useListView, ViewSwitch } from '@/components/ui/view-switch';

const PAGE_SIZE = 20;

export function TasksPage() {
  const projects = useWorkProjects();
  const [open, setOpen] = useState(false);
  const hasProjects = (projects.data?.length ?? 0) > 0;

  // Filters live in the address, so a filtered list can be shared and survives reloads.
  const [params, setParams] = useSearchParams();
  const filter = TASK_FILTERS.find((f) => f.key === params.get('status')) ?? TASK_FILTERS[0];
  const page = Math.max(0, Number(params.get('page') ?? '1') - 1);
  const q = params.get('q') ?? '';
  // Project and person (D108); "me" stays "me" in a shared link.
  const projectId = params.get('project') ?? '';
  const who = params.get('by') ?? '';
  const people = usePeople();
  const askedBy = who === 'me' ? (people.me ?? '') : who;
  const [search, setSearch] = useState(q);
  // A list (default) or cards, remembered in this browser.
  const [view, pickView] = useListView('worklyn.tasksView', 'list');
  // A prompt link (D149) opens the new-task form filled in.
  const draft = useMemo(() => readPromptLink(params), [params]);
  const update = (next: Record<string, string | null>) =>
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        for (const [k, v] of Object.entries(next)) {
          if (v) out.set(k, v);
          else out.delete(k);
        }
        return out;
      },
      { replace: true },
    );

  // Search as you type, a moment after typing stops.
  useEffect(() => {
    const t = setTimeout(() => {
      if (search.trim() !== q) update({ q: search.trim() || null, page: null });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const scoped = {
    ...(projectId && { projectId }),
    ...(askedBy && { askedBy }),
  };
  const tasks = useTaskPage({ status: filter.statuses, q, page, pageSize: PAGE_SIZE, ...scoped });
  const counts = useTaskCounts(scoped).data ?? {};
  const filtered = !!(q || projectId || who);
  const countFor = (statuses: string) =>
    statuses
      ? statuses.split(',').reduce((n, s) => n + (counts[s] ?? 0), 0)
      : Object.values(counts).reduce((a, b) => a + b, 0);
  const nothingAtAll = !filtered && filter.key === 'all' && tasks.data?.total === 0;
  const projectOptions = [
    { value: '', label: 'All projects' },
    ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name })),
  ];
  const personLabel = (text: string, name: string, url: string | null) => (
    <span className="flex items-center gap-2">
      <UserAvatar name={name} url={url} className="size-5 text-[9px]" />
      {text}
    </span>
  );
  const meInfo = people.me ? people.lookup(people.me) : null;
  const personOptions = [
    {
      value: '',
      label: (
        <span className="flex items-center gap-2">
          <Users className="size-4 text-muted-foreground" />
          Everyone
        </span>
      ),
    },
    ...(meInfo
      ? [{ value: 'me', label: personLabel('Asked by me', meInfo.name, meInfo.avatarUrl) }]
      : []),
    ...people.members
      .filter((m) => m.id !== people.me)
      .map((m) => ({ value: m.id, label: personLabel(m.name, m.name, m.avatarUrl) })),
  ];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Tasks</h1>
          <p className="mt-1 text-muted-foreground">Every job your agents have run, live.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!nothingAtAll && (
            <>
              <ViewSwitch value={view} onChange={pickView} label="Show tasks as" />
              {(projects.data?.length ?? 0) > 1 && (
                <Pick
                  value={projectId}
                  onChange={(v) => update({ project: v || null, page: null })}
                  options={projectOptions}
                  aria-label="Project"
                  className={cn('w-44', projectId && 'border-primary/50')}
                />
              )}
              {people.members.length > 1 && (
                <Pick
                  value={who}
                  onChange={(v) => update({ by: v || null, page: null })}
                  options={personOptions}
                  aria-label="Asked by"
                  className={cn('w-44', who && 'border-primary/50')}
                />
              )}
            </>
          )}
          {hasProjects && (
            <Button onClick={() => setOpen(true)}>
              <Play className="h-4 w-4" />
              Run a task
            </Button>
          )}
        </div>
      </header>

      {!nothingAtAll && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div role="tablist" aria-label="Filter tasks" className="flex flex-wrap gap-1">
            {TASK_FILTERS.map((f) => {
              const active = f.key === filter.key;
              const n = countFor(f.statuses);
              return (
                <button
                  key={f.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => update({ status: f.key === 'all' ? null : f.key, page: null })}
                  className={cn(
                    'relative rounded-full px-3 py-1.5 text-sm transition-colors',
                    active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="task-filter"
                      className="absolute inset-0 rounded-full bg-accent"
                      transition={{ type: 'spring', stiffness: 400, damping: 34 }}
                    />
                  )}
                  <span className="relative">
                    {f.label}
                    {f.key !== 'all' && n > 0 && (
                      <span className="ml-1.5 tabular-nums text-muted-foreground">{n}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="relative sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search tasks"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks"
              className="pl-9"
            />
            {tasks.isFetching && !tasks.isPending && (
              <Loader2 className="absolute top-1/2 right-3 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
            )}
          </div>
        </div>
      )}

      {tasks.isPending ? (
        <ListLoading rows={5} />
      ) : tasks.isError ? (
        <p className="text-sm text-destructive">{errorMessage(tasks.error)}</p>
      ) : nothingAtAll ? (
        <SpotlightCard className="flex flex-col items-center gap-4 px-6 py-20 text-center">
          <EmptyMark icon={ListChecks} />
          <div>
            <div className="text-lg font-semibold">No tasks yet</div>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              {hasProjects
                ? 'Give one agent a focused job and watch it work.'
                : 'Create a project first, then give an agent a job.'}
            </p>
          </div>
          {hasProjects ? (
            <Button onClick={() => setOpen(true)}>
              <Play className="h-4 w-4" />
              Run a task
            </Button>
          ) : (
            <Button asChild variant="outline">
              <Link to="/projects">Go to projects</Link>
            </Button>
          )}
        </SpotlightCard>
      ) : tasks.data.items.length === 0 ? (
        <SpotlightCard className="flex flex-col items-center gap-3 px-6 py-14 text-center text-sm text-muted-foreground">
          No tasks match{q ? ` “${q}”` : ' these filters'}.
          {filtered && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch('');
                update({ q: null, project: null, by: null, page: null });
              }}
            >
              Clear filters
            </Button>
          )}
        </SpotlightCard>
      ) : (
        <>
          {view === 'cards' ? (
            // Three cards a row on wide screens.
            <div
              className={cn(
                'grid gap-4 transition-opacity sm:grid-cols-2 lg:grid-cols-3',
                tasks.isPlaceholderData && 'opacity-60',
              )}
            >
              {tasks.data.items.map((t) => (
                <Link key={t.id} to={`/tasks/${t.id}`} className="group block h-full">
                  <SpotlightCard className="flex h-full flex-col gap-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <AgentAvatar
                        role={t.role}
                        agentId={t.agentId}
                        size={36}
                        state={
                          t.status === 'running'
                            ? (t.latestExecution?.agentState ?? 'thinking')
                            : 'idle'
                        }
                      />
                      <TaskStatusBadge status={t.status} />
                    </div>
                    <div className="line-clamp-2 leading-snug font-medium">{t.title}</div>
                    <div className="mt-auto flex items-end justify-between gap-2">
                      <div className="min-w-0 text-xs text-muted-foreground">
                        <div className="truncate">
                          <AgentName role={t.role} agentId={t.agentId} />
                        </div>
                        <div className="truncate">
                          {t.projectName} · <RelativeTime iso={t.updatedAt} />
                        </div>
                      </div>
                      {t.askedBy && people.members.length > 1 && (
                        <PersonAvatar userId={t.askedBy} label="Asked by" />
                      )}
                    </div>
                  </SpotlightCard>
                </Link>
              ))}
            </div>
          ) : (
            <SpotlightCard
              className={cn(
                'divide-y overflow-clip p-0 transition-opacity',
                tasks.isPlaceholderData && 'opacity-60',
              )}
            >
              {tasks.data.items.map((t) => (
                <Link
                  key={t.id}
                  to={`/tasks/${t.id}`}
                  className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-accent/40"
                >
                  <AgentAvatar
                    role={t.role}
                    agentId={t.agentId}
                    size={36}
                    state={
                      t.status === 'running'
                        ? (t.latestExecution?.agentState ?? 'thinking')
                        : 'idle'
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{t.title}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      <AgentName role={t.role} agentId={t.agentId} /> · {t.projectName} ·{' '}
                      <RelativeTime iso={t.updatedAt} />
                    </div>
                  </div>
                  {t.askedBy && people.members.length > 1 && (
                    <PersonAvatar userId={t.askedBy} label="Asked by" />
                  )}
                  <TaskStatusBadge status={t.status} />
                  <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </Link>
              ))}
            </SpotlightCard>
          )}
          <Pager
            page={page}
            pageSize={PAGE_SIZE}
            total={tasks.data.total}
            busy={tasks.isFetching}
            onPage={(p) => update({ page: p > 0 ? String(p + 1) : null })}
          />
        </>
      )}

      <RunTaskSheet
        open={open || !!draft}
        draft={draft}
        onOpenChange={(o) => {
          setOpen(o);
          // Closing a form opened from a link takes the link out of the address.
          if (!o && draft) update(Object.fromEntries(PROMPT_LINK_PARAMS.map((k) => [k, null])));
        }}
      />
    </div>
  );
}
