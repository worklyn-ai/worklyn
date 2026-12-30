import { ProjectName } from '@/components/projects/project-mark';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { motion } from 'motion/react';
import { Clock, Loader2, Lock, Play, Plus, MessageSquareText } from 'lucide-react';
import { toast } from 'sonner';
import { describeTrigger, flatten, type Automation } from '@worklyn/shared';
import { AutomationSheet, type AutomationTarget } from '@/components/automations/automation-sheet';
import { RECIPES, describeSteps, whenNext, type Recipe } from '@/components/automations/recipes';
import { RunStrip, RUN_STYLE } from '@/components/automations/run-history';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { LearnMore } from '@/components/ui/info-tip';
import { CardsLoading } from '@/components/ui/loading';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { StepPath, stopsOf } from '@/components/automations/step-path';
import { useListView, ViewSwitch } from '@/components/ui/view-switch';
import { errorMessage } from '@/lib/api';
import { useAgentDirectory } from '@/lib/agent-directory';
import { useAutomations, useIsOwner, useRunAutomation, useSaveAutomation } from '@/lib/queries';
import { Pager, usePages } from '@/components/ui/pager';

const EASE = [0.22, 1, 0.36, 1] as const;

export function AutomationsPage() {
  const automations = useAutomations();
  const [target, setTarget] = useState<AutomationTarget | null>(null);
  const [view, setView] = useListView('worklyn.automationsView', 'cards');
  const pick = (r: Recipe) =>
    setTarget({ kind: 'new', draft: { ...r.draft, flow: r.flow ?? null } });
  const list = automations.data ?? [];
  // From the Inbox (D116): open the automation of that run, with its steps showing.
  const [params, setParams] = useSearchParams();
  const runParam = params.get('run');
  const runOwner = runParam ? list.find((a) => a.runs.some((r) => r.id === runParam)) : undefined;
  const shown: AutomationTarget | null =
    target ?? (runOwner ? { kind: 'edit', automation: runOwner, focusRun: runParam! } : null);
  const close = () => {
    setTarget(null);
    if (runParam) {
      setParams(
        (p) => {
          p.delete('run');
          return p;
        },
        { replace: true },
      );
    }
  };

  const paged = usePages(list, 12);

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Automations</h1>
          <p className="mt-1 max-w-2xl text-muted-foreground">
            Work that runs by itself. <LearnMore page="flows" />
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ViewSwitch value={view} onChange={setView} label="Show automations as" />
          <Button onClick={() => setTarget({ kind: 'new', describe: true })}>
            <Plus className="size-4" />
            New automation
          </Button>
        </div>
      </header>

      {automations.isPending ? (
        <CardsLoading count={3} cardClassName="h-28" />
      ) : automations.isError ? (
        <p className="text-sm text-destructive">{errorMessage(automations.error)}</p>
      ) : (
        <>
          {list.length > 0 && view === 'list' && (
            <SpotlightCard className="divide-y overflow-clip p-0">
              {paged.shown.map((a) => (
                <AutomationRow
                  key={a.id}
                  automation={a}
                  onOpen={() => setTarget({ kind: 'edit', automation: a })}
                />
              ))}
            </SpotlightCard>
          )}
          {list.length > 0 && view === 'cards' && (
            <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {paged.shown.map((a, i) => (
                <motion.div
                  key={a.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: Math.min(i, 8) * 0.04, duration: 0.35, ease: EASE }}
                >
                  <AutomationCard
                    automation={a}
                    onOpen={() => setTarget({ kind: 'edit', automation: a })}
                  />
                </motion.div>
              ))}
            </section>
          )}

          <Pager {...paged.pager} />

          <section className="flex flex-col gap-4">
            <div>
              <h2 className="text-lg font-semibold">
                {list.length ? 'More ideas' : 'Start from a recipe'}
              </h2>
              <p className="text-sm text-muted-foreground">Pick one and adjust it.</p>
            </div>
            {view === 'list' ? (
              <SpotlightCard className="divide-y overflow-clip p-0">
                {RECIPES.map((r) => (
                  <RecipeRow key={r.id} recipe={r} onPick={() => pick(r)} />
                ))}
              </SpotlightCard>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {RECIPES.map((r, i) => (
                  <motion.div
                    key={r.id}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.05 + i * 0.05, duration: 0.35, ease: EASE }}
                  >
                    <RecipeCard recipe={r} onPick={() => pick(r)} />
                  </motion.div>
                ))}
                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.05 + RECIPES.length * 0.05, duration: 0.35, ease: EASE }}
                >
                  <button
                    type="button"
                    onClick={() => setTarget({ kind: 'new', describe: true })}
                    className="flex h-full min-h-40 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed p-6 text-center transition-colors hover:bg-accent/40"
                  >
                    <MessageSquareText className="size-5 text-amber-500" aria-hidden />
                    <span className="font-medium">Describe your own</span>
                    <span className="text-sm text-muted-foreground">
                      “Every Monday, check for outdated packages…”
                    </span>
                  </button>
                </motion.div>
              </div>
            )}
          </section>
        </>
      )}

      <AutomationSheet target={shown} onOpenChange={(open) => !open && close()} />
    </div>
  );
}

