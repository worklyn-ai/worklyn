import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  GitBranch,
  GitMerge,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  AGENT_ROLE_LABELS,
  AUTO_AI,
  aiLabel,
  planLevels,
  type AgentState,
  type Goal,
  type Plan,
  type PlanTask,
  type Task,
} from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { AiPicker } from '@/components/ai/ai-picker';
import { FlowCanvas, type FlowEdge, type FlowNode } from '@/components/flow/flow-canvas';
import { hasFindings, RepairButton } from '@/components/tasks/checks-card';
import { TaskStatusBadge } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pick } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { moodOf } from '@/lib/agent-mood';
import { errorMessage } from '@/lib/api';
import { AgentName, useAgentDirectory } from '@/lib/agent-directory';
import {
  useAddGoalTask,
  useRemoveGoalTask,
  useRetryTask,
  useSetGoalAutoMerge,
  useSetTaskAi,
  useTaskAction,
  useUpdateGoalTask,
} from '@/lib/queries';
import { cn } from '@/lib/utils';

/*
 * A goal as an editable workflow (D102): the Manager on the left, tasks in dependency columns,
 * a line for each "waits for". Before approval everything is a draft; once the goal runs,
 * tasks that have not started can still change, new ones can be added, and started work is
 * shown as it is, with its actions.
 */

/** Why a task is where it is, when its status alone doesn't say it (D261, D262). */
function noteOf(t: Task): string | null {
  if (hasFindings(t)) return 'Found problems';
  if (t.status === 'review' && t.latestExecution?.tests?.ok === false) return 'Tests fail';
  if (t.status === 'pending' && t.latestExecution) return 'Checks again';
  return null;
}

const MANAGER = '__manager__';
const NEW = '__new__';
const CARD_W = 240;
const COL_GAP = 110;
const ROW_H = 168;
const ROLES = ['architect', 'backend', 'frontend', 'qa'] as const;

type Draft = PlanTask;

/* ---------- Shared helpers ---------- */

/** Not run yet: waiting on others, or queued and not picked up by a machine (as the server). */
export function isUnstarted(t: Task): boolean {
  if (t.status === 'pending') return true;
  const e = t.latestExecution;
  return t.status === 'ready' && !!e && e.status === 'queued' && e.attempt === 1;
}

/** Where each card starts: Manager, then one column per dependency level. */
function layout(
  items: { key: string; dependsOn: string[] }[],
): Map<string, { x: number; y: number }> {
  const levels = planLevels(items) ?? new Map<string, number>();
  const cols: string[][] = [];
  for (const t of items) (cols[levels.get(t.key) ?? 0] ??= []).push(t.key);
  const at = new Map<string, { x: number; y: number }>();
  cols.forEach((col, c) =>
    col.forEach((key, r) =>
      at.set(key, {
        x: 112 + COL_GAP + c * (CARD_W + COL_GAP),
        y: (r - (col.length - 1) / 2) * ROW_H - 62,
      }),
    ),
  );
  return at;
}

/** Why `to` can't wait for `from`, or null. */
function linkProblem(
  items: { key: string; dependsOn: string[] }[],
  from: string,
  to: string,
): string | null {
  if (to === MANAGER) return 'Nothing leads into the Manager';
  const target = items.find((t) => t.key === to);
  if (!target) return null;
  if (target.dependsOn.includes(from)) return 'Already linked';
  if (target.dependsOn.length >= 20) return 'A task can wait for at most 20 others';
  const next = items.map((t) => (t.key === to ? { ...t, dependsOn: [...t.dependsOn, from] } : t));
  return planLevels(next) ? null : 'That would make tasks wait for each other in a loop';
}

function nextKey(keys: string[]): string {
  let n = keys.length + 1;
  while (keys.includes(`task-${n}`)) n++;
  return `task-${n}`;
}

const blankTask = (key: string, dependsOn: string[] = []): Draft => ({
  key,
  title: 'New task',
  role: 'backend',
  agent: null,
  description: '',
  acceptanceCriteria: [],
  dependsOn,
});

function ManagerCard({ state }: { state: AgentState }) {
  return (
    <div className="flex w-28 flex-col items-center gap-2 rounded-2xl border bg-card/95 px-3 py-4 shadow-xs">
      <AgentAvatar role="manager" size={52} state={state} />
      <span className="text-xs font-medium text-muted-foreground">Manager</span>
    </div>
  );
}

