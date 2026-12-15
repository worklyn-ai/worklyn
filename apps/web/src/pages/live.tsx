import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ListTree, Maximize2, MonitorPlay, Pin, PinOff, SquareTerminal, X } from 'lucide-react';
import { Link } from 'react-router';
import { type Task } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { EmptyMark } from '@/components/effects/empty-mark';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { ActivityTimeline } from '@/components/tasks/activity-timeline';
import { ConsoleView } from '@/components/tasks/console-view';
import { TaskStatusBadge } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { useMe, useTaskEvents, useTaskPage } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { AgentName } from '@/lib/agent-directory';

const MAX_PANES = 4;

/** How each pane shows its run (D180): like a terminal (default), or as a list of steps. */
type LiveView = 'terminal' | 'activity';
const VIEW_KEY = 'worklyn.live.view';

function useLiveView(): [LiveView, (v: LiveView) => void] {
  const [view, setView] = useState<LiveView>(() =>
    localStorage.getItem(VIEW_KEY) === 'activity' ? 'activity' : 'terminal',
  );
  return [
    view,
    (v) => {
      setView(v);
      localStorage.setItem(VIEW_KEY, v);
    },
  ];
}

/** The Terminal / Activity switch, top right of the page. */
function LiveViewSwitch({ value, onChange }: { value: LiveView; onChange: (v: LiveView) => void }) {
  const options = [
    { id: 'terminal', label: 'Terminal', Icon: SquareTerminal },
    { id: 'activity', label: 'Activity', Icon: ListTree },
  ] as const;
  return (
    <div
      role="radiogroup"
      aria-label="Show agents' work as"
      className="flex h-9 shrink-0 items-center gap-0.5 rounded-md border p-0.5"
    >
      {options.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={cn(
            'flex h-full items-center gap-1.5 rounded px-2.5 text-sm transition-colors',
            value === id
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon className="h-4 w-4" />
          {label}
        </button>
      ))}
    </div>
  );
}

function Pane({
  task,
  pinned,
  onTogglePin,
  view,
}: {
  task: Task;
  pinned: boolean;
  onTogglePin: () => void;
  view: LiveView;
}) {
  const events = useTaskEvents(task.id);
  const { data: me } = useMe();
  const live = task.status === 'running' || task.status === 'ready';
  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ type: 'spring', stiffness: 260, damping: 26 }}
      className="min-w-0"
    >
      <SpotlightCard className={cn('flex h-full flex-col p-4', live && 'border-success/40')}>
        <div className="flex items-center gap-3">
          <AgentAvatar
            role={task.role}
            agentId={task.agentId}
            size={36}
            state={
              live
                ? (task.latestExecution?.agentState ?? 'thinking')
                : task.status === 'review'
                  ? 'waiting_review'
                  : 'idle'
            }
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{task.title}</div>
            <div className="truncate text-[11px] text-muted-foreground">
              <AgentName role={task.role} agentId={task.agentId} /> · {task.projectName}
              {task.latestExecution?.workerName && ` · ${task.latestExecution.workerName}`}
            </div>
          </div>
          {live && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
              </span>
              Live
            </span>
          )}
          <TaskStatusBadge status={task.status} />
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={onTogglePin}
            aria-label={pinned ? 'Unpin' : 'Pin to the split view'}
          >
            {pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" asChild>
            <Link to={`/tasks/${task.id}`} aria-label="Open task">
              <Maximize2 className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
        <div className="mt-3 flex-1 border-t pt-2">
          {view === 'terminal' ? (
            <ConsoleView
              events={events.data?.events ?? []}
              live={live}
              taskId={task.id}
              projectId={task.projectId}
              projectName={task.projectName}
              ownMachine={Boolean(me && task.latestExecution?.workerOwnerId === me.user.id)}
              heightClass="h-[38vh]"
            />
          ) : (
            <ActivityTimeline
              events={events.data?.events ?? []}
              live={live}
              heightClass="h-[38vh]"
            />
          )}
        </div>
      </SpotlightCard>
    </motion.div>
  );
}

/** Split view (concept C6): up to four agents side by side, each streaming live. */
export function LivePage() {
  // The 50 most recently active tasks (D84).
  const page = useTaskPage({ page: 0, pageSize: 50 });
  const tasks = { data: page.data?.items };
  const [pinned, setPinned] = useState<string[]>([]);
  const [view, setView] = useLiveView();
  const work = useMemo(
    () => (tasks.data ?? []).filter((t) => t.kind === 'work' || t.status === 'running'),
    [tasks.data],
  );

  // Pinned tasks first, then whatever is running now, newest first.
  const panes = useMemo(() => {
    const byId = new Map(work.map((t) => [t.id, t]));
    const chosen = pinned.map((id) => byId.get(id)).filter((t): t is Task => Boolean(t));
    for (const t of work) {
      if (chosen.length >= MAX_PANES) break;
      if (!chosen.includes(t) && (t.status === 'running' || t.status === 'ready')) chosen.push(t);
    }
    return chosen.slice(0, MAX_PANES);
  }, [work, pinned]);

  const togglePin = (id: string) =>
    setPinned((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-MAX_PANES)));
  const candidates = work.filter((t) => !panes.some((p) => p.id === t.id)).slice(0, 12);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Live</h1>
          <p className="mt-1 text-muted-foreground">
            Watch up to four agents side by side. Running agents appear automatically; pin any task
            to keep it here.
          </p>
        </div>
        <LiveViewSwitch value={view} onChange={setView} />
      </header>

      {panes.length === 0 ? (
        <SpotlightCard className="flex flex-col items-center gap-4 px-6 py-16 text-center">
          <EmptyMark icon={MonitorPlay} />
          <div>
            <div className="text-lg font-semibold">No agents running</div>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              Start a task or approve a plan, or pin a recent task below to replay its activity.
            </p>
          </div>
        </SpotlightCard>
      ) : (
        <div className={cn('grid gap-4', panes.length > 1 && 'lg:grid-cols-2')}>
          <AnimatePresence initial={false}>
            {panes.map((t) => (
              <Pane
                key={t.id}
                task={t}
                pinned={pinned.includes(t.id)}
                onTogglePin={() => togglePin(t.id)}
                view={view}
              />
            ))}
          </AnimatePresence>
        </div>
      )}

      {candidates.length > 0 && (
        <div>
          <div className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground/70">
            Recent tasks
          </div>
          <div className="flex flex-wrap gap-2">
            {candidates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => togglePin(t.id)}
                className="inline-flex max-w-xs items-center gap-2 rounded-full border bg-background/40 py-1 pl-1 pr-3 text-xs transition-colors hover:bg-accent"
              >
                <AgentAvatar role={t.role} agentId={t.agentId} size={20} />
                <span className="truncate">{t.title}</span>
                <Pin className="h-3 w-3 shrink-0 text-muted-foreground" />
              </button>
            ))}
            {pinned.length > 0 && (
              <button
                type="button"
                onClick={() => setPinned([])}
                className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" />
                Clear pins
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
