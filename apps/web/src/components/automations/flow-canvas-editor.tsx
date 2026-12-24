import { useMemo, useState, type ReactNode } from 'react';
import { History, Plus, RotateCcw, Trash2, X, Zap } from 'lucide-react';
import {
  flatten,
  previousAgentStep,
  type AutomationRun,
  type FlowStep,
  type StepStatus,
} from '@worklyn/shared';
import {
  FlowCanvas,
  type FlowEdge,
  type FlowEdgeState,
  type FlowNode,
} from '@/components/flow/flow-canvas';
import { Button } from '@/components/ui/button';
import { useAgentDirectory } from '@/lib/agent-directory';
import { cn } from '@/lib/utils';
import { AddStep, meta, newStep, Rich, StepFields, summary, type Kind } from './flow-builder';
import {
  COL,
  earlierThan,
  findStep,
  insertAfter,
  insertInto,
  layout,
  mapStep,
  removeStep,
  type Placed,
} from './flow-tree';

/*
 * The flow on a canvas (D117), like a workflow editor: what starts it on the left, steps to the
 * right, an If splitting into Yes and No and joining again after. A + on a card adds the next
 * step, a click opens its settings, cards can be moved, and the last run lights up the path it
 * took. Flows only go forward: the one way back is a review sending work to its agent, shown
 * on the review's card.
 */

const TRIGGER = '__trigger';
const END = '__end';
/** How far an If's Yes and No outputs sit from its middle. */
const BRANCH = 16;
/**
 * Where an If's Yes output sits: above No, or below it when only Yes has steps (they drop a
 * row, see the layout), so the two lines never cross.
 */
const yesBelow = (s: FlowStep | undefined) =>
  s?.kind === 'if' && s.then.length > 0 && s.else.length === 0;
const outputOffset = (from: FlowStep | undefined, label: string | undefined) =>
  !label ? 0 : (label === 'Yes') === !yesBelow(from) ? -BRANCH : BRANCH;

/* ---------- Cards ---------- */

const STATUS_DOT: Record<StepStatus, string> = {
  running: 'bg-running animate-pulse',
  waiting: 'bg-amber-400',
  success: 'bg-emerald-500',
  failure: 'bg-destructive',
  skipped: 'bg-muted-foreground/40',
};
const STATUS_LABEL: Record<StepStatus, string> = {
  running: 'Running',
  waiting: 'Waiting',
  success: 'Done',
  failure: 'Failed',
  skipped: 'Skipped',
};

/** The round + on a card's right side. */
function Handle({
  onAdd,
  canCommand,
  label,
  className,
}: {
  onAdd: (k: Kind) => void;
  canCommand: boolean;
  label: string;
  className?: string;
}) {
  return (
    <AddStep onAdd={onAdd} canCommand={canCommand} label={label}>
      <button
        type="button"
        aria-label={label}
        className={cn(
          'absolute -right-3 flex size-6 items-center justify-center rounded-full border bg-background px-1 text-muted-foreground shadow-sm transition-[color,border-color,scale] duration-150 hover:scale-110 hover:border-primary/60 hover:text-primary focus-visible:border-primary/60',
          className,
        )}
      >
        <Plus className="size-3.5" />
      </button>
    </AddStep>
  );
}

function Card({
  icon,
  tint,
  title,
  id,
  meta,
  text,
  status,
  dim,
  extra,
  children,
}: {
  icon: ReactNode;
  tint: string;
  title: string;
  id?: string;
  /** Who or what does it, above the text. */
  meta?: string;
  text: string;
  status?: StepStatus | null;
  dim?: boolean;
  extra?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        'relative w-64 rounded-2xl border bg-card/95 p-3 shadow-sm transition-opacity',
        dim && 'opacity-55',
        status === 'running' && 'border-running/50',
        status === 'waiting' && 'border-amber-400/60',
        status === 'failure' && 'border-destructive/50',
      )}
    >
      <div className="flex items-center gap-2.5">
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', tint)}>
          {icon}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
        {id && (
          <span className="rounded bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
            {id}
          </span>
        )}
      </div>
      {meta && <p className="mt-2 truncate text-[11px] font-medium text-foreground/70">{meta}</p>}
      <p
        title={text}
        className={cn(
          'line-clamp-4 text-xs leading-relaxed break-words whitespace-pre-line text-muted-foreground',
          meta ? 'mt-0.5' : 'mt-2',
        )}
      >
        <Rich text={text} />
      </p>
      {extra}
      {status && (
        <div className="mt-2 flex items-center gap-1.5 border-t pt-2 text-[11px] text-muted-foreground">
          <span className={cn('size-1.5 rounded-full', STATUS_DOT[status])} />
          {STATUS_LABEL[status]}
        </div>
      )}
      {children}
    </div>
  );
}

