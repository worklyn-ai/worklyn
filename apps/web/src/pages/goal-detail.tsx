import { WorkRequestLinks } from '@/components/requests/work-request';
import { ProjectMark } from '@/components/projects/project-mark';
import { useState } from 'react';
import { ShareButton } from '@/components/share-button';
import { AlertTriangle, ArrowLeft, GitBranch, GitMerge, Loader2, RefreshCw } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import type { Goal, Task } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { DeleteButton } from '@/components/delete-button';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { GoalStatusBadge, ProgressBar } from '@/components/goals/goal-status';
import { PeopleStack, usePeople } from '@/components/people/people';
import { RunsOn } from '@/components/people/runs-on';
import { Markdown } from '@/components/chat/markdown';
import { LiveWorkflow } from '@/components/goals/goal-workflow';
import { TokenLimit } from '@/components/goals/token-limit';
import { ShipPanel } from '@/components/goals/ship-panel';
import { FixGoalCard } from '@/components/goals/fix-goal-card';
import { PlanEditor } from '@/components/goals/plan-editor';
import { ActivityTimeline } from '@/components/tasks/activity-timeline';
import { ConsoleView } from '@/components/tasks/console-view';
import { TryInMyFolder } from '@/components/tasks/try-in-my-folder';
import { Button } from '@/components/ui/button';
import { DetailLoading } from '@/components/ui/loading';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  useAcceptTask,
  useAssignGoal,
  useDeleteGoal,
  useGoal,
  useProjects,
  useRegeneratePlan,
  useMe,
  useTask,
  useTaskEvents,
} from '@/lib/queries';

function Planning({ goal }: { goal: Goal }) {
  const planTask = useTask(goal.planTaskId ?? '');
  const events = useTaskEvents(goal.planTaskId ?? '');
  const me = useMe().data;
  // Activity or Console, like a task's page; the same choice is remembered for both.
  const [view, setViewState] = useState<'activity' | 'console'>(() =>
    localStorage.getItem('worklyn.taskView') === 'console' ? 'console' : 'activity',
  );
  const setView = (v: 'activity' | 'console') => {
    setViewState(v);
    localStorage.setItem('worklyn.taskView', v);
  };
  const t = planTask.data;
  return (
    <SpotlightCard className="p-6">
      <div className="flex items-center gap-4">
        <AgentAvatar
          role="manager"
          size={56}
          state={planTask.data?.latestExecution?.agentState ?? 'thinking'}
        />
        <div>
          <h2 className="text-lg font-semibold">The Manager is planning</h2>
          <p className="text-sm text-muted-foreground">You review the plan next.</p>
        </div>
      </div>
      <div className="mt-5 border-t pt-4">
        <div className="mb-3 flex items-center justify-between">
          <div role="tablist" aria-label="Planning view" className="flex gap-1">
            {(['activity', 'console'] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-sm font-semibold transition-colors',
                  view === v
                    ? 'bg-accent text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {v === 'activity' ? 'Activity' : 'Console'}
              </button>
            ))}
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" />
            Live
          </span>
        </div>
        {view === 'activity' ? (
          <ActivityTimeline events={events.data?.events ?? []} live />
        ) : (
          <ConsoleView
            events={events.data?.events ?? []}
            live
            {...(t && {
              taskId: t.id,
              projectId: t.projectId,
              projectName: t.projectName,
              ownMachine: Boolean(me && t.latestExecution?.workerOwnerId === me.user.id),
            })}
          />
        )}
      </div>
    </SpotlightCard>
  );
}

