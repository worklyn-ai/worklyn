import { WorkRequestLinks } from '@/components/requests/work-request';
import { ProjectName } from '@/components/projects/project-mark';
import { useEffect, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  Coins,
  Cpu,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  Laptop,
  Loader2,
  Link2,
  MessageSquareReply,
  Puzzle,
  RotateCcw,
  Target,
  Square,
  Timer,
  ListChecks,
  HelpCircle,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { aiLabel, canReopen } from '@worklyn/shared';
import { AiPicker } from '@/components/ai/ai-picker';
import { AgentAvatar } from '@/components/agent-avatar';
import { DeleteButton } from '@/components/delete-button';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { PeopleCard, usePeople } from '@/components/people/people';
import { RunsOn } from '@/components/people/runs-on';
import { CloneReviewCard } from '@/components/clone/clone-review';
import { ActivityTimeline } from '@/components/tasks/activity-timeline';
import { ConsoleView } from '@/components/tasks/console-view';
import { ReworkDialog } from '@/components/tasks/rework-dialog';
import { DiffReview } from '@/components/tasks/diff-review';
import { TaskStatusBadge } from '@/components/tasks/task-status';
import { TryItCard } from '@/components/tasks/try-it-card';
import { ChecksCard, reportOf } from '@/components/tasks/checks-card';
import { SecretRequestCard } from '@/components/tasks/secret-request-card';
import { TaskNotes } from '@/components/tasks/task-notes';
import { AttemptsCard } from '@/components/tasks/attempts-card';
import { ShareButton } from '@/components/share-button';
import { Button } from '@/components/ui/button';
import { moodOf } from '@/lib/agent-mood';
import { errorMessage } from '@/lib/api';
import {
  useAcceptTask,
  useApproveTaskPlan,
  useDeleteTask,
  useMe,
  useMoveTaskToMe,
  useRetryTask,
  useTask,
  useTaskAction,
  useConversation,
  useTaskConversation,
  useAssignTask,
  useSetTaskAi,
  useTaskEvents,
  useTaskPeople,
  useWorkers,
} from '@/lib/queries';
import { ChatPanel } from '@/components/chat/chat-panel';
import { Markdown } from '@/components/chat/markdown';
import { useOnDesk } from '@/lib/on-desk';
import { cn } from '@/lib/utils';
import { AgentName } from '@/lib/agent-directory';
import { DetailLoading, Shimmer } from '@/components/ui/loading';

function formatDuration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

/** Elapsed time that ticks while the execution runs. */
function Elapsed({ start, end }: { start: string | null; end: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!start || end) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [start, end]);
  if (!start) return <>—</>;
  return <>{formatDuration((end ? new Date(end).getTime() : now) - new Date(start).getTime())}</>;
}

function Meta({ icon: Icon, children }: { icon: typeof Cpu; children: React.ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{children}</span>
    </span>
  );
}

/** A task's own chat (D69): ask about the work, or send changes as the next attempt. */
function TaskChat({
  taskId,
  projectId,
  projectName,
  className,
}: {
  taskId: string;
  projectId: string;
  projectName: string;
  className: string;
}) {
  const conv = useTaskConversation(taskId);
  if (conv.isPending) return <Shimmer className="h-96 rounded-xl" />;
  return (
    <ChatPanel
      conversationId={conv.data?.id ?? null}
      projectId={projectId}
      projectName={projectName}
      taskId={taskId}
      onConversation={() => void conv.refetch()}
      className={className}
    />
  );
}

/**
 * A skill session waiting for the person (D176): the agent ended its run with a question, which
 * is in the task's chat as options to click. Shown until it is answered.
 */
function WaitingQuestion({ taskId, onAnswer }: { taskId: string; onAnswer: () => void }) {
  const conv = useTaskConversation(taskId);
  const detail = useConversation(conv.data?.id ?? null);
  const last = detail.data?.messages.at(-1);
  if (!last || last.role !== 'assistant' || last.proposal?.kind !== 'choices') return null;
  if (last.proposalResult?.choice) return null;
  return (
    <SpotlightCard className="min-w-0 border-primary/40 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-primary">
            <HelpCircle className="h-4 w-4" />
            The agent is waiting for your answer
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{last.proposal.question}</p>
        </div>
        <Button size="sm" onClick={onAnswer}>
          Answer
        </Button>
      </div>
    </SpotlightCard>
  );
}

