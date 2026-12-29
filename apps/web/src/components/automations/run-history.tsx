import { Link } from 'react-router';
import { useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { useAutomationRuns, useDecideRun } from '@/lib/queries';
import type { AutomationRun, AutomationRunStatus } from '@worklyn/shared';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { timeAgo } from '@/components/tasks/task-status';
import { cn } from '@/lib/utils';
import { Pager } from '@/components/ui/pager';

export const RUN_STYLE: Record<AutomationRunStatus, { label: string; dot: string; text: string }> =
  {
    waiting: { label: 'Waiting', dot: 'bg-foreground/40', text: 'text-muted-foreground' },
    running: {
      label: 'Running',
      dot: 'bg-running animate-pulse',
      text: 'text-running',
    },
    passed: {
      label: 'Passed',
      dot: 'bg-emerald-500',
      text: 'text-emerald-600 dark:text-emerald-400',
    },
    done: { label: 'Done', dot: 'bg-primary', text: 'text-primary' },
    failed: { label: 'Failed', dot: 'bg-destructive', text: 'text-destructive' },
    skipped: { label: 'Skipped', dot: 'bg-muted-foreground/30', text: 'text-muted-foreground' },
  };

/** Where a run's result lives: its task, its chat, or its goal. */
export function runLink(r: AutomationRun): string | null {
  if (r.conversationId) return `/chat/${r.conversationId}`;
  if (r.goalId) return `/goals/${r.goalId}`;
  if (r.taskId) return `/tasks/${r.taskId}`;
  if (r.checkTaskId && r.status === 'failed') return `/tasks/${r.checkTaskId}`;
  return null;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString([], {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** The last runs as a row of dots, oldest first: a glance at how it has been going. */
export function RunStrip({ runs }: { runs: AutomationRun[] }) {
  const shown = [...runs].reverse();
  return (
    <div className="flex items-center gap-1" aria-label="Recent runs">
      {Array.from({ length: Math.max(0, 10 - shown.length) }, (_, i) => (
        <span
          key={`empty-${i}`}
          className="size-2 rounded-full border border-dashed border-muted-foreground/25"
        />
      ))}
      {shown.map((r) => (
        <Tooltip key={r.id}>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              className={cn(
                'size-2 rounded-full outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring',
                RUN_STYLE[r.status].dot,
              )}
            />
          </TooltipTrigger>
          <TooltipContent>
            <span className="font-medium">{RUN_STYLE[r.status].label}</span> · {when(r.startedAt)}
            {r.event && <span className="block max-w-64 opacity-80">{r.event}</span>}
            {r.note && <span className="block max-w-64 opacity-80">{r.note}</span>}
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

/** How long a run took: "42s", "3m", "1h 5m". */
function took(from: string, to: string): string {
  const s = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`;
}

const STEP_DOT: Record<NonNullable<AutomationRun['steps']>[number]['status'], string> = {
  running: 'bg-running animate-pulse',
  waiting: 'bg-amber-400',
  success: 'bg-emerald-500',
  failure: 'bg-destructive',
  skipped: 'bg-muted-foreground/30',
};

/** A run waiting for you (D116): approve or decline right here. */
function Approval({ run }: { run: AutomationRun }) {
  const decide = useDecideRun();
  if (!run.approval) return null;
  const answer = (approve: boolean) =>
    decide.mutate(
      { runId: run.id, approve },
      {
        onSuccess: () => toast.success(approve ? 'Approved: it carries on' : 'Declined'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  return (
    <div className="mx-4 mb-3 flex flex-col gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
      <p className="text-sm font-medium">Your approval is needed</p>
      <p className="text-sm whitespace-pre-wrap text-muted-foreground">{run.approval.message}</p>
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={decide.isPending} onClick={() => answer(true)}>
          <Check className="size-3.5" />
          Approve
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={decide.isPending}
          onClick={() => answer(false)}
        >
          <X className="size-3.5" />
          Decline
        </Button>
        <span className="ml-auto text-xs text-muted-foreground">
          No answer counts as no in {until(run.approval.until)}
        </span>
      </div>
    </div>
  );
}

/** "3h", "2d": how long until a moment. */
function until(iso: string): string {
  const ms = Math.max(0, Date.parse(iso) - Date.now());
  const h = Math.round(ms / 3_600_000);
  return h < 1
    ? `${Math.max(1, Math.round(ms / 60_000))}m`
    : h < 48
      ? `${h}h`
      : `${Math.round(h / 24)}d`;
}

/** A flow run's steps, in the order they ran (D116). */
function Timeline({ run }: { run: AutomationRun }) {
  if (!run.steps?.length) return null;
  return (
    <ol className="mx-4 mb-3 flex flex-col gap-0.5 border-l pl-4">
      {run.steps.map((s) => (
        <li key={s.id} className="relative py-1.5">
          <span
            className={cn(
              'absolute top-3 -left-[1.3rem] size-2 rounded-full ring-2 ring-background',
              STEP_DOT[s.status],
            )}
          />
          <div className="flex items-center gap-2 text-xs">
            <span className="rounded bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
              {s.id}
            </span>
            {s.verdict && (
              <span
                className={cn(
                  'rounded-full px-1.5 text-[10px] font-medium',
                  s.verdict === 'approve'
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : s.verdict === 'reject'
                      ? 'bg-destructive/10 text-destructive'
                      : 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
                )}
              >
                {s.verdict === 'approve'
                  ? 'approved'
                  : s.verdict === 'reject'
                    ? 'rejected'
                    : 'changes asked'}
              </span>
            )}
            {s.rounds > 0 && (
              <span className="text-[10px] text-muted-foreground">sent back {s.rounds}×</span>
            )}
            {s.link && (
              <Link
                to={s.link}
                className="ml-auto inline-flex items-center gap-0.5 font-medium text-foreground/80 hover:underline"
              >
                Open
                <ArrowUpRight className="size-3" aria-hidden />
              </Link>
            )}
          </div>
          {s.summary && (
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{s.summary}</p>
          )}
        </li>
      ))}
    </ol>
  );
}

const PAGE = 10;

/** Every run that is kept, newest first; the first page is there at once (D259). */
export function RunHistory({
  automationId,
  runs,
  focus,
}: {
  automationId: string;
  runs: AutomationRun[];
  focus?: string | null;
}) {
  const [open, setOpen] = useState<string | null>(focus ?? null);
  const [page, setPage] = useState(0);
  const loaded = useAutomationRuns(automationId, page, PAGE);
  // A run opened from the Inbox may be older than the newest ones.
  const first = loaded.data?.items ?? runs.slice(0, PAGE);
  const asked = page === 0 ? runs.find((r) => r.id === focus) : undefined;
  const shown = asked && !first.some((r) => r.id === asked.id) ? [asked, ...first] : first;
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col divide-y rounded-xl border">
        {shown.map((r) => {
          const flowRun = r.steps !== null;
          const link = flowRun ? null : runLink(r);
          const style = RUN_STYLE[r.status];
          const expanded = flowRun && (open === r.id || !!r.approval);
          const body = (
            <>
              {r.status === 'running' ? (
                <Loader2 className={cn('size-3.5 shrink-0 animate-spin', style.text)} aria-hidden />
              ) : (
                <span className={cn('size-2 shrink-0 rounded-full', style.dot)} />
              )}
              <span className={cn('w-16 shrink-0 text-xs font-medium', style.text)}>
                {r.approval ? 'Waiting' : style.label}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                {[r.event, r.note].filter(Boolean).join(' · ') ||
                  (r.status === 'running' ? 'In progress…' : '')}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {[
                  r.trigger === 'manual' ? 'Run now' : null,
                  r.endedAt && r.status !== 'skipped' ? took(r.startedAt, r.endedAt) : null,
                  r.costUsd
                    ? `$${r.costUsd < 0.01 ? r.costUsd.toFixed(3) : r.costUsd.toFixed(2)}`
                    : null,
                  timeAgo(r.startedAt),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {link && (
                <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-foreground/80">
                  Open
                  <ArrowUpRight className="size-3.5" aria-hidden />
                </span>
              )}
              {flowRun && (
                <ChevronDown
                  className={cn(
                    'size-4 shrink-0 text-muted-foreground transition-transform',
                    expanded && 'rotate-180',
                  )}
                  aria-hidden
                />
              )}
            </>
          );
          return (
            <li key={r.id}>
              {link ? (
                <Link
                  to={link}
                  className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/50"
                >
                  {body}
                </Link>
              ) : flowRun ? (
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen(open === r.id ? null : r.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-accent/50"
                >
                  {body}
                </button>
              ) : (
                <div className="flex items-center gap-3 px-4 py-2.5">{body}</div>
              )}
              {expanded && (
                <>
                  <Approval run={r} />
                  <Timeline run={r} />
                </>
              )}
            </li>
          );
        })}
      </ul>
      <Pager
        page={page}
        pageSize={PAGE}
        total={loaded.data?.total ?? runs.length}
        onPage={setPage}
        busy={loaded.isPlaceholderData}
      />
    </div>
  );
}