function PlanningFailed({ goal }: { goal: Goal }) {
  const [feedback, setFeedback] = useState('');
  const regenerate = useRegeneratePlan();
  return (
    <SpotlightCard className="p-6">
      <div className="flex gap-4">
        <AgentAvatar role="manager" size={52} state="failed" />
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <AlertTriangle className="h-4 w-4 text-destructive" />
            Planning didn't work out
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{goal.error}</p>
          {goal.planTaskId && (
            <Link
              to={`/tasks/${goal.planTaskId}`}
              className="mt-2 inline-block text-xs text-primary hover:underline"
            >
              See what the Manager did
            </Link>
          )}
          <Textarea
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            rows={2}
            placeholder="Optional guidance for the next attempt"
            className="mt-4"
          />
          <Button
            className="mt-3"
            disabled={regenerate.isPending}
            onClick={() =>
              regenerate.mutate(
                { id: goal.id, feedback },
                { onError: (err) => toast.error(errorMessage(err)) },
              )
            }
          >
            {regenerate.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Try again
          </Button>
        </div>
      </div>
    </SpotlightCard>
  );
}

/** Try the whole goal (D85): its branch, with every merged task, in your project folder. */
function GoalTryIt({ goal }: { goal: Goal }) {
  const project = useProjects().data?.find((p) => p.id === goal.projectId);
  if (!project || goal.progress.merged === 0) return null;
  // Each person gets the goal branch in their own clone, by their own worker (D127).
  return (
    <div className="mt-4 max-w-xl">
      <TryInMyFolder
        kind="goal"
        id={goal.id}
        projectId={project.id}
        projectName={project.name}
        projectLocal={project.local}
        scripts={project.scripts}
        label="Try the whole goal in my folder"
      />
    </div>
  );
}

export function GoalDetailPage() {
  const { id = '' } = useParams();
  const goal = useGoal(id);
  const accept = useAcceptTask();
  const remove = useDeleteGoal();
  const assign = useAssignGoal();
  const navigate = useNavigate();
  const [acceptingId, setAcceptingId] = useState<string | null>(null);

  if (goal.isPending) return <DetailLoading />;
  if (goal.isError) return <p className="text-sm text-destructive">{errorMessage(goal.error)}</p>;
  const g = goal.data;

  const onAccept = (t: Task) => {
    setAcceptingId(t.id);
    accept.mutate(t.id, {
      onSuccess: (task) =>
        task.status === 'merged'
          ? toast.success(`Merged "${task.title}"`, {
              description: 'Dependent tasks can start now.',
            })
          : task.status === 'ready'
            ? toast.message('Conflict found', {
                description: 'The agent is resolving it with the latest goal branch.',
              })
            : toast.error('Merge conflict needs you', {
                description: task.latestExecution?.exitReason ?? undefined,
              }),
      onError: (err) => toast.error(errorMessage(err)),
      onSettled: () => setAcceptingId(null),
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <Link
        to="/goals"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        All goals
      </Link>

      <SpotlightCard className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <GoalStatusBadge status={g.status} />
          <div className="ml-auto flex shrink-0 gap-1">
            <ShareButton kind="goals" id={g.id} />
            <DeleteButton
              title="Delete this goal?"
              description={`"${g.title}", its plan and all ${g.tasks.length} of its tasks are deleted for everyone. Running agents are stopped first; git branches stay. This can't be undone.`}
              pending={remove.isPending}
              onConfirm={() =>
                remove.mutate(g.id, {
                  onSuccess: () => {
                    toast.success('Goal deleted');
                    void navigate('/goals');
                  },
                  onError: (err) => toast.error(errorMessage(err)),
                })
              }
            />
          </div>
        </div>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{g.title}</h1>
        <p className="mt-2 line-clamp-3 max-w-3xl text-sm whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
          {g.prompt}
        </p>
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <ProjectMark id={g.projectId} name={g.projectName} />
            {g.projectName}
          </span>
          <WorkRequestLinks goalId={g.id} />
          <span
            className="inline-flex items-center gap-1.5 font-mono"
            title="Named after who started it. It keeps this name when someone else continues the work."
          >
            <GitBranch className="h-3.5 w-3.5" />
            {g.branch}
            {g.baseBranch && (
              <>
                <span className="font-sans">from</span> {g.baseBranch}
              </>
            )}
          </span>
          {g.autoMerge && (
            <span
              className="inline-flex items-center gap-1.5"
              title="Finished tasks merge into the goal branch by themselves; you review the goal once."
            >
              <GitMerge className="h-3.5 w-3.5" />
              Auto-merge
            </span>
          )}
          <GoalPeople goal={g} />
        </div>
        {g.status !== 'shipped' && (
          <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
            <RunsOn
              projectId={g.projectId}
              value={g.assigneeId}
              askedBy={g.createdBy}
              pending={assign.isPending}
              onChange={(assigneeId) =>
                assign.mutate(
                  { id: g.id, assigneeId },
                  {
                    onSuccess: () =>
                      toast.success(
                        assigneeId ? 'Assigned: it runs on their machine' : 'Back with who asked',
                      ),
                    onError: (err) => toast.error(errorMessage(err)),
                  },
                )
              }
            />
            <TokenLimit goal={g} />
          </div>
        )}
        {g.brief.trim() && (
          <details className="mt-4 max-w-3xl rounded-lg border px-4 py-3 text-sm">
            <summary className="cursor-pointer select-none font-medium">
              Decisions every task gets
            </summary>
            <div className="mt-3">
              <Markdown text={g.brief} />
            </div>
          </details>
        )}
        <GoalTryIt goal={g} />
        {g.progress.total > 0 && (
          <div className="mt-4 max-w-md">
            <div className="mb-1.5 flex justify-between text-xs text-muted-foreground">
              <span>Progress</span>
              <span>
                {g.progress.merged} of {g.progress.total} tasks merged
              </span>
            </div>
            <ProgressBar merged={g.progress.merged} total={g.progress.total} />
          </div>
        )}
      </SpotlightCard>

      {g.status === 'planning' && <Planning goal={g} />}
      {g.status === 'planning_failed' && <PlanningFailed goal={g} />}
      {g.status === 'awaiting_approval' && g.plan?.plan && (
        <PlanEditor key={g.plan.id} goalId={g.id} plan={g.plan.plan} version={g.plan.version} />
      )}
      {(g.status === 'running' || g.status === 'completed' || g.status === 'shipped') && (
        <>
          {(g.status === 'completed' || g.status === 'shipped') && <ShipPanel goal={g} />}
          {g.status === 'completed' && <FixGoalCard goal={g} />}
          <SpotlightCard className="p-6">
            <h2 className="mb-4 font-semibold">Team</h2>
            <LiveWorkflow
              goal={g}
              managerState="idle"
              onAccept={onAccept}
              acceptingId={acceptingId}
            />
          </SpotlightCard>
        </>
      )}
    </div>
  );
}

/** Who is on the goal (D108), in a team of more than one. */
function GoalPeople({ goal }: { goal: Goal }) {
  const { members } = usePeople();
  if (members.length < 2 || goal.people.length === 0) return null;
  return (
    <span className="-my-1 inline-flex items-center gap-2">
      <PeopleStack people={goal.people} max={5} />
      <span>
        {goal.people.length} {goal.people.length === 1 ? 'person' : 'people'}
      </span>
    </span>
  );
}