/**
 * The flow on a canvas. Edits the same steps as the list; settings open under the canvas, or
 * beside the card in full screen.
 */
export function FlowCanvasEditor({
  flow,
  onChange,
  canCommand,
  trigger,
  storageKey,
  lastRun,
  tall = null,
}: {
  flow: FlowStep[];
  onChange: (flow: FlowStep[]) => void;
  canCommand: boolean;
  /** What starts it, in words. */
  trigger: string;
  storageKey: string;
  /** The latest run of this flow, to show the path it took. */
  lastRun?: AutomationRun | null;
  /** Its height when it has the room; a card's settings then open beside it. */
  tall?: number | null;
}) {
  const directory = useAgentDirectory();
  const nameOf = (id: string | null) => (id ? (directory.byId.get(id)?.name ?? null) : null);
  const [selected, setSelected] = useState<string | null>(null);
  const [endMenu, setEndMenu] = useState(false);
  const [full, setFull] = useState(false);
  const live = lastRun?.status === 'running';
  const [showRun, setShowRun] = useState(false);
  const run = lastRun?.steps && (live || showRun) ? lastRun : null;
  const states = useMemo(
    () => new Map((run?.steps ?? []).map((s) => [s.id, s.status] as const)),
    [run],
  );

  const add = (
    kind: Kind,
    where: { after: string } | { into: string; branch: 'then' | 'else' } | 'start' | 'end',
  ) => {
    const anchor =
      where === 'start'
        ? null
        : where === 'end'
          ? (flow.at(-1)?.id ?? null)
          : 'after' in where
            ? where.after
            : where.into;
    const before =
      where === 'start'
        ? []
        : where === 'end'
          ? flatten(flow)
          : [
              ...(earlierThan(flow, anchor!) ?? []),
              ...('after' in where
                ? flatten([findStep(flow, anchor!)!])
                : [findStep(flow, anchor!)!]),
            ];
    const step = newStep(kind, flow, before);
    const next =
      where === 'start'
        ? [step, ...flow]
        : where === 'end'
          ? [...flow, step]
          : 'after' in where
            ? insertAfter(flow, where.after, step)
            : insertInto(flow, where.into, where.branch, step);
    onChange(next);
    setSelected(step.id);
  };

  const { nodes, edges } = useMemo(() => {
    const placed: Placed[] = [];
    const links: { from: string; to: string; label?: string }[] = [];
    const out = layout(flow, 1, 0, [{ from: TRIGGER }], placed, links);
    const edgeState = (from: string, to: string): FlowEdgeState => {
      if (!run) return 'off';
      const a = from === TRIGGER ? 'success' : states.get(from);
      const b = states.get(to);
      if (!a || !b || b === 'skipped') return 'idle';
      return b === 'running' || b === 'waiting' ? 'active' : 'done';
    };
    // Two lines to the same card (an If with both branches empty) become one with both words.
    const merged = new Map<string, FlowEdge>();
    for (const l of links) {
      const key = `${l.from}->${l.to}`;
      const offset = outputOffset(findStep(flow, l.from) ?? undefined, l.label);
      const had = merged.get(key);
      merged.set(key, {
        from: l.from,
        to: l.to,
        state: edgeState(l.from, l.to),
        // Both branches to the same card: one line from the middle.
        ...(!had && offset && { fromOffset: offset }),
        ...((had?.label || l.label) && {
          label: [had?.label, l.label].filter(Boolean).join(' · '),
        }),
      });
    }
    const nodes: FlowNode[] = [
      {
        id: TRIGGER,
        x: 0,
        y: 0,
        content: (
          <Card
            icon={<Zap className="size-4" />}
            tint="text-amber-600 bg-amber-500/10 dark:text-amber-400"
            title="When"
            text={trigger}
          >
            <Handle
              onAdd={(k) => add(k, 'start')}
              canCommand={canCommand}
              label="Add the first step"
              className="top-1/2 -translate-y-1/2"
            />
          </Card>
        ),
      },
      ...placed.map(({ step, x, y }): FlowNode => {
        const m = meta(step.kind);
        const status = run ? (states.get(step.id) ?? null) : null;
        const target =
          step.kind === 'review' ? (step.target ?? previousAgentStep(flow, step.id)) : null;
        return {
          id: step.id,
          x,
          y,
          content: (
            <Card
              icon={<m.icon className="size-4" />}
              tint={m.tint}
              title={m.label}
              id={step.id}
              meta={summary(step, nameOf).meta}
              text={summary(step, nameOf).body}
              status={status}
              dim={!!run && !status}
              extra={
                step.kind === 'review' && target ? (
                  <p className="mt-1.5 flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                    <RotateCcw className="size-3" aria-hidden />
                    Sends changes back to {target}
                  </p>
                ) : null
              }
            >
              {step.kind === 'if' ? (
                <>
                  <Handle
                    onAdd={(k) => add(k, { into: step.id, branch: 'then' })}
                    canCommand={canCommand}
                    label="Add a step when yes"
                    className={cn(
                      '-translate-y-1/2 border-emerald-500/40',
                      yesBelow(step) ? 'top-[calc(50%+16px)]' : 'top-[calc(50%-16px)]',
                    )}
                  />
                  <Handle
                    onAdd={(k) => add(k, { into: step.id, branch: 'else' })}
                    canCommand={canCommand}
                    label="Add a step when no"
                    className={cn(
                      '-translate-y-1/2 border-rose-500/40',
                      yesBelow(step) ? 'top-[calc(50%-16px)]' : 'top-[calc(50%+16px)]',
                    )}
                  />
                </>
              ) : (
                <Handle
                  onAdd={(k) => add(k, { after: step.id })}
                  canCommand={canCommand}
                  label={`Add a step after ${step.id}`}
                  className="top-1/2 -translate-y-1/2"
                />
              )}
            </Card>
          ),
        };
      }),
    ];
    // The end of the flow: one more step.
    const endX = (1 + out.cols) * COL;
    nodes.push({
      id: END,
      x: endX,
      y: 28,
      content: (
        <AddStep
          onAdd={(k) => add(k, 'end')}
          canCommand={canCommand}
          open={endMenu}
          onOpenChange={setEndMenu}
        >
          <div
            tabIndex={0}
            aria-label={flow.length ? 'Add a step' : 'Add the first step'}
            // The canvas decides: a drag moves the card, a click opens the menu.
            onPointerDown={(e) => e.preventDefault()}
            className="flex cursor-grab items-center gap-2 rounded-2xl border border-dashed whitespace-nowrap bg-background/70 px-3.5 py-2.5 text-xs font-medium text-muted-foreground shadow-xs transition-colors outline-none hover:border-primary/50 hover:text-foreground focus-visible:border-primary/60 active:cursor-grabbing"
          >
            <span className="flex size-6 items-center justify-center rounded-full border bg-background">
              <Plus className="size-3.5" />
            </span>
            {flow.length ? 'Add a step' : 'Add the first step'}
          </div>
        </AddStep>
      ),
    });
    for (const e of out.exits) {
      merged.set(`${e.from}->${END}`, {
        from: e.from,
        to: END,
        state: 'idle',
        ...(e.label && { label: e.label }),
        ...(e.label && { fromOffset: outputOffset(findStep(flow, e.from) ?? undefined, e.label) }),
      });
    }
    return { nodes, edges: [...merged.values()] };
    // add and nameOf change every render; the cards only depend on these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow, run, states, trigger, canCommand, directory, endMenu]);

  const step = selected ? findStep(flow, selected) : null;
  const close = () => setSelected(null);
  const remove = (id: string) => {
    const s = findStep(flow, id);
    if (!s || (s.kind === 'check' && !canCommand)) return;
    onChange(removeStep(flow, id));
    setSelected(null);
  };

  // Room for the settings inside the canvas: full screen, or a wide panel (D207).
  const inside = full || tall !== null;
  const settings = step ? (
    <StepPanel
      step={step}
      before={earlierThan(flow, step.id) ?? []}
      canCommand={canCommand}
      status={run ? (run.steps?.find((s) => s.id === step.id) ?? null) : null}
      onChange={(s) => onChange(mapStep(flow, step.id, () => s))}
      onRemove={() => remove(step.id)}
      onClose={close}
      scroll={inside}
    />
  ) : null;

  return (
    <div data-wide-flow className="flex flex-col gap-3">
      <FlowCanvas
        storageKey={storageKey}
        nodes={nodes}
        edges={edges}
        height={tall ?? 380}
        // With more room, a slightly smaller flow is still readable and fits whole.
        fitMin={tall === null ? 0.8 : 0.65}
        label="The flow's steps"
        className="border bg-muted/20"
        selectedId={selected}
        onSelect={(id) => {
          if (id === END) return setEndMenu(true);
          setSelected(id && id !== TRIGGER ? id : null);
        }}
        onNodeRemove={remove}
        onFullChange={setFull}
        panel={inside ? settings : null}
        hint="Click a card to change it · + adds the next step"
        toolbar={
          lastRun?.steps ? (
            live ? (
              <span className="inline-flex h-7 items-center gap-1.5 rounded-full border bg-background/90 px-3 text-xs font-medium shadow-xs backdrop-blur">
                <span
                  className={cn(
                    'size-1.5 animate-pulse rounded-full',
                    lastRun.approval ? 'bg-amber-400' : 'bg-running',
                  )}
                />
                {lastRun.approval ? 'Waiting for your approval' : 'Running now'}
              </span>
            ) : (
              <button
                type="button"
                aria-pressed={showRun}
                onClick={() => setShowRun((v) => !v)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full border bg-background/90 px-3 text-xs font-medium shadow-xs backdrop-blur transition-colors hover:bg-accent',
                  showRun && 'border-primary/40 text-primary',
                )}
              >
                <History className="size-3.5" />
                {showRun ? 'Showing the last run' : 'Show the last run'}
              </button>
            )
          ) : undefined
        }
      />
      {!inside && settings && <div className="rounded-xl border">{settings}</div>}
    </div>
  );
}

/** The selected card's settings. */
function StepPanel({
  step,
  before,
  canCommand,
  status,
  onChange,
  onRemove,
  onClose,
  scroll,
}: {
  step: FlowStep;
  before: FlowStep[];
  canCommand: boolean;
  status: NonNullable<AutomationRun['steps']>[number] | null;
  onChange: (s: FlowStep) => void;
  onRemove: () => void;
  onClose: () => void;
  /** Inside the canvas: the panel scrolls on its own. */
  scroll: boolean;
}) {
  const m = meta(step.kind);
  return (
    <div className={cn('flex flex-col', scroll && 'h-full min-h-0')}>
      <div className="flex items-center gap-2.5 border-b px-4 py-3">
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', m.tint)}>
          <m.icon className="size-4" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2 text-sm font-medium">
            {m.label}
            <span className="rounded bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
              {step.id}
            </span>
          </span>
          <span className="truncate text-xs text-muted-foreground">{m.hint}</span>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7 text-muted-foreground hover:text-destructive"
          aria-label={`Remove ${step.id}`}
          disabled={step.kind === 'check' && !canCommand}
          onClick={onRemove}
        >
          <Trash2 className="size-3.5" />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="Close"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </div>
      <div
        className={cn(
          '@container flex flex-col gap-4 px-4 py-4',
          scroll && 'min-h-0 flex-1 overflow-y-auto',
        )}
      >
        {status && (
          <div className="flex flex-col gap-1 rounded-lg bg-muted/50 px-3 py-2 text-xs">
            <span className="flex items-center gap-1.5 font-medium">
              <span className={cn('size-1.5 rounded-full', STATUS_DOT[status.status])} />
              Last run: {STATUS_LABEL[status.status].toLowerCase()}
              {status.rounds > 0 && (
                <span className="text-muted-foreground">· sent back {status.rounds}×</span>
              )}
            </span>
            {status.summary && (
              <span className="line-clamp-4 text-muted-foreground">{status.summary}</span>
            )}
          </div>
        )}
        <StepFields step={step} set={onChange} before={before} canCommand={canCommand} />
      </div>
    </div>
  );
}