/** The agent's final message, formatted, and folded when it is long. */
function AgentSummary({ text, plan = false }: { text: string; plan?: boolean }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 700 || text.split('\n').length > 14;
  return (
    <SpotlightCard className="min-w-0 p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{plan ? 'Proposed plan' : 'Agent summary'}</h2>
        {long && open && (
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Show less
          </button>
        )}
      </div>
      <div
        className={cn(
          'relative mt-2 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]',
          long && !open && 'max-h-72 overflow-hidden',
        )}
      >
        <Markdown text={text} />
        {long && !open && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-card to-transparent" />
        )}
      </div>
      {long && !open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          Show more
        </button>
      )}
    </SpotlightCard>
  );
}

/** "· Dara's machine" after a machine's name (D108). */
function OwnerNote({ userId }: { userId: string }) {
  const { lookup, members } = usePeople();
  if (members.length < 2) return null;
  const p = lookup(userId);
  if (p.former) return null;
  return <span className="opacity-70"> · {p.me ? 'your machine' : `${p.name}'s machine`}</span>;
}

/** "details" is the side column, as a tab where a pane of the desktop has no room for it. */
type View = 'activity' | 'console' | 'chat' | 'details';
const VIEW_NAMES: Record<View, string> = {
  activity: 'Activity',
  console: 'Console',
  chat: 'Chat',
  details: 'Details',
};

const WEB_VIEWS: View[] = ['activity', 'console', 'chat'];
const DESK_VIEWS: View[] = [...WEB_VIEWS, 'details'];

const Plain = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={className}>{children}</div>
);

