import { useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { Link } from 'react-router';
import { BarChart3, Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import {
  aiLabel,
  AUTO_AI,
  ENGINE_ORDER,
  ENGINES,
  fastestModel,
  installCommand,
  modelLabel,
  MODEL_ID,
  type AiChoice,
  type EngineId,
} from '@worklyn/shared';
import { AiLogo } from '@/components/ai/ai-logo';
import { engineStatus, ReportedModels } from '@/components/ai/ai-picker';
import {
  OwnersOnly,
  SettingsList,
  SettingsPane,
  ToggleRow,
} from '@/components/settings/settings-row';
import { Button } from '@/components/ui/button';
import { Shimmer } from '@/components/ui/loading';
import { InfoTip } from '@/components/ui/info-tip';
import { errorMessage } from '@/lib/api';
import { useAiOverview, useIsOwner, useSetQuickFast, useSetWorkspaceAi } from '@/lib/queries';
import { cn, isWindows } from '@/lib/utils';
import { copyText } from '@/lib/clipboard';

/** The workspace's AI in a few words: "Codex · GPT-6.3 Astra", "Automatic". */
export function useChoiceLabel(): string | null {
  const overview = useAiOverview().data;
  if (!overview) return null;
  const { engine, model } = overview.choice;
  const name = engine && model && overview.engines.find((e) => e.id === engine)?.modelNames[model];
  return name ? `${ENGINES[engine].short} · ${name}` : aiLabel(overview.choice, true);
}

/** What signing in takes, and what its models are, for the AIs where that isn't obvious. */
const MODEL_INFO: Partial<Record<EngineId, ReactNode>> = {
  opencode: (
    <>
      Any provider’s models (Hugging Face, OpenRouter, your own API keys) or local ones (Ollama, LM
      Studio), as set up on each machine with <code>opencode auth login</code>. Keys stay on that
      machine. A local model needs a context of 64k tokens or more.
    </>
  ),
  antigravity: (
    <>
      It uses the Google account signed in on each machine: run <code>agy</code> once.
    </>
  ),
  copilot: (
    <>
      It uses the GitHub account signed in on each machine: <code>copilot login</code>.
    </>
  ),
};

/** What a run can cost: always in view. */
const MODEL_COST: Partial<Record<EngineId, string>> = {
  opencode: 'API models may charge for every run.',
  copilot: 'Runs count toward your plan’s premium requests.',
};

/**
 * The workspace's coding AI (D96): automatic or one AI, and its model. Agents, tasks and chats
 * can still choose their own.
 */
export function AiPane() {
  const { data: overview } = useAiOverview();
  const owner = useIsOwner();
  const save = useSetWorkspaceAi();
  const [custom, setCustom] = useState('');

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
  const info = overview?.engines.find((e) => e.id === selected);
  const reported = info?.models ?? [];
  // Worklyn's own short list only while no machine has said what it has (D197).
  const known = reported.length ? [] : (engine?.models ?? []);
  // Not among the choices below: typed in, or the list isn't shown (members).
  const customModel =
    selected &&
    choice.model &&
    !known.some((m) => m.id === choice.model) &&
    !(owner && reported.includes(choice.model))
      ? choice.model
      : null;

  return (
    <SettingsPane
      title="Coding AI"
      description="What new work runs on. An agent, task or chat can pick its own."
      info="Agents run with the coding AI installed on each machine, signed in with its own account."
      docs="coding-ais"
      action={
        // Usage (D131): what ran and what it cost, yours (and the team's, for owners).
        <Button variant="outline" size="sm" asChild className="shrink-0">
          <Link to="/usage">
            <BarChart3 className="size-3.5" />
            Usage
          </Link>
        </Button>
      }
    >
      {!overview ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {tiles.map((t) => (
            <Shimmer key={t ?? 'auto'} className="h-[104px] rounded-xl" />
          ))}
        </div>
      ) : (
        <div
          role="radiogroup"
          aria-label="Coding AI"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3"
        >
          {tiles.map((id) => {
            const active = selected === id;
            const info = id ? overview.engines.find((e) => e.id === id)! : null;
            const installed = !id || (info?.machines ?? 0) > 0;
            const status = id
              ? engineStatus(overview, id)
              : overview.automatic
                ? `Now: ${ENGINES[overview.automatic].name}`
                : overview.engines.some((e) => e.machines > 0)
                  ? 'Nothing to pick: choose an AI'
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
          <p className="flex items-center gap-1 text-sm font-medium">
            Model
            {(MODEL_INFO[selected] || reported.length > 0) && (
              <InfoTip about="models">
                {MODEL_INFO[selected]}{' '}
                {reported.length > 0 &&
                  'The list comes from your machines: restart Worklyn there to see new models.'}
              </InfoTip>
            )}
          </p>
          {MODEL_COST[selected] && (
            <p className="text-sm text-muted-foreground">{MODEL_COST[selected]}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {[{ id: null, label: 'Default', hint: `${engine.short}'s own` }, ...known].map((m) => {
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
                  placeholder={selected === 'opencode' ? 'provider/model…' : 'Other model…'}
                  aria-label={`Other ${engine.name} model`}
                  className="h-8 w-36 rounded-full border bg-transparent px-3 text-sm outline-none transition-[width] placeholder:text-muted-foreground focus:w-48 focus:border-foreground/30"
                />
              </form>
            )}
          </div>
          {owner && (
            <div className="max-w-md">
              <ReportedModels
                engine={selected}
                models={reported}
                names={info?.modelNames}
                value={choice.model}
                onPick={(model) => pick({ engine: selected, model })}
              />
            </div>
          )}
          {(info?.machines ?? 0) === 0 && <InstallHint id={selected} />}
        </motion.div>
      )}
      {overview && !selected && (
        <p className="flex items-center gap-1 text-sm text-muted-foreground">
          Claude Code if a machine has it, then Codex, then Gemini CLI.
          <InfoTip about="Automatic">
            OpenCode, Antigravity CLI and GitHub Copilot CLI are only used when you pick them.
          </InfoTip>
        </p>
      )}
      {!owner && <OwnersOnly />}
    </SettingsPane>
  );
}

/** Quick tasks on the fastest model (D107). */
export function QuickTasksPane() {
  const { data: overview } = useAiOverview();
  const owner = useIsOwner();
  const engine = overview?.choice.engine ?? null;
  const save = useSetQuickFast();
  const labels = (engine ? [engine] : ENGINE_ORDER).flatMap((id) => {
    const model = fastestModel(id);
    return model ? [modelLabel(id, model)] : [];
  });
  // "Haiku, GPT-6 Luna or Gemini Flash-Lite"
  const fastest =
    labels.length > 1 ? `${labels.slice(0, -1).join(', ')} or ${labels.at(-1)}` : labels[0];
  return (
    <SettingsPane
      title="Quick tasks"
      description="Small changes, like a typo or a rename, on the fastest model."
      info="The Manager marks which tasks are quick. Rework, retries, and work with a picked model use the normal one."
    >
      <SettingsList>
        <ToggleRow
          title="Use the fastest model"
          note={
            fastest
              ? `Now: ${fastest}`
              : engine &&
                `${ENGINES[engine].name} has no fixed fastest model, so this changes nothing.`
          }
          checked={overview?.quickFast ?? false}
          disabled={!overview || !owner || save.isPending}
          onChange={(on) =>
            save.mutate(on, {
              onSuccess: () =>
                toast.success(
                  on ? 'Quick tasks use the fastest model' : 'Quick tasks use the normal model',
                ),
              onError: (err) => toast.error(errorMessage(err)),
            })
          }
        />
      </SettingsList>
      {!owner && <OwnersOnly />}
    </SettingsPane>
  );
}

function InstallHint({ id }: { id: EngineId }) {
  const engine = ENGINES[id];
  const install = installCommand(id, isWindows());
  return (
    <div className="mt-1 flex items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm">
      <span className="text-muted-foreground">
        No machine has {engine.name} yet: work waits until one does. Install it, sign in once, then
        restart Worklyn:
      </span>
      <button
        type="button"
        onClick={() => {
          void copyText(install).then((ok) =>
            ok
              ? toast.success('Install command copied')
              : toast.error('Could not copy. Select the text and copy it manually.'),
          );
        }}
        className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-md border bg-background px-2 py-1 font-mono text-xs hover:bg-accent"
      >
        {install}
        <Copy className="size-3" />
      </button>
    </div>
  );
}
