import { ProjectName, projectOption } from '@/components/projects/project-mark';
import { useState } from 'react';
import { motion } from 'motion/react';
import { ChevronRight, Target, Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { AgentAvatar } from '@/components/agent-avatar';
import { EmptyMark } from '@/components/effects/empty-mark';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { GoalStatusBadge, ProgressBar } from '@/components/goals/goal-status';
import { NewGoalSheet } from '@/components/goals/new-goal-sheet';
import { PeopleStack, usePeople } from '@/components/people/people';
import { AssignedPair } from '@/components/people/runs-on';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { Pager } from '@/components/ui/pager';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { useGoalPage, useWorkProjects } from '@/lib/queries';
import { ListLoading } from '@/components/ui/loading';
import { useListView, ViewSwitch } from '@/components/ui/view-switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AgentName } from '@/lib/agent-directory';
import { cn } from '@/lib/utils';
import type { Task } from '@worklyn/shared';

const GOALS_PER_PAGE = 10;

/** The goal's team: each agent once (not once per task), then "+N" with the rest named. */
function AgentStack({ tasks }: { tasks: Task[] }) {
  const seen = new Map<string, Task>();
  for (const t of tasks) {
    const key = t.agentId ?? t.role;
    if (!seen.has(key)) seen.set(key, t);
  }
  const team = [...seen.values()];
  const shown = team.slice(0, 5);
  const rest = team.slice(5);
  return (
    <div className="group/stack flex items-center">
      {shown.map((t, i) => (
        <Tooltip key={t.agentId ?? t.role}>
          <TooltipTrigger asChild>
            <span
              className={cn(
                'rounded-full ring-2 ring-card transition-[margin] duration-200',
                i > 0 && '-ml-2 group-hover/stack:-ml-0.5',
              )}
              style={{ zIndex: shown.length - i }}
            >
              <AgentAvatar role={t.role} agentId={t.agentId} size={26} badge={false} />
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <AgentName role={t.role} agentId={t.agentId} />
          </TooltipContent>
        </Tooltip>
      ))}
      {rest.length > 0 && (
        <span className="-ml-2 flex size-[26px] items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground tabular-nums ring-2 ring-card transition-[margin] duration-200 group-hover/stack:-ml-0.5">
          +{rest.length}
        </span>
      )}
    </div>
  );
}

export function GoalsPage() {
  const projects = useWorkProjects();
  const [open, setOpen] = useState(false);
  const hasProjects = (projects.data?.length ?? 0) > 0;
  const { members } = usePeople();
  // The project filter lives in the address (D108), so a filtered list can be shared.
  const [params, setParams] = useSearchParams();
  const projectId = params.get('project') ?? '';
  // Ten goals at a time (D84).
  const [page, setPage] = useState(0);
  const goals = useGoalPage({ page, pageSize: GOALS_PER_PAGE, projectId });
  const total = goals.data?.total ?? 0;
  // The last goal of the last page was deleted: go to the page that is still there.
  const last = Math.max(0, Math.ceil(total / GOALS_PER_PAGE) - 1);
  if (goals.data && !goals.isPlaceholderData && page > last) setPage(last);
  const pickProject = (id: string) => {
    setPage(0);
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        if (id) out.set('project', id);
        else out.delete('project');
        return out;
      },
      { replace: true },
    );
  };
  const shown = goals.data?.items ?? [];
  const any = total > 0 || !!projectId;
  // Cards (default) or a list, remembered in this browser.
  const [view, pickView] = useListView('worklyn.goalsView', 'cards');

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Goals</h1>
          <p className="mt-1 text-muted-foreground">
            Big outcomes, planned by the Manager and built by the team.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {any && <ViewSwitch value={view} onChange={pickView} label="Show goals as" />}
          {(projects.data?.length ?? 0) > 1 && any && (
            <Pick
              value={projectId}
              onChange={pickProject}
              options={[
                { value: '', label: 'All projects' },
                ...(projects.data ?? []).map((p) => projectOption(p)),
              ]}
              aria-label="Project"
              className={projectId ? 'w-44 border-primary/50' : 'w-44'}
            />
          )}
          {hasProjects && (
            <Button onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" />
              New goal
            </Button>
          )}
        </div>
      </header>

      {goals.isPending ? (
        <ListLoading rows={3} />
      ) : goals.isError ? (
        <p className="text-sm text-destructive">{errorMessage(goals.error)}</p>
      ) : !any ? (
        <SpotlightCard className="flex flex-col items-center gap-4 px-6 py-20 text-center">
          <EmptyMark icon={Target} />
          <div>
            <div className="text-lg font-semibold">No goals yet</div>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              Describe an outcome. You approve the plan before work starts.
            </p>
          </div>
          {hasProjects ? (
            <Button onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" />
              New goal
            </Button>
          ) : (
            <Button asChild variant="outline">
              <Link to="/projects">Create a project first</Link>
            </Button>
          )}
        </SpotlightCard>
      ) : total === 0 ? (
        <SpotlightCard className="flex flex-col items-center gap-3 px-6 py-14 text-center text-sm text-muted-foreground">
          No goals in this project yet.
          <Button variant="outline" size="sm" onClick={() => pickProject('')}>
            Show all projects
          </Button>
        </SpotlightCard>
      ) : view === 'list' ? (
        // One row per goal, like the Tasks list.
        <SpotlightCard className="divide-y overflow-clip p-0">
          {shown.map((g) => (
            <Link
              key={g.id}
              to={`/goals/${g.id}`}
              className="group flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-accent/40"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{g.title}</div>
                <div className="truncate text-xs text-muted-foreground">
                  <ProjectName id={g.projectId} name={g.projectName} /> · {timeAgo(g.updatedAt)}
                </div>
              </div>
              {members.length > 1 && (
                <div className="hidden shrink-0 items-center gap-2 md:flex">
                  <AssignedPair askedBy={null} assigneeId={g.assigneeId} />
                  <PeopleStack people={g.people} />
                </div>
              )}
              <div className="hidden w-40 shrink-0 sm:block">
                <div className="mb-1 text-right text-[11px] text-muted-foreground tabular-nums">
                  {g.progress.total
                    ? `${g.progress.merged}/${g.progress.total} merged`
                    : 'Not started'}
                </div>
                <ProgressBar merged={g.progress.merged} total={g.progress.total} />
              </div>
              <div className="w-28 shrink-0 text-right">
                <GoalStatusBadge status={g.status} />
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </Link>
          ))}
        </SpotlightCard>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {shown.map((g, i) => (
            <motion.div
              key={g.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i, 8) * 0.05 }}
            >
              <Link to={`/goals/${g.id}`} className="group block h-full">
                <SpotlightCard className="flex h-full flex-col gap-4 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <GoalStatusBadge status={g.status} />
                      <div className="mt-2 truncate text-base font-semibold">{g.title}</div>
                      <div className="text-xs text-muted-foreground">
                        <ProjectName id={g.projectId} name={g.projectName} /> ·{' '}
                        {timeAgo(g.updatedAt)}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {members.length > 1 && (
                        <>
                          <AssignedPair askedBy={null} assigneeId={g.assigneeId} />
                          <PeopleStack people={g.people} />
                        </>
                      )}
                      <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </div>
                  <div className="mt-auto">
                    <div className="mb-2 flex items-center justify-between">
                      <AgentStack tasks={g.tasks} />
                      <span className="text-xs text-muted-foreground">
                        {g.progress.total
                          ? `${g.progress.merged}/${g.progress.total} merged`
                          : 'Not started'}
                      </span>
                    </div>
                    <ProgressBar merged={g.progress.merged} total={g.progress.total} />
                  </div>
                </SpotlightCard>
              </Link>
            </motion.div>
          ))}
        </div>
      )}
      <Pager
        page={page}
        pageSize={GOALS_PER_PAGE}
        total={total}
        onPage={setPage}
        busy={goals.isPlaceholderData}
      />

      <NewGoalSheet open={open} onOpenChange={setOpen} />
    </div>
  );
}
