import { useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Bot, Cpu, Laptop, Minus, Pencil, Plus, Server, ShieldOff, Puzzle } from 'lucide-react';
import { toast } from 'sonner';
import { ENGINES, isBuilder, type Worker } from '@worklyn/shared';
import { AiLogo } from '@/components/ai/ai-logo';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { timeAgo } from '@/components/tasks/task-status';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { LearnMore } from '@/components/ui/info-tip';
import { Switch } from '@/components/ui/switch';
import { AddWorkerSheet } from '@/components/workers/add-worker-sheet';
import { errorMessage } from '@/lib/api';
import {
  useIsOwner,
  useMe,
  useRevokeWorker,
  useTeam,
  useUpdateWorker,
  useWorkers,
} from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Pick } from '@/components/ui/select';
import { CardsLoading } from '@/components/ui/loading';
import { Pager, usePages } from '@/components/ui/pager';

const MAX_AGENTS = 8;

/** Whose machine this is (D68): their own work runs here first. */
function OwnerPicker({ w }: { w: Worker }) {
  const team = useTeam();
  const update = useUpdateWorker();
  return (
    <Pick
      size="sm"
      aria-label={`Whose machine is ${w.name}`}
      value={w.owner?.id ?? ''}
      disabled={update.isPending}
      onChange={(v) =>
        update.mutate(
          { id: w.id, input: { ownerUserId: v || null } },
          {
            onSuccess: (x) =>
              toast.success(`${x.name} now belongs to ${x.owner?.name ?? 'the team'}`),
            onError: (err) => toast.error(errorMessage(err)),
          },
        )
      }
      options={[
        { value: '', label: 'Shared' },
        ...(team.data?.members ?? [])
          .filter((m) => isBuilder(m.role))
          .map((m) => ({ value: m.id, label: m.name })),
      ]}
      className="-ml-1 h-6 w-auto gap-1 border-transparent bg-transparent px-1.5 text-xs text-muted-foreground shadow-none hover:border-input"
    />
  );
}

