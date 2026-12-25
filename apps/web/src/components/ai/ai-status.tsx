import { AnimatePresence, motion } from 'motion/react';
import { Popover } from 'radix-ui';
import { Link } from 'react-router';
import { ArrowRight, Copy, Cpu, UserRound } from 'lucide-react';
import {
  ENGINE_ORDER,
  ENGINES,
  LIMITS_ENGINES,
  installCommand,
  modelLabel,
  type AiOverview,
  type EngineId,
} from '@worklyn/shared';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAiOverview, useMe } from '@/lib/queries';
import { cn, isWindows } from '@/lib/utils';
import { toast } from 'sonner';
import { AiLogo } from './ai-logo';
import { engineStatus } from './ai-picker';
import { PlanLimitsLines } from './plan-limits';
import { copyText } from '@/lib/clipboard';

/** What an AI signs in with, for those whose account a machine can't name (D195, D196). */
const ACCOUNT_HINT: Partial<Record<EngineId, string>> = {
  opencode: 'The providers set up on it',
  antigravity: 'Its own Google sign-in',
  copilot: 'Its own GitHub sign-in',
};

/**
 * The coding AI the workspace runs on (D96), next to the theme button: its logo at a glance;
 * open it to see every AI, which machines have it, and where to change it.
 */
export function AiStatus() {
  const { data: overview } = useAiOverview();
  const me = useMe().data;
  if (!overview) return null;

  const chosen = overview.choice.engine;
  const active: EngineId | null = chosen ?? overview.automatic;
  const activeInfo = overview.engines.find((e) => e.id === active);
  const tone = !active || !activeInfo?.online ? 'off' : activeInfo.paused ? 'paused' : 'on';
  // The model new work gets: the workspace's pick, else the AI's own default on your machine.
  const ownDefault = activeInfo?.mine.find((m) => m.account?.defaultModel)?.account?.defaultModel;
  const model = active
    ? chosen && overview.choice.model
      ? (activeInfo?.modelNames[overview.choice.model] ?? modelLabel(active, overview.choice.model))
      : ownDefault
        ? modelLabel(active, ownDefault)
        : null
    : null;
  const label = active
    ? `${chosen ? '' : 'Automatic · '}${ENGINES[active].name}${model ? ` · ${model}` : ''}`
    : overview.engines.some((e) => e.machines > 0)
      ? 'Choose an AI'
      : 'No AI on any machine';

  return (
    <Popover.Root>
      <Tooltip>
        <TooltipTrigger asChild>
          <Popover.Trigger
            aria-label={`AI: ${label}`}
            className="glass group relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={active ?? 'none'}
                initial={{ scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.6, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="flex"
              >
                <AiLogo
                  engine={active}
                  className={cn('size-[18px]', !active && 'text-muted-foreground')}
                />
              </motion.span>
            </AnimatePresence>
            <span
              aria-hidden
              className={cn(
                'absolute right-1 bottom-1 size-2 rounded-full ring-2 ring-background',
                tone === 'on' && 'bg-success',
                tone === 'paused' && 'bg-warning',
                tone === 'off' && 'bg-muted-foreground/50',
              )}
            />
          </Popover.Trigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className="z-50 max-h-(--radix-popover-content-available-height) w-80 overflow-y-auto origin-(--radix-popover-content-transform-origin) rounded-2xl border bg-popover p-1.5 text-popover-foreground shadow-xl outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <div className="px-2.5 pt-2 pb-2.5">
            <p className="text-xs text-muted-foreground">New work runs on</p>
            <p className="mt-0.5 flex items-center gap-2 font-medium">
              <AiLogo engine={active} />
              {label}
            </p>
          </div>
          <div className="rounded-xl bg-muted/40 p-1">
            {ENGINE_ORDER.map((id) => {
              const e = overview.engines.find((x) => x.id === id)!;
              const status = engineStatus(overview, id);
              const installed = e.machines > 0;
              return (
                <div
                  key={id}
                  className={cn('rounded-lg px-2 py-2', id === active && 'bg-background shadow-xs')}
                >
                  <div className="flex items-center gap-2.5">
                    <AiLogo engine={id} className={cn('size-5', !installed && 'opacity-40')} />
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          'text-sm leading-tight',
                          !installed && 'text-muted-foreground',
                        )}
                      >
                        {ENGINES[id].name}
                        {e.versions[0] && (
                          <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">
                            {e.versions[0]}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">{status}</p>
                    </div>
                    {installed ? (
                      <span
                        aria-hidden
                        className={cn(
                          'size-2 rounded-full',
                          e.paused
                            ? 'bg-warning'
                            : e.online
                              ? 'bg-success'
                              : 'bg-muted-foreground/40',
                        )}
                      />
                    ) : (
                      <button
                        type="button"
                        title={`Copy: ${installCommand(id, isWindows())}`}
                        onClick={() => {
                          void copyText(installCommand(id, isWindows())).then((ok) =>
                            ok
                              ? toast.success('Install command copied')
                              : toast.error(
                                  'Could not copy. Select the text and copy it manually.',
                                ),
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <Copy className="size-3" />
                        Install
                      </button>
                    )}
                  </div>
                  {installed && (
                    <AccountLines
                      mine={e.mine}
                      model={
                        overview.choice.engine === id && overview.choice.model
                          ? (e.modelNames[overview.choice.model] ??
                            modelLabel(id, overview.choice.model))
                          : null
                      }
                      engine={id}
                    />
                  )}
                  {installed && LIMITS_ENGINES.includes(id) && <PlanLimitsLines engine={id} />}
                </div>
              );
            })}
          </div>
          {me?.user.role === 'owner' ? (
            <Popover.Close asChild>
              <Link
                to="/settings/ai"
                className="mt-1.5 flex items-center justify-between rounded-lg px-2.5 py-2 text-sm transition-colors hover:bg-accent"
              >
                Change the AI and model
                <ArrowRight className="size-4 text-muted-foreground" />
              </Link>
            </Popover.Close>
          ) : (
            <p className="px-2.5 pt-2.5 pb-1.5 text-xs text-muted-foreground">
              The workspace owner picks the default. You can pick another AI for a chat or task.
            </p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type Mine = AiOverview['engines'][number]['mine'];

const METHOD: Record<string, string> = {
  subscription: 'Signed in',
  'api-key': 'API key',
  cloud: 'Cloud',
};

/**
 * Your own machines' sign-in for one AI (D97): the account, its plan, and the model new work
 * gets (the workspace's pick, else the AI's own default).
 */
function AccountLines({
  mine,
  model,
  engine,
}: {
  mine: Mine;
  model: string | null;
  engine: EngineId;
}) {
  // One line per distinct account: two machines signed in alike read as one.
  const seen = new Map<string, Mine[number]>();
  for (const m of mine) {
    const key = m.account
      ? `${m.account.method}:${m.account.email}:${m.account.organization}`
      : 'none';
    if (!seen.has(key)) seen.set(key, m);
  }
  const rows = [...seen.values()].slice(0, 2);
  const fallback = rows.find((r) => r.account?.defaultModel)?.account?.defaultModel ?? null;
  const used = model ?? (fallback ? modelLabel(engine, fallback) : null);
  return (
    <div className="mt-1.5 ml-[30px] flex flex-col gap-1 border-l pl-2.5">
      {rows.map((r) => {
        const a = r.account;
        const who = a?.email || (a?.method ? METHOD[a.method] : null);
        const extra = [a?.plan && `${a.plan} plan`, a?.organization].filter(Boolean).join(' · ');
        // Account on one line, plan and organization under it: long names truncate inside
        // the card instead of running past its edge.
        return (
          <div key={r.worker} className="flex min-w-0 items-start gap-1.5 text-xs">
            <UserRound aria-hidden className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="min-w-0 truncate" title={(who ?? extra) || undefined}>
                  {who ??
                    (extra ? (
                      extra
                    ) : (
                      <span className="text-muted-foreground">
                        {ACCOUNT_HINT[engine] ?? 'Account unknown'}
                      </span>
                    ))}
                </span>
                {seen.size > 1 && (
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                    {r.worker}
                  </span>
                )}
              </div>
              {who && extra && (
                <p className="truncate text-[11px] text-muted-foreground" title={extra}>
                  {extra}
                </p>
              )}
            </div>
          </div>
        );
      })}
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Cpu aria-hidden className="size-3 shrink-0" />
        <span className="truncate">
          {used ? (
            <>
              <span className="text-foreground">{used}</span>
              {!model && ' · its default'}
            </>
          ) : (
            'Its default model'
          )}
        </span>
      </div>
    </div>
  );
}