export function TaskDetailPage() {
  const { id = '' } = useParams();
  const task = useTask(id);
  const events = useTaskEvents(id);
  const people = useTaskPeople(id);
  const cancel = useTaskAction('cancel');
  const retryOn = useRetryTask();
  const moveToMe = useMoveTaskToMe();
  const { data: me } = useMe();
  // "Continue on my machine" (D83) needs one of your own workers online.
  const myWorkers = (useWorkers().data ?? []).filter(
    (w) => w.online && w.owner?.id === me?.user.id,
  );
  const myWorkerOnline = myWorkers.length > 0;
  const setAi = useSetTaskAi();
  const assign = useAssignTask();
  const team = usePeople();
  const accept = useAcceptTask();
  const approvePlan = useApproveTaskPlan();
  const remove = useDeleteTask();
  const navigate = useNavigate();
  const [reworkOpen, setReworkOpen] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  // Activity or Console is remembered (D123); Chat always starts closed.
  const desk = useOnDesk();
  const [view, setViewState] = useState<View>(() =>
    localStorage.getItem('worklyn.taskView') === 'console' ? 'console' : 'activity',
  );
  const setView = (v: View) => {
    setViewState(v);
    if (v === 'activity' || v === 'console') localStorage.setItem('worklyn.taskView', v);
  };

  if (task.isPending) return <DetailLoading />;
  if (task.isError) return <p className="text-sm text-destructive">{errorMessage(task.error)}</p>;

  const t = task.data;
  const e = t.latestExecution;
  // Taking a waiting task helps only when a machine of yours has its AI, ready to work (D258).
  const canTakeIt = myWorkers.some((w) =>
    w.engines.some((x) => (!t.ai.engine || x.id === t.ai.engine) && !x.pausedUntil),
  );
  const active = t.status === 'ready' || t.status === 'running';
  const totalAdds = e?.changes.reduce((n, c) => n + c.additions, 0) ?? 0;
  const totalDels = e?.changes.reduce((n, c) => n + c.deletions, 0) ?? 0;

  const act = (action: typeof cancel, verb: string) =>
    action.mutate(t.id, {
      onSuccess: () => toast.success(verb),
      onError: (err) => toast.error(errorMessage(err)),
    });

  // On the desktop the work fills the pane; the cards around it become plain parts.
  const Card = desk ? Plain : SpotlightCard;
  const heightClass = desk ? 'min-h-0 flex-1' : 'max-h-[70vh] lg:max-h-none lg:min-h-0 lg:flex-1';
  return (
    <div className={cn('flex min-w-0 flex-col', desk ? 'h-full' : 'gap-6')}>
      {!desk && (
        <Link
          to="/tasks"
          className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          All tasks
        </Link>
      )}

      <Card
        className={cn(
          // The buttons go below the title when both don't fit beside each other.
          'flex min-w-0 flex-col md:flex-row md:flex-wrap',
          desk
            ? 'max-h-1/2 shrink-0 gap-3 overflow-y-auto border-b px-4 py-3 md:items-start'
            : 'gap-5 p-6 md:items-center',
        )}
      >
        <AgentAvatar
          role={t.role}
          agentId={t.agentId}
          state={moodOf(t)}
          size={desk ? 44 : 72}
          {...(desk && { className: 'hidden md:block' })}
        />
        <div className="min-w-0 flex-1 md:basis-96">
          <div className="flex flex-wrap items-center gap-2">
            <TaskStatusBadge status={t.status} />
            <span className="text-xs text-muted-foreground">
              <AgentName role={t.role} agentId={t.agentId} />
              {e && e.attempt > 1 && ` · attempt ${e.attempt}`}
            </span>
          </div>
          <h1
            className={cn(
              'font-semibold tracking-tight [overflow-wrap:anywhere]',
              desk ? 'mt-1 text-base' : 'mt-2 text-2xl',
            )}
          >
            {t.title}
          </h1>
          {e?.waitReason && (
            <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-warning">
              <Puzzle className="h-3.5 w-3.5 shrink-0" />
              {e.waitReason}
              {/^Waiting for a worker with/.test(e.waitReason)
                ? '. Install it on a worker and restart that worker.'
                : ''}
            </p>
          )}
          <div className={cn('flex flex-wrap gap-y-2', desk ? 'mt-1.5 gap-x-4' : 'mt-3 gap-x-5')}>
            <span className="text-xs text-muted-foreground">
              <ProjectName id={t.projectId} name={t.projectName} />
            </span>
            <WorkRequestLinks {...(t.goalId ? { goalId: t.goalId } : { taskId: t.id })} />
            {t.goalId && (
              <Link to={`/goals/${t.goalId}`} className="hover:text-foreground">
                <Meta icon={Target}>Part of a goal</Meta>
              </Link>
            )}
            {t.flow && (
              <span
                title={t.flow.error ?? undefined}
                className={t.flow.error ? 'text-destructive' : undefined}
              >
                <Meta icon={Link2}>
                  {t.flow.error
                    ? 'Flow sync issue'
                    : t.flow.taskId
                      ? 'Synced to Flow'
                      : 'Syncing to Flow…'}
                </Meta>
              </span>
            )}
            <span title="Named after who started it. It keeps this name when someone else continues the work.">
              <Meta icon={GitBranch}>
                <span className="font-mono">{t.branch}</span>
                {t.baseBranch && (
                  <>
                    {' '}
                    from <span className="font-mono">{t.baseBranch}</span>
                  </>
                )}
              </Meta>
            </span>
            {e?.workerName && (
              <Meta icon={Cpu}>
                {e.workerName}
                {e.workerOwnerId && <OwnerNote userId={e.workerOwnerId} />}
              </Meta>
            )}
            <span
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
              title={
                e?.engine ? `Last run: ${aiLabel({ engine: e.engine, model: e.model })}` : undefined
              }
            >
              <AiPicker
                value={t.ai}
                title="AI for the next run"
                automatic="The agent's or workspace's AI"
                allowCustom
                disabled={setAi.isPending}
                className="-my-1 h-6"
                onChange={(ai) =>
                  setAi.mutate(
                    { id: t.id, ai },
                    {
                      onSuccess: () => toast.success('The next run uses this AI'),
                      onError: (err) => toast.error(errorMessage(err)),
                    },
                  )
                }
              />
            </span>
            <Meta icon={Timer}>
              <Elapsed start={e?.startedAt ?? null} end={e?.endedAt ?? null} />
            </Meta>
            {e?.costUsd !== null && e?.costUsd !== undefined && (
              <Meta icon={Coins}>
                ${e.costUsd.toFixed(3)} · {(e.tokensIn ?? 0).toLocaleString()} in /{' '}
                {(e.tokensOut ?? 0).toLocaleString()} out
              </Meta>
            )}
          </div>
          {t.kind === 'work' && !['merged', 'accepted', 'cancelled'].includes(t.status) && (
            <div className="mt-3">
              <RunsOn
                projectId={t.projectId}
                value={t.assignedHere ? t.assigneeId : null}
                askedBy={t.askedBy}
                inheritedLabel={
                  t.goalId
                    ? `Same as the goal${
                        t.assigneeId && !t.assignedHere
                          ? ` (${team.lookup(t.assigneeId).name})`
                          : ''
                      }`
                    : undefined
                }
                pending={assign.isPending}
                onChange={(assigneeId) =>
                  assign.mutate(
                    { id: t.id, assigneeId },
                    {
                      onSuccess: () =>
                        toast.success(
                          assigneeId ? 'Assigned: it runs on their machine' : 'Assignment cleared',
                        ),
                      onError: (err) => toast.error(errorMessage(err)),
                    },
                  )
                }
              />
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2 md:shrink-0">
          {t.kind === 'work' && <ShareButton kind="tasks" id={t.id} />}
          {active && (
            <Button
              variant="outline"
              onClick={() => act(cancel, 'Cancelling…')}
              disabled={cancel.isPending}
            >
              <Square className="h-3.5 w-3.5" />
              Cancel
            </Button>
          )}
          {t.kind === 'work' &&
            (['review', 'merge_conflict', 'failed'].includes(t.status) || canReopen(t)) && (
              <Button variant="outline" onClick={() => setReworkOpen(true)}>
                <MessageSquareReply className="h-3.5 w-3.5" />
                Request changes
              </Button>
            )}
          {/* Merged into its goal (D161): fixes go to the goal, as a new task on its branch. */}
          {t.kind === 'work' && t.goalId && t.status === 'merged' && (
            <Button variant="outline" asChild>
              <Link to={`/goals/${t.goalId}#fix`}>
                <MessageSquareReply className="h-3.5 w-3.5" />
                Found a problem?
              </Link>
            </Button>
          )}
          {/* A proposed plan (D155): approve it, or request changes for a new plan. */}
          {t.kind === 'work' && t.status === 'review' && e?.planOnly && (
            <Button
              disabled={approvePlan.isPending}
              onClick={() =>
                approvePlan.mutate(
                  { id: t.id },
                  {
                    onSuccess: () => toast.success('Plan approved: the agent is doing the work'),
                    onError: (err) => toast.error(errorMessage(err)),
                  },
                )
              }
            >
              <ListChecks className="h-3.5 w-3.5" />
              Approve plan
            </Button>
          )}
          {t.kind === 'work' &&
            !e?.planOnly &&
            (t.status === 'review' || t.status === 'merge_conflict') && (
              <Button
                disabled={accept.isPending}
                onClick={() =>
                  accept.mutate(t.id, {
                    onSuccess: (task) =>
                      task.status === 'merged'
                        ? toast.success('Merged into the goal branch')
                        : task.status === 'accepted'
                          ? toast.success('Accepted')
                          : task.status === 'ready'
                            ? toast.message('Conflict found', {
                                description:
                                  'The agent is resolving it with the latest goal branch.',
                              })
                            : toast.error('Merge conflict needs you'),
                    onError: (err) => toast.error(errorMessage(err)),
                  })
                }
              >
                <GitMerge className="h-3.5 w-3.5" />
                {t.status === 'merge_conflict'
                  ? 'Let the agent settle it'
                  : t.goalId
                    ? 'Accept & merge'
                    : 'Accept'}
              </Button>
            )}
          {t.kind === 'work' && !t.goalId && (
            <DeleteButton
              title="Delete this task?"
              description={
                active
                  ? "The agent is stopped first. The task, its runs and its chat are deleted for everyone; its git branch stays. This can't be undone."
                  : "The task, its runs and its chat are deleted for everyone; its git branch stays. This can't be undone."
              }
              pending={remove.isPending}
              onConfirm={() =>
                remove.mutate(t.id, {
                  onSuccess: () => {
                    toast.success('Task deleted');
                    void navigate('/tasks');
                  },
                  onError: (err) => toast.error(errorMessage(err)),
                })
              }
            />
          )}
          {/* Waiting for a machine, e.g. every one hit its usage limit (D108): take it now. */}
          {t.status === 'ready' && e?.status === 'queued' && e.waitReason && canTakeIt && (
            <Button
              title="Runs it on your own machine, signed in to its coding AI. It continues from the work saved on the branch."
              onClick={() =>
                retryOn.mutate(
                  { id: t.id, onMyMachine: true },
                  {
                    onSuccess: () =>
                      toast.success('Continuing on your machine', {
                        description: 'With your own AI account, from the saved work.',
                      }),
                    onError: (err) => toast.error(errorMessage(err)),
                  },
                )
              }
              disabled={retryOn.isPending}
            >
              <Laptop className="h-3.5 w-3.5" />
              Continue on my machine
            </Button>
          )}
          {/* Your task runs on someone else's machine and yours is back (D139). */}
          {t.kind === 'work' &&
            t.askedBy === me?.user.id &&
            (e?.status === 'running' || e?.status === 'leased') &&
            e.workerOwnerId !== me?.user.id &&
            myWorkerOnline && (
              <Button
                variant="outline"
                title={`Stops it on ${e.workerName ?? 'the other machine'} with its work saved, then carries on on your machine, with your AI account.`}
                onClick={() =>
                  moveToMe.mutate(t.id, {
                    onSuccess: () =>
                      toast.success('Moved to your machine', {
                        description: 'It carries on from the work saved so far.',
                      }),
                    onError: (err) => toast.error(errorMessage(err)),
                  })
                }
                disabled={moveToMe.isPending}
              >
                {moveToMe.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Laptop className="h-3.5 w-3.5" />
                )}
                {moveToMe.isPending ? 'Saving its work…' : 'Move to my machine'}
              </Button>
            )}
          {(t.status === 'failed' || t.status === 'cancelled') && (
            <>
              <Button
                variant={myWorkerOnline ? 'outline' : 'default'}
                onClick={() =>
                  retryOn.mutate(
                    { id: t.id, onMyMachine: false },
                    {
                      onSuccess: () => toast.success('Retrying as a new attempt'),
                      onError: (err) => toast.error(errorMessage(err)),
                    },
                  )
                }
                disabled={retryOn.isPending}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry
              </Button>
              {myWorkerOnline && (
                <Button
                  title="Runs the next attempt on your own machine, signed in to its coding AI. It continues from the work saved on the branch."
                  onClick={() =>
                    retryOn.mutate(
                      { id: t.id, onMyMachine: true },
                      {
                        onSuccess: () =>
                          toast.success('Continuing on your machine', {
                            description: 'With your own AI account, from the saved work.',
                          }),
                        onError: (err) => toast.error(errorMessage(err)),
                      },
                    )
                  }
                  disabled={retryOn.isPending}
                >
                  <Laptop className="h-3.5 w-3.5" />
                  Continue on my machine
                </Button>
              )}
            </>
          )}
        </div>
      </Card>

      {/* What the agent needs from a person is above the views: in a narrow pane the side column
          is behind "Details", and the question was easy to miss (D260). */}
      <div className={cn('flex shrink-0 flex-col gap-3 empty:hidden', desk && 'px-4 pt-3')}>
        {t.status === 'review' && view !== 'chat' && (
          <WaitingQuestion taskId={t.id} onAnswer={() => setView('chat')} />
        )}
        <SecretRequestCard task={t} />
      </div>

      {/* items-start: the side column never stretches the activity card. On wide screens the
          activity card fills the window height, with one scroll area inside. */}
      <div
        className={cn(
          'grid grid-cols-1',
          desk
            ? 'min-h-0 flex-1 grid-rows-1 lg:grid-cols-[minmax(0,1fr)_320px]'
            : 'items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]',
        )}
      >
        <Card
          className={cn(
            'flex min-w-0 flex-col',
            desk ? 'min-h-0 px-4 pt-3 pb-4' : 'p-5 lg:h-[calc(100dvh-9rem)] lg:min-h-[28rem]',
            desk && view === 'details' && 'max-lg:pb-0',
          )}
        >
          <div className="mb-3 flex shrink-0 items-center justify-between">
            <div role="tablist" aria-label="Task view" className="flex gap-1">
              {(desk ? DESK_VIEWS : WEB_VIEWS).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-sm font-semibold transition-colors',
                    v === 'details' && 'lg:hidden',
                    view === v
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {VIEW_NAMES[v]}
                </button>
              ))}
            </div>
            {active && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success">
                <motion.span
                  className="h-1.5 w-1.5 rounded-full bg-success"
                  animate={{ opacity: [1, 0.3, 1] }}
                  transition={{ duration: 1.2, repeat: Infinity }}
                />
                Live
              </span>
            )}
          </div>
          {view === 'details' && (
            // In a wide pane the details stand beside it, so this is the activity again.
            <ActivityTimeline
              events={events.data?.events ?? []}
              live={active}
              heightClass="hidden min-h-0 flex-1 lg:block"
            />
          )}
          {view === 'details' ? null : view === 'activity' ? (
            <ActivityTimeline
              events={events.data?.events ?? []}
              live={active}
              heightClass={heightClass}
            />
          ) : view === 'console' ? (
            <ConsoleView
              events={events.data?.events ?? []}
              live={active}
              taskId={t.id}
              projectId={t.projectId}
              projectName={t.projectName}
              ownMachine={Boolean(me && e?.workerOwnerId === me.user.id)}
              heightClass={heightClass}
            />
          ) : (
            <TaskChat
              taskId={t.id}
              projectId={t.projectId}
              projectName={t.projectName}
              className={
                desk
                  ? '-mx-4 -mb-4 min-h-0 flex-1'
                  : '-mx-5 -mb-5 h-[620px] lg:h-auto lg:min-h-0 lg:flex-1'
              }
            />
          )}
        </Card>

        <div
          className={cn(
            'flex min-w-0 flex-col',
            desk ? 'desk-side min-h-0 overflow-y-auto lg:border-l' : 'gap-6',
            desk && view !== 'details' && 'hidden lg:flex',
          )}
        >
          {e?.exitReason &&
            (t.status === 'failed' ||
              t.status === 'cancelled' ||
              t.status === 'merge_conflict') && (
              <SpotlightCard className="min-w-0 border-destructive/30 p-5">
                <h2 className="text-sm font-semibold text-destructive">Why it stopped</h2>
                <p className="mt-2 max-h-72 overflow-y-auto text-sm whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
                  {e.exitReason}
                </p>
              </SpotlightCard>
            )}

          {e?.feedback && (
            <SpotlightCard className="border-primary/30 p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-primary">
                <MessageSquareReply className="h-4 w-4" />
                {/^(Your previous attempt|Continue this task\.)/.test(e.feedback)
                  ? `Carrying on in attempt ${e.attempt}`
                  : e.feedback.startsWith('You checked this work before')
                    ? `Checked again in attempt ${e.attempt}`
                    : e.feedback.startsWith('Your question: ')
                      ? `Your answer for attempt ${e.attempt}`
                      : `Your feedback for attempt ${e.attempt}`}
              </h2>
              <p className="mt-2 text-sm whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
                {e.feedback}
              </p>
            </SpotlightCard>
          )}

          {t.kind === 'work' && <CloneReviewCard task={t} />}
          <TryItCard task={t} events={events.data?.events ?? []} />

          <ChecksCard task={t} />
          {e?.summary && <AgentSummary text={reportOf(t)} plan={e.planOnly} />}
          <TaskNotes task={t} />

          <SpotlightCard className="min-w-0 p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Changes</h2>
              {e && e.changes.length > 0 && (
                <span className="flex items-center gap-2 font-mono text-xs">
                  <span className="text-success">+{totalAdds}</span>
                  <span className="text-destructive">−{totalDels}</span>
                  {t.kind === 'work' && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 font-sans"
                      onClick={() => setDiffOpen(true)}
                    >
                      Review diff
                    </Button>
                  )}
                </span>
              )}
            </div>
            {e && e.changes.length > 0 ? (
              <ul className="mt-3 flex flex-col gap-1">
                {e.changes.map((c) => (
                  <li key={c.path} className="flex items-center gap-2 text-xs">
                    <FileDiff className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate font-mono" title={c.path}>
                      {c.path}
                    </span>
                    <span className="font-mono text-success">+{c.additions}</span>
                    <span className="font-mono text-destructive">−{c.deletions}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">
                {active
                  ? 'Changes appear when the agent finishes.'
                  : e?.planOnly
                    ? 'A plan changes no files: approve it to have the agent do the work.'
                    : t.kind === 'work' && e?.status === 'succeeded'
                      ? 'No files changed, so there is nothing to review or open as a pull request. What the agent did (in Jira, Flow or another service) is in its summary.'
                      : 'No file changes.'}
              </p>
            )}
            {e?.headSha && (
              <div className="mt-4 border-t pt-3">
                <Meta icon={GitCommitHorizontal}>
                  <span className="font-mono">{e.headSha.slice(0, 10)}</span>
                </Meta>
              </div>
            )}
          </SpotlightCard>

          <AttemptsCard task={t} />

          <PeopleCard people={people.data ?? []} />
        </div>
      </div>

      <DiffReview
        taskId={t.id}
        open={diffOpen}
        onClose={() => setDiffOpen(false)}
        canComment={['review', 'merge_conflict', 'failed'].includes(t.status)}
      />
      <ReworkDialog
        task={reworkOpen ? { id: t.id, title: t.title, role: t.role } : null}
        onClose={() => setReworkOpen(false)}
      />
    </div>
  );
}