/** How many agents this machine runs at once; applies immediately, no restart. */
function AgentsAtOnce({ w }: { w: Worker }) {
  const update = useUpdateWorker();
  const set = (n: number) =>
    update.mutate(
      { id: w.id, input: { maxConcurrency: n } },
      {
        onSuccess: () => toast.success(`${w.name} runs up to ${n} agent${n === 1 ? '' : 's'}`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  const step = (label: string, icon: React.ReactNode, n: number, disabled: boolean) => (
    <button
      type="button"
      aria-label={label}
      disabled={disabled || update.isPending}
      onClick={() => set(n)}
      className="flex h-6 w-6 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-30"
    >
      {icon}
    </button>
  );
  return (
    <div className="mt-1 flex items-center gap-2">
      {step(
        `Fewer agents on ${w.name}`,
        <Minus className="h-3 w-3" />,
        w.maxConcurrency - 1,
        w.maxConcurrency <= 1,
      )}
      <span className="min-w-[2.75rem] text-center font-mono">
        {w.running} / {w.maxConcurrency}
      </span>
      {step(
        `More agents on ${w.name}`,
        <Plus className="h-3 w-3" />,
        w.maxConcurrency + 1,
        w.maxConcurrency >= MAX_AGENTS,
      )}
    </div>
  );
}

/** "Only my tasks" (D82): the machine runs work its owner asked for, nothing else. */
function OnlyOwnerToggle({ w }: { w: Worker }) {
  const update = useUpdateWorker();
  // Show the new position at once while the change is saved; it springs back on error.
  const on = update.isPending
    ? (update.variables.input.onlyOwnerTasks ?? w.onlyOwnerTasks)
    : w.onlyOwnerTasks;
  const id = `only-owner-${w.id}`;
  return (
    <div className="flex items-start gap-3 text-xs">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <span className="block text-[13px] font-medium">
          Only {w.owner ? `${w.owner.name}'s` : "its owner's"} work
        </span>
        <span className="mt-0.5 block text-muted-foreground">
          {on
            ? 'Teammates’ tasks wait for their own machines instead of running here.'
            : 'Off: also helps with teammates’ tasks when their machines are busy or offline.'}
        </span>
      </label>
      <Switch
        id={id}
        className="mt-0.5"
        checked={on}
        aria-busy={update.isPending}
        onCheckedChange={(checked) =>
          !update.isPending &&
          update.mutate(
            { id: w.id, input: { onlyOwnerTasks: checked } },
            {
              onSuccess: (x) =>
                toast.success(
                  x.onlyOwnerTasks
                    ? `${x.name} now only runs ${x.owner?.name ?? 'its owner'}'s work`
                    : `${x.name} helps with everyone's work again`,
                ),
              onError: (err) => toast.error(errorMessage(err)),
            },
          )
        }
      />
    </div>
  );
}

/**
 * The machine's name, renamed in place (D99): click it, type, Enter or click away to save,
 * Esc to keep the old one.
 */
function MachineName({ w }: { w: Worker }) {
  const update = useUpdateWorker();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(w.name);
  const done = useRef(false);

  const start = () => {
    done.current = false;
    setDraft(w.name);
    setEditing(true);
  };
  const save = () => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const name = draft.trim().replace(/s+/g, ' ');
    if (!name || name === w.name) return;
    update.mutate(
      { id: w.id, input: { name } },
      {
        onSuccess: () => toast.success(`Renamed to ${name}`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        maxLength={60}
        aria-label="Machine name"
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') {
            done.current = true;
            setEditing(false);
          }
        }}
        className="-mx-1.5 -my-0.5 h-7 w-full max-w-64 rounded-md border bg-transparent px-1.5 font-semibold outline-none focus:border-foreground/30"
      />
    );
  }
  const shown = update.isPending ? (update.variables?.input.name ?? w.name) : w.name;
  return (
    <button
      type="button"
      onClick={start}
      title="Rename"
      className="group/name -mx-1.5 -my-0.5 flex h-7 max-w-full items-center gap-1.5 rounded-md px-1.5 text-left font-semibold transition-colors hover:bg-accent/60"
    >
      <span className="truncate">{shown}</span>
      <Pencil
        aria-hidden
        className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/name:opacity-100 group-focus-visible/name:opacity-100"
      />
    </button>
  );
}

function WorkerCard({
  w,
  onRevoke,
  canManage,
  isMine,
}: {
  w: Worker;
  onRevoke: () => void;
  canManage: boolean;
  /** The viewer's own machine: they may change how it works (D82). */
  isMine: boolean;
}) {
  return (
    <SpotlightCard className="p-5">
      <div className="flex items-start gap-4">
        <span className="relative flex h-11 w-11 items-center justify-center rounded-full border">
          {w.kind === 'local' ? <Laptop className="h-5 w-5" /> : <Server className="h-5 w-5" />}
          <span className="absolute -right-0.5 -top-0.5 flex h-3 w-3">
            {w.online && (
              <motion.span
                className="absolute inset-0 rounded-full bg-success"
                animate={{ scale: [1, 2.2], opacity: [0.6, 0] }}
                transition={{ duration: 1.8, repeat: Infinity }}
              />
            )}
            <span
              className={cn(
                'relative h-3 w-3 rounded-full border-2 border-card',
                w.online ? 'bg-success' : 'bg-muted-foreground/50',
              )}
            />
          </span>
        </span>
        <div className="min-w-0 flex-1">
          {canManage || isMine ? (
            <MachineName w={w} />
          ) : (
            <div className="truncate font-semibold">{w.name}</div>
          )}
          <div className="flex min-h-6 flex-wrap items-center gap-x-1 text-xs whitespace-pre text-muted-foreground">
            {w.online
              ? 'Online'
              : w.lastSeenAt
                ? `Last seen ${timeAgo(w.lastSeenAt)}`
                : 'Waiting to connect'}
            {' · '}
            {w.kind === 'local' ? 'Built-in' : 'Remote'}
            {' · '}
            {canManage ? <OwnerPicker w={w} /> : (w.owner?.name ?? 'Shared')}
          </div>
        </div>
        {canManage && w.kind === 'remote' && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onRevoke}
            className="text-muted-foreground hover:text-destructive"
          >
            <ShieldOff className="h-3.5 w-3.5" />
            Revoke
          </Button>
        )}
      </div>
      <dl className="mt-5 grid grid-cols-3 gap-3 text-xs">
        <div>
          <dt className="flex items-center gap-1 text-muted-foreground">
            <Cpu className="h-3 w-3" /> System
          </dt>
          <dd className="mt-1 truncate font-mono" title={w.os ?? ''}>
            {w.os ?? '—'}
          </dd>
        </div>
        <div>
          <dt className="flex items-center gap-1 text-muted-foreground">
            <Bot className="h-3 w-3" /> AI
          </dt>
          <dd className="mt-1">
            {w.engines.length ? (
              <span className="flex items-center gap-1.5">
                {w.engines.map((e) => (
                  <Tooltip key={e.id}>
                    <TooltipTrigger asChild>
                      <span
                        tabIndex={0}
                        aria-label={`${ENGINES[e.id].name} ${e.version}${e.pausedUntil ? ', paused' : ''}`}
                        className={cn(
                          'relative flex size-6 items-center justify-center rounded-md border bg-background',
                          e.pausedUntil && 'opacity-50',
                        )}
                      >
                        <AiLogo engine={e.id} className="size-3.5" />
                        {e.pausedUntil && (
                          <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-warning ring-2 ring-background" />
                        )}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {ENGINES[e.id].name} {e.version}
                      {e.pausedUntil &&
                        ` · paused until ${new Date(e.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                    </TooltipContent>
                  </Tooltip>
                ))}
              </span>
            ) : (
              <span className={cn('font-mono', w.os && 'text-warning')}>
                {w.os ? 'none found' : '—'}
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground" title="Running now / agents at once">
            Agents
          </dt>
          <dd>
            {canManage || isMine ? (
              <AgentsAtOnce w={w} />
            ) : (
              <span className="mt-1 block font-mono">
                {w.running} / {w.maxConcurrency}
              </span>
            )}
          </dd>
        </div>
      </dl>
      {w.pausedUntil && (
        <div className="mt-4 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
          <span className="font-medium">Paused:</span> {w.pauseReason ?? 'usage limit'}, until{' '}
          {new Date(w.pausedUntil).toLocaleString()}. It takes no new work until then.
        </div>
      )}
      {w.owner && (canManage || isMine) && (
        <div className="mt-4 border-t pt-3">
          <OnlyOwnerToggle w={w} />
        </div>
      )}
      {w.plugins.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t pt-3">
          <span className="mr-1 flex items-center gap-1 text-xs text-muted-foreground">
            <Puzzle className="h-3 w-3" /> Plugins
          </span>
          {w.plugins.map((p) => (
            <span
              key={p}
              className="rounded-md border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
              title={p}
            >
              {p.split('@')[0]}
            </span>
          ))}
        </div>
      )}
    </SpotlightCard>
  );
}

export function WorkersPage() {
  const workers = useWorkers();
  const isOwner = useIsOwner();
  const { data: me } = useMe();
  const revoke = useRevokeWorker();
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<Worker | null>(null);

  const confirmRevoke = () => {
    if (!revoking) return;
    const name = revoking.name;
    revoke.mutate(revoking.id, {
      onSuccess: () =>
        toast.success(`"${name}" revoked`, { description: 'Its credential no longer works.' }),
      onError: (err) => toast.error(errorMessage(err)),
    });
    setRevoking(null);
  };

  const paged = usePages(workers.data ?? [], 10);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Workers</h1>
          <p className="mt-1 text-muted-foreground">
            Machines that run your agents. <LearnMore page="concepts#workers" />
          </p>
        </div>
        {isOwner && (
          <Button onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />
            Add a worker
          </Button>
        )}
      </header>
      {me && !isOwner && (
        <p className="-mt-4 text-sm text-muted-foreground">
          Should your computer run work too? Ask an owner to add it here and send you its link.
        </p>
      )}

      {workers.isPending ? (
        <CardsLoading count={2} className="sm:grid-cols-2" cardClassName="h-40" />
      ) : workers.isError ? (
        <p className="text-sm text-destructive">{errorMessage(workers.error)}</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {paged.shown.map((w, i) => (
            <motion.div
              key={w.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i, 8) * 0.05 }}
            >
              <WorkerCard
                w={w}
                onRevoke={() => setRevoking(w)}
                canManage={isOwner}
                isMine={Boolean(me && w.owner?.id === me.user.id)}
              />
            </motion.div>
          ))}
        </div>
      )}

      <Pager {...paged.pager} />

      <AddWorkerSheet open={adding} onOpenChange={setAdding} />

      <AlertDialog open={revoking !== null} onOpenChange={(o) => !o && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke "{revoking?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              It is disconnected at once, and a task it is running is marked lost (you can retry it
              on another worker). This cannot be undone; to reconnect it, add the machine again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmRevoke}>
              Revoke worker
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
