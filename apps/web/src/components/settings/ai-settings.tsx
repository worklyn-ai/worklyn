import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Link, useLocation } from 'react-router';
import { BarChart3, Check, Copy, Zap } from 'lucide-react';
import { toast } from 'sonner';
import {
  AUTO_AI,
  ENGINE_ORDER,
  ENGINES,
  fastestModel,
  MODEL_ID,
  type AiChoice,
  type EngineId,
} from '@worklyn/shared';
import { AiLogo } from '@/components/ai/ai-logo';
import { engineStatus } from '@/components/ai/ai-picker';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { Shimmer } from '@/components/ui/loading';
import { Switch } from '@/components/ui/switch';
import { errorMessage } from '@/lib/api';
import { useAiOverview, useIsOwner, useSetQuickFast, useSetWorkspaceAi } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { copyText } from '@/lib/clipboard';

/**
 * The workspace's coding AI (D96): automatic or one AI, and its model. Agents, tasks and chats
 * can still choose their own.
 */
export function AiSettings() {
  const { data: overview } = useAiOverview();
  const owner = useIsOwner();
  const save = useSetWorkspaceAi();
  const location = useLocation();
  const ref = useRef<HTMLElement>(null);
  const [custom, setCustom] = useState('');
  const [flash, setFlash] = useState(false);

  // Arriving from the navbar's AI button (/settings#ai): bring the section into view.
  useEffect(() => {
    if (location.hash !== '#ai' || !overview) return;
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const on = setTimeout(() => setFlash(true), 250);
    const off = setTimeout(() => setFlash(false), 1600);
    return () => {
      clearTimeout(on);
      clearTimeout(off);
    };
  }, [location.hash, overview]);

  const choice = overview?.choice ?? AUTO_AI;
  const pick = (next: AiChoice) => {
    if (!owner || (next.engine === choice.engine && next.model === choice.model)) return;
    save.mutate(next, {
      onSuccess: () => toast.success('AI updated: new work uses it from now on'),
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const tiles: (EngineId | null)[] = [null, ...ENGINE_ORDER];
  const selected = choice.engine;
  const engine = selected ? ENGINES[selected] : null;
  const customModel =
    selected && choice.model && !engine!.models.some((m) => m.id === choice.model)
      ? choice.model
      : null;

  return (
    <section ref={ref} id="ai" className="flex scroll-mt-20 flex-col gap-3">
      <h2 className="text-sm font-medium text-muted-foreground">AI</h2>
      <SpotlightCard
        className={cn(
          'flex flex-col gap-5 p-5 transition-shadow duration-700',
          flash && 'ring-2 ring-primary/40',
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-lg font-semibold tracking-tight">Coding AI</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Agents run with the coding AI installed on each machine, signed in with its own
              account. Pick what new work uses; an agent, task or chat can still choose its own.
            </p>
          </div>
          {/* Usage (D131): what ran and what it cost, yours (and the team's, for owners). */}
          <Button variant="outline" size="sm" asChild className="shrink-0">
            <Link to="/usage">
              <BarChart3 className="size-3.5" />
              Usage
            </Link>
          </Button>
        </div>

        {!overview ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {tiles.map((t) => (
              <Shimmer key={t ?? 'auto'} className="h-[104px] rounded-xl" />
            ))}
          </div>
        ) : (
          <div
            role="radiogroup"
            aria-label="Coding AI"
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            {tiles.map((id) => {
              const active = selected === id;
              const info = id ? overview.engines.find((e) => e.id === id)! : null;
              const installed = !id || (info?.machines ?? 0) > 0;
              const status = id
                ? engineStatus(overview, id)
                : overview.automatic
                  ? `Now: ${ENGINES[overview.automatic].name}`
                  : 'No AI on any machine yet';
              return (
                <button
                  key={id ?? 'auto'}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!owner || save.isPending}
                  onClick={() => pick(id ? { engine: id, model: null } : AUTO_AI)}
                  className={cn(
                    'relative flex flex-col items-start gap-2.5 rounded-xl border p-3.5 text-left transition-all outline-none',
                    'focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default',
                    active
                      ? 'border-primary/60 bg-primary/[0.06] shadow-[0_0_0_1px_var(--color-primary)]'
                      : 'hover:border-foreground/20 hover:bg-accent/40 enabled:cursor-pointer',
                  )}
                >
                  <div className="flex w-full items-center gap-2.5">
                    <span className="flex size-9 items-center justify-center rounded-[10px] border bg-background shadow-xs">
                      <AiLogo engine={id} className={cn('size-5', !installed && 'opacity-40')} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">
                        {id ? ENGINES[id].name : 'Automatic'}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {id ? ENGINES[id].vendor : 'Best on each machine'}
                      </span>
                    </span>
                    {active && (
                      <motion.span
                        layoutId="ai-check"
                        className="ml-auto flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground"
                      >
                        <Check className="size-3" />
                      </motion.span>
                    )}
                  </div>
                  <span className="flex w-full items-center gap-1.5 text-xs text-muted-foreground">
                    {id && (
                      <span
                        aria-hidden
                        className={cn(
                          'size-1.5 rounded-full',
                          info?.paused
                            ? 'bg-warning'
                            : info?.online
                              ? 'bg-success'
                              : 'bg-muted-foreground/40',
                        )}
                      />
                    )}
                    <span className="truncate">{status}</span>
                    {info?.versions[0] && (
                      <span className="ml-auto font-mono text-[11px]">{info.versions[0]}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {overview && engine && selected && (
          <motion.div
            key={selected}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-col gap-2 border-t pt-4"
          >
            <p className="text-sm font-medium">Model</p>
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: null, label: 'Default', hint: `${engine.short}'s own` },
                ...engine.models,
              ].map((m) => {
                const on = choice.model === m.id;
                return (
                  <button
                    key={m.id ?? 'default'}
                    type="button"
                    disabled={!owner || save.isPending}
                    onClick={() => pick({ engine: selected, model: m.id })}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors',
                      on
                        ? 'border-primary/60 bg-primary/10 text-foreground'
                        : 'text-muted-foreground enabled:hover:bg-accent enabled:hover:text-foreground',
                    )}
                  >
                    {on && <Check className="size-3.5" />}
                    {m.label}
                    <span className="text-xs opacity-60">{m.hint}</span>
                  </button>
                );
              })}
              {customModel && (
                <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-primary/60 bg-primary/10 px-3 font-mono text-xs">
                  <Check className="size-3.5" />
                  {customModel}
                </span>
              )}
              {owner && (
                <form
                  className="flex items-center"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!MODEL_ID.test(custom.trim())) return;
                    pick({ engine: selected, model: custom.trim() });
                    setCustom('');
                  }}
                >
                  <input
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                    placeholder="Other model…"
                    aria-label={`Other ${engine.name} model`}
                    className="h-8 w-36 rounded-full border bg-transparent px-3 text-sm outline-none transition-[width] placeholder:text-muted-foreground focus:w-48 focus:border-foreground/30"
                  />
                </form>
              )}
            </div>
            {(overview.engines.find((e) => e.id === selected)?.machines ?? 0) === 0 && (
              <InstallHint id={selected} />
            )}
          </motion.div>
        )}
        {overview && !selected && (
          <p className="border-t pt-4 text-sm text-muted-foreground">
            Each machine uses Claude Code if it has it, then Codex, then Gemini CLI.
          </p>
        )}
        {overview && <QuickTasks quickFast={overview.quickFast} owner={owner} engine={selected} />}
        {!owner && (
          <p className="text-xs text-muted-foreground">Only workspace owners change this.</p>
        )}
      </SpotlightCard>
    </section>
  );
}

/** Quick tasks on the fastest model (D107). */
function QuickTasks({
  quickFast,
  owner,
  engine,
}: {
  quickFast: boolean;
  owner: boolean;
  engine: EngineId | null;
}) {
  const save = useSetQuickFast();
  const labels = (engine ? [engine] : ENGINE_ORDER).map(
    (id) => ENGINES[id].models.find((m) => m.id === fastestModel(id))!.label,
  );
  // "Haiku, GPT-6 Luna or Gemini Flash-Lite"
  const fastest =
    labels.length > 1 ? `${labels.slice(0, -1).join(', ')} or ${labels.at(-1)}` : labels[0];
  return (
    <label className="flex cursor-pointer items-start gap-3 border-t pt-4">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background shadow-xs">
        <Zap className="size-4 text-warning" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">Quick tasks on the fastest model</span>
        <span className="mt-0.5 block text-sm text-muted-foreground">
          Small changes the Manager marks as quick (a typo, a label, a rename, a small config
          change) run on {fastest} when no model was picked. Rework and retries use the normal
          model.
        </span>
      </span>
      <Switch
        className="mt-1"
        checked={quickFast}
        disabled={!owner || save.isPending}
        onCheckedChange={(enabled) =>
          save.mutate(enabled, {
            onSuccess: () =>
              toast.success(
                enabled ? 'Quick tasks use the fastest model' : 'Quick tasks use the normal model',
              ),
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
      />
    </label>
  );
}

function InstallHint({ id }: { id: EngineId }) {
  const engine = ENGINES[id];
  return (
    <div className="mt-1 flex items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm">
      <span className="text-muted-foreground">
        No machine has {engine.name} yet: work waits until one does. Install it, sign in once, then
        restart Worklyn:
      </span>
      <button
        type="button"
        onClick={() => {
          void copyText(engine.install).then((ok) =>
            ok
              ? toast.success('Install command copied')
              : toast.error('Could not copy. Select the text and copy it manually.'),
          );
        }}
        className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-md border bg-background px-2 py-1 font-mono text-xs hover:bg-accent"
      >
        {engine.install}
        <Copy className="size-3" />
      </button>
    </div>
  );
}
