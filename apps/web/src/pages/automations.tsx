import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { motion } from 'motion/react';
import {
  CirclePause,
  Clock,
  FolderGit2,
  Loader2,
  Lock,
  Play,
  Plus,
  Sparkles,
  Terminal,
  CalendarSync,
} from 'lucide-react';
import { toast } from 'sonner';
import { describeTrigger, flatten, type Automation } from '@worklyn/shared';
import { AutomationSheet, type AutomationTarget } from '@/components/automations/automation-sheet';
import { RECIPES, describeSteps, whenNext, type Recipe } from '@/components/automations/recipes';
import { RunStrip, RUN_STYLE } from '@/components/automations/run-history';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { CardsLoading } from '@/components/ui/loading';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AgentAvatar } from '@/components/agent-avatar';
import { errorMessage } from '@/lib/api';
import { useAgentDirectory } from '@/lib/agent-directory';
import { useAutomations, useIsOwner, useRunAutomation, useSaveAutomation } from '@/lib/queries';
import { cn } from '@/lib/utils';

const EASE = [0.22, 1, 0.36, 1] as const;

export function AutomationsPage() {
  const automations = useAutomations();
  const [target, setTarget] = useState<AutomationTarget | null>(null);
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

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Automations</h1>
          <p className="mt-1 max-w-2xl text-muted-foreground">
            Work that runs by itself. A quick check runs first without AI; the agents step in only
            when something needs doing.
          </p>
        </div>
        <Button onClick={() => setTarget({ kind: 'new', describe: true })}>
          <Plus className="size-4" />
          New automation
        </Button>
      </header>

      {automations.isPending ? (
        <CardsLoading count={3} cardClassName="h-28" />
      ) : automations.isError ? (
        <p className="text-sm text-destructive">{errorMessage(automations.error)}</p>
      ) : (
        <>
          {list.length > 0 && (
            <section className="flex flex-col gap-3">
              {list.map((a, i) => (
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

          <section className="flex flex-col gap-4">
            <div>
              <h2 className="text-lg font-semibold">
                {list.length ? 'More ideas' : 'Start from a recipe'}
              </h2>
              <p className="text-sm text-muted-foreground">
                Pick one and adjust it, or describe your own in a sentence.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {RECIPES.map((r, i) => (
                <motion.div
                  key={r.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.05 + i * 0.05, duration: 0.35, ease: EASE }}
                >
                  <RecipeCard
                    recipe={r}
                    onPick={() =>
                      setTarget({ kind: 'new', draft: { ...r.draft, flow: r.flow ?? null } })
                    }
                  />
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
                  <Sparkles className="size-5 text-amber-500" aria-hidden />
                  <span className="font-medium">Describe your own</span>
                  <span className="text-sm text-muted-foreground">
                    “Every Monday, check for outdated packages…”
                  </span>
                </button>
              </motion.div>
            </div>
          </section>
        </>
      )}

      <AutomationSheet target={shown} onOpenChange={(open) => !open && close()} />
    </div>
  );
}

function AutomationCard({ automation: a, onOpen }: { automation: Automation; onOpen: () => void }) {
  const run = useRunAutomation();
  const save = useSaveAutomation();
  const running = a.runs[0]?.status === 'running' || run.isPending;
  const next = whenNext(a.nextRunAt);
  const last = a.runs.find((r) => r.status !== 'skipped');
  // Who does it (D111): a custom agent shows its face on the card.
  const directory = useAgentDirectory();
  const agentId = a.action.kind === 'ask' || a.action.kind === 'task' ? a.action.agentId : null;
  const agent = agentId ? directory.byId.get(agentId) : undefined;
  const nameOf = (id: string | null) => (id ? (directory.byId.get(id)?.name ?? null) : null);

  return (
    <SpotlightCard
      className={cn(
        'group flex cursor-pointer flex-col gap-4 p-5 transition-opacity sm:flex-row sm:items-center',
        !a.enabled && 'opacity-80',
      )}
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onOpen();
      }}
    >
      <div className="flex min-w-0 flex-1 items-start gap-4">
        <span
          className={cn(
            'relative flex size-11 shrink-0 items-center justify-center rounded-2xl ring-1 transition-colors',
            a.enabled
              ? 'bg-gradient-to-br from-amber-400/25 to-primary/15 text-amber-600 ring-amber-400/30 dark:text-amber-300'
              : 'bg-muted text-muted-foreground ring-border',
          )}
        >
          {a.enabled ? (
            <CalendarSync className="size-5" aria-hidden />
          ) : (
            <CirclePause className="size-5" aria-hidden />
          )}
          {running && (
            <span className="absolute -right-0.5 -top-0.5 flex size-3">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-amber-400 opacity-60" />
              <span className="relative inline-flex size-3 rounded-full bg-amber-400 ring-2 ring-background" />
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="truncate font-semibold">{a.name}</h3>
            <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
              <FolderGit2 className="size-3" aria-hidden />
              {a.projectName}
            </span>
            {agent && (
              <span className="inline-flex items-center gap-1 rounded-full border py-0.5 pr-2 pl-0.5 text-[11px] text-muted-foreground">
                <AgentAvatar role={agent.role} agentId={agent.id} size={16} badge={false} />
                {agent.name}
              </span>
            )}
            {!a.canEdit && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Lock
                    className="size-3.5 text-muted-foreground"
                    aria-label="Made by someone else"
                  />
                </TooltipTrigger>
                <TooltipContent>
                  Made by someone else: only they or an owner can change it
                </TooltipContent>
              </Tooltip>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            <span className="text-foreground/80">{describeTrigger(a.schedule, a.event)}</span> ·{' '}
            {a.flow
              ? `A flow of ${flatten(a.flow).length} step${flatten(a.flow).length === 1 ? '' : 's'}`
              : describeSteps(a.check, a.action, nameOf)}
          </p>
          {a.check && (
            <p className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted/70 px-2 py-0.5 font-mono text-xs text-muted-foreground">
              <Terminal className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{a.check.command}</span>
            </p>
          )}
          {a.pausedReason && (
            <p className="mt-2 text-xs font-medium text-amber-700 dark:text-warning">
              {a.pausedReason}
            </p>
          )}
        </div>
      </div>

      <div
        className="flex shrink-0 items-center justify-between gap-5 sm:justify-end"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col items-start gap-1.5 sm:items-end">
          <RunStrip runs={a.runs} />
          <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
            {running ? (
              <>
                <Loader2 className="size-3 animate-spin" aria-hidden />
                Running now
              </>
            ) : a.runs[0]?.approval ? (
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
        </div>
        {a.canEdit && (
          <div className="flex items-center gap-3">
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
                        ...(on &&
                          s.nextRunAt && { description: `Next run ${whenNext(s.nextRunAt)}` }),
                      }),
                    onError: (err) => toast.error(errorMessage(err)),
                  },
                )
              }
            />
          </div>
        )}
      </div>
    </SpotlightCard>
  );
}

function RecipeCard({ recipe, onPick }: { recipe: Recipe; onPick: () => void }) {
  const isOwner = useIsOwner();
  const Icon = recipe.icon;
  const locked = recipe.usesCommand && !isOwner;
  return (
    <button
      type="button"
      onClick={onPick}
      className="glass group flex h-full w-full flex-col rounded-2xl p-5 text-left transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-lg"
    >
      <span
        className={cn(
          'flex size-10 items-center justify-center rounded-xl bg-gradient-to-br ring-1 ring-border',
          recipe.tint,
        )}
      >
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="mt-4 flex items-center gap-2 font-semibold">
        {recipe.draft.name}
        {recipe.flow && (
          <span className="rounded-full border px-1.5 py-px text-[10px] font-medium text-muted-foreground">
            Flow
          </span>
        )}
      </span>
      <span className="mt-1 text-sm text-muted-foreground">{recipe.blurb}</span>
      <span className="mt-auto flex items-center gap-1.5 pt-4 text-xs text-muted-foreground">
        <Clock className="size-3" aria-hidden />
        {describeTrigger(recipe.draft.schedule, recipe.draft.event)}
        {locked && (
          <span className="ml-auto inline-flex items-center gap-1">
            <Lock className="size-3" aria-hidden />
            Command needs an owner
          </span>
        )}
      </span>
    </button>
  );
}
