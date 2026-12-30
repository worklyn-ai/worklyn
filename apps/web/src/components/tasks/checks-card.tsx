import { useState } from 'react';
import { CircleCheck, FlaskConical, Loader2, SearchCheck, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { withoutVerdict, type Task } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { useRepairFindings } from '@/lib/queries';

/** A check of the goal's work that ended with problems, and waits (D261). */
export const hasFindings = (t: Task) =>
  t.role === 'qa' &&
  !!t.goalId &&
  t.status === 'review' &&
  (t.latestExecution?.verdict === 'changes' || t.latestExecution?.verdict === 'reject');

/** The agent's report without the line that is only for Worklyn. */
export const reportOf = (t: Task) =>
  t.role === 'qa' && t.goalId
    ? withoutVerdict(t.latestExecution?.summary ?? '')
    : (t.latestExecution?.summary ?? '');

/** Hands QA's findings to a developer; QA looks again afterwards. */
export function RepairButton({ task, className }: { task: Task; className?: string }) {
  const repair = useRepairFindings();
  return (
    <Button
      size="sm"
      {...(className && { className })}
      disabled={repair.isPending}
      onClick={() =>
        repair.mutate(task.id, {
          onSuccess: () =>
            toast.success('A developer repairs it', { description: 'Then QA checks again.' }),
          onError: (err) => toast.error(errorMessage(err)),
        })
      }
    >
      {repair.isPending ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : (
        <Wrench className="size-3.5" />
      )}
      Have it repaired
    </Button>
  );
}

/** What the project's tests said (D262), and what QA found (D261). */
export function ChecksCard({ task }: { task: Task }) {
  const [open, setOpen] = useState(false);
  const tests = task.latestExecution?.tests;
  const findings = hasFindings(task);
  if (!tests && !findings) return null;
  return (
    <>
      {findings && (
        <SpotlightCard className="min-w-0 border-warning/40 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <SearchCheck className="size-4 text-warning" />
                QA found problems
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                The list is in its report. Accept anyway, or have it repaired and checked again.
              </p>
            </div>
            <RepairButton task={task} />
          </div>
        </SpotlightCard>
      )}
      {tests?.ok && (
        <p className="flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
          <CircleCheck className="size-3.5 shrink-0 text-success" />
          <span className="shrink-0">
            The project's tests pass
            {tests.fixes > 0 &&
              `, after ${tests.fixes === 1 ? 'a repair' : `${tests.fixes} repairs`}`}
          </span>
          <span className="truncate font-mono" title={tests.command}>
            {tests.command}
          </span>
        </p>
      )}
      {tests && !tests.ok && (
        <SpotlightCard className="min-w-0 border-destructive/40 p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <FlaskConical className="size-4 text-destructive" />
              The project's tests fail
            </h2>
            {tests.output && (
              <button
                type="button"
                onClick={() => setOpen(!open)}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                {open ? 'Hide output' : 'Show output'}
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {tests.reason}
            {tests.fixes > 0 &&
              `. The agent tried to repair it ${tests.fixes === 1 ? 'once' : `${tests.fixes} times`}`}
            .
          </p>
          {open && (
            <pre className="mt-3 max-h-80 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
              {tests.output}
            </pre>
          )}
        </SpotlightCard>
      )}
    </>
  );
}