/** What a card and a row both show about an automation. */
function useAutomationParts(a: Automation) {
  const run = useRunAutomation();
  const save = useSaveAutomation();
  const directory = useAgentDirectory();
  const running = a.runs.some((r) => r.status === 'running') || run.isPending;
  const waiting = a.runs.filter((r) => r.status === 'waiting').length;
  const next = whenNext(a.nextRunAt);
  const last = a.runs.find((r) => r.status !== 'skipped' && r.status !== 'waiting');
  const nameOf = (id: string | null) => (id ? (directory.byId.get(id)?.name ?? null) : null);
  const steps = a.flow ? flatten(a.flow).length : 0;
  const does = a.flow
    ? `A flow of ${steps} step${steps === 1 ? '' : 's'}`
    : describeSteps(a.check, a.action, nameOf);

  const status = (
    <span className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
      {running ? (
        <>
          <Loader2 className="size-3 animate-spin text-running" aria-hidden />
          Running now{waiting > 0 && ` · ${waiting} waiting`}
        </>
      ) : a.runs.some((r) => r.approval) ? (
        <span className="font-medium text-amber-700 dark:text-warning">
          Waiting for your approval
        </span>
      ) : a.enabled && next ? (
        <>
          <Clock className="size-3" aria-hidden />
          Next {next}
        </>
      ) : last ? (
        <span className={RUN_STYLE[last.status].text}>
          Last: {RUN_STYLE[last.status].label.toLowerCase()}
        </span>
      ) : a.enabled ? (
        a.event ? (
          'Waiting for it to happen'
        ) : (
          'Runs when you click Run now'
        )
      ) : (
        'Off'
      )}
    </span>
  );
  const controls = a.canEdit ? (
    <div className="relative z-10 ml-auto flex shrink-0 items-center gap-3">
      <Button
        variant="outline"
        size="sm"
        disabled={running}
        onClick={() =>
          run.mutate(a.id, {
            onSuccess: () => toast.success(`${a.name} is running`),
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
      >
        <Play className="size-3.5" />
        Run now
      </Button>
      <Switch
        checked={a.enabled}
        aria-label={a.enabled ? `Turn ${a.name} off` : `Turn ${a.name} on`}
        disabled={save.isPending}
        onCheckedChange={(on) =>
          save.mutate(
            { id: a.id, input: { enabled: on } },
            {
              onSuccess: (s) =>
                toast.success(on ? `${s.name} is on` : `${s.name} is off`, {
                  ...(on && s.nextRunAt && { description: `Next run ${whenNext(s.nextRunAt)}` }),
                }),
              onError: (err) => toast.error(errorMessage(err)),
            },
          )
        }
      />
    </div>
  ) : (
    <Tooltip>
      <TooltipTrigger asChild>
        <Lock
          className="relative z-10 size-3.5 shrink-0 text-muted-foreground"
          aria-label="Made by someone else"
        />
      </TooltipTrigger>
      <TooltipContent>Made by someone else: only they or an owner can change it</TooltipContent>
    </Tooltip>
  );
  return { running, does, status, controls };
}

/** Opens it from anywhere on its card or row; the controls on top stay their own. */
function OpenButton({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block max-w-full truncate text-left font-semibold outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
    >
      {name}
    </button>
  );
}

interface ItemProps {
  automation: Automation;
  onOpen: () => void;
}

/** The path its work takes, drawn (D206), then its name, how it has been going, and controls. */
function AutomationCard({ automation: a, onOpen }: ItemProps) {
  const { running, does, status, controls } = useAutomationParts(a);
  return (
    <SpotlightCard className="relative flex h-full flex-col overflow-clip transition-colors hover:border-foreground/25">
      <div className="relative px-6 pt-7 pb-3">
        <div className="dot-floor absolute inset-0" aria-hidden />
        <StepPath stops={stopsOf(a)} running={running} off={!a.enabled} />
      </div>
      <div className="flex flex-1 flex-col px-6 pt-3 pb-5">
        <OpenButton name={a.name} onOpen={onOpen} />
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
          {describeTrigger(a.schedule, a.event)} · {does}
        </p>
        <p className="mt-1 truncate text-xs text-muted-foreground">
          <ProjectName id={a.projectId} name={a.projectName} />
        </p>
        {a.pausedReason && (
          <p className="mt-2 text-xs font-medium text-amber-700 dark:text-warning">
            {a.pausedReason}
          </p>
        )}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-3 pt-5">
          <div className="relative z-10 flex flex-col gap-1.5">
            <RunStrip runs={a.runs} />
            {status}
          </div>
          {controls}
        </div>
      </div>
    </SpotlightCard>
  );
}

function AutomationRow({ automation: a, onOpen }: ItemProps) {
  const { running, does, status, controls } = useAutomationParts(a);
  return (
    <div className="relative flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-3.5 transition-colors hover:bg-accent/40">
      <div className="min-w-48 flex-1">
        <OpenButton name={a.name} onOpen={onOpen} />
        <p className="truncate text-xs text-muted-foreground">
          <ProjectName id={a.projectId} name={a.projectName} /> ·{' '}
          {describeTrigger(a.schedule, a.event)} · {does}
        </p>
        {a.pausedReason && (
          <p className="mt-1 text-xs font-medium text-amber-700 dark:text-warning">
            {a.pausedReason}
          </p>
        )}
      </div>
      <div className="hidden w-44 shrink-0 xl:block">
        <StepPath stops={stopsOf(a)} running={running} off={!a.enabled} compact max={5} />
      </div>
      <div className="relative z-10 flex shrink-0 flex-col gap-1.5">
        <RunStrip runs={a.runs} />
        {status}
      </div>
      {controls}
    </div>
  );
}

interface RecipeProps {
  recipe: Recipe;
  onPick: () => void;
}

function RecipeWhen({ recipe }: { recipe: Recipe }) {
  const isOwner = useIsOwner();
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Clock className="size-3 shrink-0" aria-hidden />
      {describeTrigger(recipe.draft.schedule, recipe.draft.event)}
      {recipe.usesCommand && !isOwner && (
        <span className="ml-auto inline-flex items-center gap-1">
          <Lock className="size-3" aria-hidden />
          Command needs an owner
        </span>
      )}
    </span>
  );
}

function RecipeCard({ recipe, onPick }: RecipeProps) {
  return (
    <button
      type="button"
      onClick={onPick}
      className="glass relative flex h-full w-full flex-col overflow-clip rounded-2xl p-5 text-left transition-colors hover:border-foreground/25"
    >
      <span className="dot-floor absolute inset-x-0 top-0 h-18" aria-hidden />
      <StepPath stops={stopsOf({ ...recipe.draft, flow: recipe.flow })} compact max={6} />
      <span className="mt-5 font-semibold">{recipe.draft.name}</span>
      <span className="mt-1 mb-4 text-sm text-muted-foreground">{recipe.blurb}</span>
      <span className="mt-auto">
        <RecipeWhen recipe={recipe} />
      </span>
    </button>
  );
}

function RecipeRow({ recipe, onPick }: RecipeProps) {
  return (
    <button
      type="button"
      onClick={onPick}
      className="flex w-full items-center gap-5 px-5 py-3.5 text-left transition-colors hover:bg-accent/40"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{recipe.draft.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{recipe.blurb}</span>
      </span>
      <span className="hidden w-44 shrink-0 md:block">
        <StepPath stops={stopsOf({ ...recipe.draft, flow: recipe.flow })} compact max={5} />
      </span>
      <span className="hidden w-56 shrink-0 lg:block">
        <RecipeWhen recipe={recipe} />
      </span>
      <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}