/** A task on the canvas. */
function TaskCard({
  draft,
  agentId,
  task,
  problem,
  ghost,
  footer,
  onAddAfter,
}: {
  draft: Pick<Draft, 'key' | 'title' | 'role' | 'ai' | 'quick'>;
  agentId: string | null;
  task?: Task;
  problem?: string | null;
  ghost?: boolean;
  footer?: ReactNode;
  /** Shows a "+" on the right edge: a new task that waits for this one (D129). */
  onAddAfter?: () => void;
}) {
  const ai = task ? task.ai : draft.ai;
  const quick = task ? task.quick : !!draft.quick;
  const locked = task && !isUnstarted(task);
  return (
    <div
      className={cn(
        'group relative w-60 rounded-2xl border bg-card/95 p-4 shadow-xs transition-colors',
        task?.status === 'running' && 'border-running/50',
        task?.status === 'review' && 'border-warning/40',
        task?.status === 'merged' && 'border-success/30',
        (task?.status === 'failed' || task?.status === 'merge_conflict') && 'border-destructive/40',
        problem && 'border-destructive/50',
        ghost && 'border-dashed border-primary/50 bg-primary/5',
      )}
    >
      <div className="flex items-start gap-3">
        <AgentAvatar
          role={draft.role}
          agentId={agentId}
          size={40}
          state={task ? moodOf(task) : 'idle'}
        />
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-sm leading-snug font-semibold">
            {draft.title || 'Untitled task'}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="min-w-0 truncate">
              <AgentName role={draft.role} agentId={agentId} />
              {ai?.engine && <> · {aiLabel(ai, true)}</>}
            </span>
            {quick && (
              <span
                title="Quick task: runs on the fastest model when none is picked"
                className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-warning/15 px-1.5 py-px text-[10px] font-medium text-amber-700 dark:text-warning"
              >
                <Zap className="size-2.5" aria-hidden />
                Quick
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        {task ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <TaskStatusBadge status={task.status} />
            {noteOf(task) && (
              <span className="truncate text-[11px] text-muted-foreground">{noteOf(task)}</span>
            )}
          </span>
        ) : problem ? (
          <span className="truncate text-[11px] text-destructive">{problem}</span>
        ) : ghost ? (
          <span className="text-[11px] text-primary">Not added yet</span>
        ) : (
          <span className="text-[11px] text-muted-foreground">Planned</span>
        )}
        <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[10px] text-muted-foreground">
          {locked ? (
            <Lock className="size-3 shrink-0" aria-label="Started: kept as it is" />
          ) : (
            <GitBranch className="size-3 shrink-0" aria-hidden />
          )}
          <span className="truncate">{draft.key}</span>
        </span>
      </div>
      {footer}
      {onAddAfter && (
        // Spans the gap from the card's edge, so the "+" stays shown on the way to it.
        <div
          data-no-drag
          className="absolute top-1/2 -right-12 flex h-12 w-12 -translate-y-1/2 items-center justify-end"
        >
          <button
            type="button"
            title="Add a task after this"
            aria-label={`Add a task after ${draft.title || draft.key}`}
            // The canvas selects and drags on pointer down: this click is only for the button.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onAddAfter();
            }}
            className="flex size-7 items-center justify-center rounded-full border bg-background text-muted-foreground opacity-0 shadow-xs transition-opacity group-hover:opacity-100 hover:border-primary/60 hover:text-primary focus-visible:opacity-100"
          >
            <Plus className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- The settings panel for one task ---------- */

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground/80">{hint}</p>}
    </div>
  );
}

function PanelHeader({
  draft,
  agentId,
  subtitle,
  onClose,
}: {
  draft: Pick<Draft, 'key' | 'title' | 'role'>;
  agentId: string | null;
  subtitle: ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="flex items-start gap-3 border-b p-4">
      <AgentAvatar role={draft.role} agentId={agentId} size={36} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{draft.title || 'Untitled task'}</p>
        <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

/** Who does it: a role's built-in agent or a custom agent (D73). */
function useWhoOptions() {
  const directory = useAgentDirectory();
  const options = [
    ...ROLES.map((r) => ({ value: r, label: AGENT_ROLE_LABELS[r] })),
    ...directory.custom.flatMap((a) =>
      a.slug ? [{ value: `agent:${a.slug}`, label: a.name }] : [],
    ),
  ];
  const valueOf = (d: Pick<Draft, 'role' | 'agent'>) =>
    d.agent && directory.bySlug.has(d.agent) ? `agent:${d.agent}` : d.role;
  const pick = (v: string): Pick<Draft, 'role' | 'agent'> => {
    const picked = v.startsWith('agent:') ? directory.bySlug.get(v.slice(6)) : undefined;
    return { role: (picked?.role ?? v) as Draft['role'], agent: picked?.slug ?? null };
  };
  const idOf = (slug: string | null | undefined) =>
    (slug && directory.bySlug.get(slug)?.id) || null;
  const slugOf = (agentId: string | null) => (agentId && directory.byId.get(agentId)?.slug) || null;
  return { options, valueOf, pick, idOf, slugOf };
}

/** The fields of a task that has not started; changes go to `onChange`. */
function TaskFields({
  draft,
  others,
  onChange,
  depsNote,
}: {
  draft: Draft;
  /** Tasks it could wait for (no loops). */
  others: { key: string; title: string; allowed: boolean }[];
  onChange: (patch: Partial<Draft>) => void;
  depsNote?: string;
}) {
  const who = useWhoOptions();
  const titleOf = (key: string) => others.find((o) => o.key === key)?.title ?? key;
  const addable = others.filter((o) => o.allowed && !draft.dependsOn.includes(o.key));
  return (
    <div className="space-y-4">
      <Field label="Title">
        <Input
          value={draft.title}
          maxLength={120}
          onChange={(e) => onChange({ title: e.target.value })}
          aria-label="Task title"
        />
      </Field>
      <div className="grid gap-4">
        <Field label="Who does it">
          <Pick
            value={who.valueOf(draft)}
            onChange={(v) => onChange(who.pick(v))}
            options={who.options}
            aria-label="Agent"
            className="w-full"
          />
        </Field>
        <Field label="AI">
          <AiPicker
            value={draft.ai ?? AUTO_AI}
            onChange={(ai) => onChange({ ai: ai.engine ? ai : null })}
            title="AI for this task"
            automatic="The agent's AI, or the workspace's"
            variant="field"
            className="w-full"
          />
        </Field>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border bg-background/60 p-3">
          <Zap className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">Quick task</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              A small, low-risk change. Runs on the fastest model unless you pick one above.
            </span>
          </span>
          <Switch
            className="mt-0.5"
            checked={!!draft.quick}
            onCheckedChange={(quick) => onChange({ quick })}
            aria-label="Quick task"
          />
        </label>
      </div>
      <Field label="What to do">
        <Textarea
          value={draft.description}
          rows={5}
          maxLength={8000}
          placeholder="Describe the work, the files involved and anything to watch out for."
          onChange={(e) => onChange({ description: e.target.value })}
          aria-label="Task description"
          className="text-sm"
        />
      </Field>
      <Field label="Done when" hint="One check per line.">
        <Textarea
          value={draft.acceptanceCriteria.join('\n')}
          rows={3}
          placeholder="e.g. Tests pass"
          onChange={(e) =>
            onChange({
              acceptanceCriteria: e.target.value
                .split('\n')
                .filter((l, i, all) => l.trim() || i === all.length - 1),
            })
          }
          aria-label="Acceptance criteria"
          className="text-xs"
        />
      </Field>
      <Field label="Waits for" hint={depsNote ?? 'Or drag a line from another card to this one.'}>
        <div className="flex flex-wrap items-center gap-1.5">
          {draft.dependsOn.length === 0 && (
            <span className="text-xs text-muted-foreground">Nothing: starts right away.</span>
          )}
          {draft.dependsOn.map((k) => (
            <span
              key={k}
              className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted/40 py-0.5 pr-1 pl-2.5 text-xs"
            >
              <span className="truncate">{titleOf(k)}</span>
              <button
                type="button"
                aria-label={`Stop waiting for ${titleOf(k)}`}
                onClick={() => onChange({ dependsOn: draft.dependsOn.filter((d) => d !== k) })}
                className="flex size-4 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          {addable.length > 0 && (
            <Pick
              size="sm"
              value=""
              placeholder="Add…"
              aria-label="Wait for another task"
              onChange={(k) => k && onChange({ dependsOn: [...draft.dependsOn, k] })}
              options={addable.map((o) => ({ value: o.key, label: o.title }))}
              className="h-6 w-auto rounded-full text-xs"
            />
          )}
        </div>
      </Field>
    </div>
  );
}

const cleanCriteria = (c: string[]) => c.map((l) => l.trim()).filter(Boolean);

/* ---------- Before approval: the plan as a draft ---------- */

export function PlanWorkflow({
  goalId,
  plan,
  onChange,
  issues,
}: {
  goalId: string;
  plan: Plan;
  onChange: (plan: Plan) => void;
  /** Problems per task key, from validation. */
  issues: Map<string, string>;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const who = useWhoOptions();
  const tasks = plan.tasks;
  const at = useMemo(() => layout(tasks), [tasks]);

  const setTasks = (next: Draft[]) => onChange({ ...plan, tasks: next });
  const patch = (key: string, p: Partial<Draft>) =>
    setTasks(tasks.map((t) => (t.key === key ? { ...t, ...p } : t)));

  const add = (dependsOn: string[] = []) => {
    const key = nextKey(tasks.map((t) => t.key));
    setTasks([...tasks, blankTask(key, dependsOn)]);
    setSelected(key);
  };

  const remove = (key: string) => {
    if (tasks.length <= 1) return toast.error('A plan needs at least one task');
    const before = plan;
    const gone = tasks.find((t) => t.key === key);
    setTasks(
      tasks
        .filter((t) => t.key !== key)
        .map((t) => ({ ...t, dependsOn: t.dependsOn.filter((d) => d !== key) })),
    );
    setSelected(null);
    toast(`Removed "${gone?.title ?? key}"`, {
      action: { label: 'Undo', onClick: () => onChange(before) },
    });
  };

  const nodes: FlowNode[] = [
    { id: MANAGER, x: 0, y: -48, content: <ManagerCard state="waiting_review" /> },
    ...tasks.map((t) => ({
      id: t.key,
      ...(at.get(t.key) ?? { x: 0, y: 0 }),
      source: true,
      content: (
        <TaskCard draft={t} agentId={who.idOf(t.agent)} problem={issues.get(t.key) ?? null} />
      ),
    })),
  ];
  const edges: FlowEdge[] = tasks.flatMap<FlowEdge>((t) =>
    t.dependsOn.length === 0
      ? [{ from: MANAGER, to: t.key, state: 'off' as const }]
      : t.dependsOn.map((d) => ({ from: d, to: t.key, state: 'on' as const, removable: true })),
  );

  const current = tasks.find((t) => t.key === selected);
  const panel = current && (
    <>
      <PanelHeader
        draft={current}
        agentId={who.idOf(current.agent)}
        subtitle={<span className="font-mono">{current.key}</span>}
        onClose={() => setSelected(null)}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <TaskFields
          draft={current}
          others={tasks
            .filter((t) => t.key !== current.key)
            .map((t) => ({
              key: t.key,
              title: t.title,
              allowed: !linkProblem(tasks, t.key, current.key),
            }))}
          onChange={(p) => patch(current.key, p)}
        />
      </div>
      <div className="flex items-center justify-between gap-2 border-t p-3">
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive"
          onClick={() => remove(current.key)}
        >
          <Trash2 className="size-3.5" />
          Remove
        </Button>
        <Button variant="outline" size="sm" onClick={() => add([current.key])}>
          <Plus className="size-3.5" />
          Add a next task
        </Button>
      </div>
    </>
  );

  return (
    <FlowCanvas
      storageKey={`goal:${goalId}`}
      nodes={nodes}
      edges={edges}
      height={Math.min(680, Math.max(540, maxColumn(tasks) * ROW_H + 140))}
      label="The plan as a workflow"
      className="border bg-background/30"
      selectedId={selected}
      onSelect={(id) => setSelected(id === MANAGER ? null : id)}
      canConnect={(from, to) => linkProblem(tasks, from, to)}
      onConnect={(from, to) => {
        const t = tasks.find((x) => x.key === to);
        if (t) patch(to, { dependsOn: [...t.dependsOn, from] });
      }}
      onEdgeRemove={(e) => {
        const t = tasks.find((x) => x.key === e.to);
        if (t) patch(e.to, { dependsOn: t.dependsOn.filter((d) => d !== e.from) });
      }}
      onNodeRemove={(id) => id !== MANAGER && remove(id)}
      toolbar={
        <Button size="sm" variant="outline" className="h-8 bg-background/90" onClick={() => add()}>
          <Plus className="size-3.5" />
          Add task
        </Button>
      }
      panel={panel}
      hint="Click a card to edit it · Drag from its dot to link tasks"
    />
  );
}

function maxColumn(items: { key: string; dependsOn: string[] }[]) {
  const levels = planLevels(items);
  const counts = new Map<number, number>();
  for (const t of items) {
    const l = levels?.get(t.key) ?? 0;
    counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  return Math.max(1, ...counts.values());
}

/* ---------- While the goal runs ---------- */

const draftOf = (t: Task, slugOf: (id: string | null) => string | null): Draft => ({
  key: t.key ?? t.id,
  title: t.title,
  role: t.role === 'manager' ? 'backend' : t.role,
  agent: slugOf(t.agentId),
  description: t.description,
  acceptanceCriteria: t.acceptanceCriteria,
  dependsOn: t.dependsOn,
  ai: t.ai.engine ? t.ai : null,
  quick: t.quick,
});

export function LiveWorkflow({
  goal,
  managerState,
  onAccept,
  acceptingId,
}: {
  goal: Goal;
  managerState: AgentState;
  onAccept: (t: Task) => void;
  acceptingId: string | null;
}) {
  const who = useWhoOptions();
  const [selected, setSelected] = useState<string | null>(null);
  /** A task being written, not added yet. */
  const [fresh, setFresh] = useState<Draft | null>(null);
  const update = useUpdateGoalTask();
  const addTask = useAddGoalTask();
  const autoMerge = useSetGoalAutoMerge();
  const shipped = goal.status === 'shipped';

  const items = useMemo(
    () => [
      ...goal.tasks.map((t) => ({ key: t.key ?? t.id, dependsOn: t.dependsOn })),
      ...(fresh ? [{ key: NEW, dependsOn: fresh.dependsOn }] : []),
    ],
    [goal.tasks, fresh],
  );
  const at = useMemo(() => layout(items), [items]);
  const byKey = new Map(goal.tasks.map((t) => [t.key ?? t.id, t]));
  const merged = new Set(goal.tasks.filter((t) => t.status === 'merged').map((t) => t.key));

  const canEdit = (key: string) => {
    if (shipped) return false;
    if (key === NEW) return true;
    const t = byKey.get(key);
    return !!t && isUnstarted(t);
  };

  const saveDeps = (key: string, dependsOn: string[]) => {
    if (key === NEW) return setFresh((f) => f && { ...f, dependsOn });
    const t = byKey.get(key);
    if (!t) return;
    update.mutate(
      { id: goal.id, taskId: t.id, patch: { dependsOn } },
      { onError: (err) => toast.error(errorMessage(err)) },
    );
  };

  const startNew = (dependsOn: string[] = []) => {
    setFresh(blankTask(nextKey(goal.tasks.map((t) => t.key ?? t.id)), dependsOn));
    setSelected(NEW);
  };

  const nodes: FlowNode[] = [
    { id: MANAGER, x: 0, y: -48, content: <ManagerCard state={managerState} /> },
    ...goal.tasks.map((t) => {
      const key = t.key ?? t.id;
      return {
        id: key,
        ...(at.get(key) ?? { x: 0, y: 0 }),
        source: !shipped,
        content: (
          <TaskCard
            draft={draftOf(t, who.slugOf)}
            agentId={t.agentId}
            task={t}
            {...(!shipped && !fresh && { onAddAfter: () => startNew([key]) })}
            footer={
              (t.status === 'review' || t.status === 'merge_conflict') && (
                <>
                  {hasFindings(t) && goal.status === 'running' && (
                    <RepairButton task={t} className="mt-3 w-full" />
                  )}
                  <Button
                    size="sm"
                    variant={hasFindings(t) ? 'outline' : 'default'}
                    className={cn('w-full', hasFindings(t) ? 'mt-1.5' : 'mt-3')}
                    disabled={acceptingId === t.id}
                    onClick={() => onAccept(t)}
                  >
                    {acceptingId === t.id ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <GitMerge className="size-3.5" />
                    )}
                    {t.status === 'merge_conflict' ? 'Let the agent settle it' : 'Accept & merge'}
                  </Button>
                </>
              )
            }
          />
        ),
      };
    }),
    ...(fresh
      ? [
          {
            id: NEW,
            ...(at.get(NEW) ?? { x: 0, y: 0 }),
            content: <TaskCard draft={fresh} agentId={who.idOf(fresh.agent)} ghost />,
          },
        ]
      : []),
  ];

  const edges: FlowEdge[] = items.flatMap<FlowEdge>(({ key, dependsOn }) => {
    const t = byKey.get(key);
    const deps = dependsOn.filter((d) => byKey.has(d));
    if (deps.length === 0) {
      return [
        {
          from: MANAGER,
          to: key,
          state:
            t?.status === 'running'
              ? ('active' as const)
              : t
                ? ('done' as const)
                : ('off' as const),
        },
      ];
    }
    return deps.map((d) => ({
      from: d,
      to: key,
      state: merged.has(d)
        ? t?.status === 'running'
          ? ('active' as const)
          : ('done' as const)
        : ('idle' as const),
      removable: canEdit(key),
    }));
  });

  const canConnect = (from: string, to: string) => {
    if (from === NEW) return 'Add this task first';
    if (to !== MANAGER && !canEdit(to)) return 'That task has started, so it stays as it is';
    return linkProblem(items, from, to);
  };

  const othersFor = (key: string) =>
    goal.tasks
      .filter((t) => (t.key ?? t.id) !== key)
      .map((t) => ({
        key: t.key ?? t.id,
        title: t.title,
        allowed: !linkProblem(items, t.key ?? t.id, key),
      }));

  let panel: ReactNode = null;
  if (selected === NEW && fresh) {
    panel = (
      <NewTaskPanel
        draft={fresh}
        others={othersFor(NEW)}
        onChange={(p) => setFresh((f) => f && { ...f, ...p })}
        onClose={() => {
          setFresh(null);
          setSelected(null);
        }}
        busy={addTask.isPending}
        onAdd={() =>
          addTask.mutate(
            {
              id: goal.id,
              task: { ...fresh, acceptanceCriteria: cleanCriteria(fresh.acceptanceCriteria) },
            },
            {
              onSuccess: () => {
                toast.success(
                  fresh.dependsOn.every((d) => merged.has(d))
                    ? 'Task added. It starts now.'
                    : 'Task added. It starts when the tasks it waits for are merged.',
                );
                setSelected(fresh.key);
                setFresh(null);
              },
              onError: (err) => toast.error(errorMessage(err)),
            },
          )
        }
      />
    );
  } else if (selected && byKey.has(selected)) {
    const t = byKey.get(selected)!;
    panel = canEdit(selected) ? (
      <EditTaskPanel
        key={t.id}
        goalId={goal.id}
        task={t}
        others={othersFor(selected)}
        onSaveDeps={(deps) => saveDeps(selected, deps)}
        onClose={() => setSelected(null)}
        onRemoved={() => setSelected(null)}
        onAddAfter={() => startNew([selected])}
      />
    ) : (
      <StartedTaskPanel
        goalId={goal.id}
        task={t}
        onClose={() => setSelected(null)}
        onAccept={onAccept}
        accepting={acceptingId === t.id}
        onRemoved={() => setSelected(null)}
        onAddAfter={() => startNew([selected])}
      />
    );
  }

  return (
    <FlowCanvas
      storageKey={`goal:${goal.id}`}
      nodes={nodes}
      edges={edges}
      height={Math.min(680, Math.max(500, maxColumn(items) * ROW_H + 140))}
      label="The team working on this goal"
      className="border bg-background/30"
      selectedId={selected}
      onSelect={(id) => {
        if (id === MANAGER) id = null;
        if (selected === NEW && id !== NEW) setFresh(null);
        setSelected(id);
      }}
      {...(!shipped && {
        canConnect,
        onConnect: (from: string, to: string) => {
          const deps = to === NEW ? fresh?.dependsOn : byKey.get(to)?.dependsOn;
          if (deps) saveDeps(to, [...deps, from]);
        },
        onEdgeRemove: (e: FlowEdge) => {
          const deps = e.to === NEW ? fresh?.dependsOn : byKey.get(e.to)?.dependsOn;
          if (deps)
            saveDeps(
              e.to,
              deps.filter((d) => d !== e.from),
            );
        },
      })}
      toolbar={
        !shipped && (
          <>
            <Button
              size="sm"
              variant="outline"
              className="h-8 bg-background/90"
              onClick={() => startNew()}
              disabled={!!fresh}
            >
              <Plus className="size-3.5" />
              Add task
            </Button>
            <label className="flex h-8 cursor-pointer items-center gap-2 rounded-md border bg-background/90 px-2.5 text-xs">
              <Switch
                checked={goal.autoMerge}
                disabled={autoMerge.isPending}
                onCheckedChange={(on) =>
                  autoMerge.mutate(
                    { id: goal.id, autoMerge: on },
                    {
                      onSuccess: () =>
                        toast.success(
                          on
                            ? 'Finished tasks now merge by themselves'
                            : 'You accept each finished task yourself',
                        ),
                      onError: (err) => toast.error(errorMessage(err)),
                    },
                  )
                }
              />
              Auto-merge
            </label>
          </>
        )
      }
      panel={panel}
      hint={shipped ? 'Click a card for details' : 'Click a card to see or edit it'}
    />
  );
}

function NewTaskPanel({
  draft,
  others,
  onChange,
  onClose,
  onAdd,
  busy,
}: {
  draft: Draft;
  others: { key: string; title: string; allowed: boolean }[];
  onChange: (p: Partial<Draft>) => void;
  onClose: () => void;
  onAdd: () => void;
  busy: boolean;
}) {
  const who = useWhoOptions();
  const missing = !draft.title.trim()
    ? 'Add a title'
    : !draft.description.trim()
      ? 'Describe the work'
      : null;
  return (
    <>
      <PanelHeader
        draft={draft}
        agentId={who.idOf(draft.agent)}
        subtitle="New task for this goal"
        onClose={onClose}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <TaskFields draft={draft} others={others} onChange={onChange} />
      </div>
      <div className="flex items-center justify-between gap-2 border-t p-3">
        <span className="text-xs text-muted-foreground">{missing ?? 'Ready to add.'}</span>
        <Button size="sm" onClick={onAdd} disabled={!!missing || busy}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
          Add to goal
        </Button>
      </div>
    </>
  );
}

/** A task that has not started: change it, then save; links save at once. */
function EditTaskPanel({
  goalId,
  task,
  others,
  onSaveDeps,
  onClose,
  onRemoved,
  onAddAfter,
}: {
  goalId: string;
  task: Task;
  others: { key: string; title: string; allowed: boolean }[];
  onSaveDeps: (deps: string[]) => void;
  onClose: () => void;
  onRemoved: () => void;
  /** Start a new task that waits for this one (D129). */
  onAddAfter: () => void;
}) {
  const who = useWhoOptions();
  const saved = draftOf(task, who.slugOf);
  const [draft, setDraft] = useState<Draft>(saved);
  const update = useUpdateGoalTask();
  const dirty =
    draft.title !== saved.title ||
    draft.description !== saved.description ||
    draft.role !== saved.role ||
    draft.agent !== saved.agent ||
    JSON.stringify(draft.ai ?? null) !== JSON.stringify(saved.ai ?? null) ||
    !!draft.quick !== !!saved.quick ||
    JSON.stringify(cleanCriteria(draft.acceptanceCriteria)) !==
      JSON.stringify(saved.acceptanceCriteria);
  const missing = !draft.title.trim()
    ? 'Add a title'
    : !draft.description.trim()
      ? 'Describe the work'
      : null;

  const save = () =>
    update.mutate(
      {
        id: goalId,
        taskId: task.id,
        patch: {
          title: draft.title,
          description: draft.description,
          acceptanceCriteria: cleanCriteria(draft.acceptanceCriteria),
          role: draft.role,
          agent: draft.agent ?? null,
          ai: draft.ai ?? null,
          quick: !!draft.quick,
        },
      },
      {
        onSuccess: () => toast.success('Task saved'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  return (
    <>
      <PanelHeader
        draft={draft}
        agentId={who.idOf(draft.agent)}
        subtitle={
          <>
            <span className="font-mono">{task.key}</span> ·{' '}
            {task.status !== 'pending'
              ? 'Queued, not started'
              : task.latestExecution
                ? 'Checks again after the repairs'
                : 'Waiting, not started'}
          </>
        }
        onClose={onClose}
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <TaskFields
          draft={{ ...draft, dependsOn: task.dependsOn }}
          others={others}
          onChange={({ dependsOn, ...rest }) => {
            if (dependsOn) onSaveDeps(dependsOn);
            if (Object.keys(rest).length) setDraft((d) => ({ ...d, ...rest }));
          }}
          depsNote="Saved right away. Or drag a line from another card to this one."
        />
      </div>
      <div className="flex items-center justify-between gap-2 border-t p-3">
        <RemoveTaskButton goalId={goalId} task={task} onRemoved={onRemoved} />
        <div className="flex items-center gap-2">
          <AddAfterButton onAddAfter={onAddAfter} />
          {dirty && (
            <Button variant="ghost" size="sm" onClick={() => setDraft(saved)}>
              Discard
            </Button>
          )}
          <Button size="sm" onClick={save} disabled={!dirty || !!missing || update.isPending}>
            {update.isPending && <Loader2 className="size-3.5 animate-spin" />}
            {missing && dirty ? missing : 'Save'}
          </Button>
        </div>
      </div>
    </>
  );
}

/** Start a new task that waits for this one (D129). */
function AddAfterButton({ onAddAfter }: { onAddAfter: () => void }) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onAddAfter}
      title="A new task that starts after this one"
    >
      <Plus className="size-3.5" />
      Add a task after this
    </Button>
  );
}

/**
 * Remove a task from its goal (D102, D129). A running one is stopped first. One whose code is
 * merged into the goal stays: removing it would not undo that code.
 */
function RemoveTaskButton({
  goalId,
  task,
  onRemoved,
}: {
  goalId: string;
  task: Task;
  onRemoved: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const remove = useRemoveGoalTask();
  if (task.status === 'merged' && (task.latestExecution?.changes.length ?? 0) > 0) return null;
  const running = task.status === 'running';
  return confirming ? (
    <Button
      variant="destructive"
      size="sm"
      disabled={remove.isPending}
      onClick={() =>
        remove.mutate(
          { id: goalId, taskId: task.id },
          {
            onSuccess: () => {
              toast.success('Task removed');
              onRemoved();
            },
            onError: (err) => toast.error(errorMessage(err)),
          },
        )
      }
    >
      {remove.isPending ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : (
        <Trash2 className="size-3.5" />
      )}
      {running ? 'Stop and remove' : 'Remove for good'}
    </Button>
  ) : (
    <Button
      variant="ghost"
      size="sm"
      className="text-destructive"
      onClick={() => setConfirming(true)}
    >
      <Trash2 className="size-3.5" />
      Remove
    </Button>
  );
}

/** A task that started: what it is, and what can be done with it. */
function StartedTaskPanel({
  goalId,
  task,
  onClose,
  onAccept,
  accepting,
  onRemoved,
  onAddAfter,
}: {
  goalId: string;
  task: Task;
  onClose: () => void;
  onAccept: (t: Task) => void;
  accepting: boolean;
  onRemoved: () => void;
  onAddAfter: () => void;
}) {
  const setAi = useSetTaskAi();
  const retry = useRetryTask();
  const stop = useTaskAction('cancel');
  const running = task.status === 'running' || task.status === 'ready';
  return (
    <>
      <PanelHeader
        draft={{
          key: task.key ?? task.id,
          title: task.title,
          role: task.role === 'manager' ? 'backend' : task.role,
        }}
        agentId={task.agentId}
        subtitle={<AgentName role={task.role} agentId={task.agentId} />}
        onClose={onClose}
      />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <div className="flex items-center justify-between gap-2">
          <TaskStatusBadge status={task.status} />
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <Lock className="size-3" aria-hidden />
            Started: kept as it is
          </span>
        </div>
        {task.description && (
          <Field label="What to do">
            <p className="line-clamp-[8] text-sm whitespace-pre-wrap text-muted-foreground">
              {task.description}
            </p>
          </Field>
        )}
        {task.acceptanceCriteria.length > 0 && (
          <Field label="Done when">
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
              {task.acceptanceCriteria.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </Field>
        )}
        {task.status !== 'merged' && (
          <Field label="AI for its next runs">
            <AiPicker
              value={task.ai}
              onChange={(ai) =>
                setAi.mutate(
                  { id: task.id, ai },
                  {
                    onSuccess: () => toast.success('The next run uses this AI'),
                    onError: (err) => toast.error(errorMessage(err)),
                  },
                )
              }
              title="AI for this task"
              automatic="The agent's AI, or the workspace's"
              variant="field"
              className="w-full"
            />
          </Field>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t p-3">
        <div className="mr-auto">
          <RemoveTaskButton goalId={goalId} task={task} onRemoved={onRemoved} />
        </div>
        <AddAfterButton onAddAfter={onAddAfter} />
        {running && (
          <Button
            variant="outline"
            size="sm"
            disabled={stop.isPending}
            onClick={() =>
              stop.mutate(task.id, { onError: (err) => toast.error(errorMessage(err)) })
            }
          >
            <Square className="size-3 fill-current" />
            Stop
          </Button>
        )}
        {(task.status === 'failed' || task.status === 'cancelled') && (
          <Button
            variant="outline"
            size="sm"
            disabled={retry.isPending}
            onClick={() =>
              retry.mutate(
                { id: task.id, onMyMachine: false },
                { onError: (err) => toast.error(errorMessage(err)) },
              )
            }
          >
            <RotateCcw className="size-3.5" />
            Retry
          </Button>
        )}
        {(task.status === 'review' || task.status === 'merge_conflict') && (
          <Button size="sm" disabled={accepting} onClick={() => onAccept(task)}>
            {accepting ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <GitMerge className="size-3.5" />
            )}
            {task.status === 'merge_conflict' ? 'Let the agent settle it' : 'Accept & merge'}
          </Button>
        )}
        <Button variant="ghost" size="sm" asChild>
          <Link to={`/tasks/${task.id}`}>
            Open task
            <ArrowUpRight className="size-3.5" />
          </Link>
        </Button>
      </div>
    </>
  );
}
