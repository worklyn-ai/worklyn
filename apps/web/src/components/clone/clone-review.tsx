import { CheckCircle2, Ghost, Loader2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Task } from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { useCloneReview, useMe, useReworkTask } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * Your clone's first look at a result (D185): what it would do, or what it did. Shown only to
 * the person whose clone it is.
 */
export function CloneReviewCard({ task }: { task: Task }) {
  const me = useMe();
  const review = useCloneReview(task.id);
  const rework = useReworkTask();
  const r = review.data;
  if (!r || r.userId !== me.data?.user.id || r.status === 'failed') return null;
  const current = r.attempt === task.latestExecution?.attempt;
  const waiting = task.status === 'review' && current;

  return (
    <div className="flex flex-col gap-2 rounded-xl border p-4">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Ghost className="h-4 w-4 text-ember" strokeWidth={1.75} />
        Your clone’s first look
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          attempt {r.attempt}
        </span>
      </div>
      {r.status === 'running' ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Looking at it the way you would…
        </p>
      ) : (
        <>
          <p
            className={cn(
              'flex items-center gap-1.5 text-sm font-medium',
              r.verdict === 'accept' ? 'text-success' : 'text-warning',
            )}
          >
            {r.verdict === 'accept' ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <Undo2 className="h-4 w-4" />
            )}
            {r.acted
              ? 'Sent it back to the agent'
              : r.verdict === 'accept'
                ? 'Would accept'
                : 'Would ask for changes'}
          </p>
          <p className="text-sm text-muted-foreground">{r.reason}</p>
          {r.feedback && (
            <blockquote className="border-l-2 pl-3 text-sm whitespace-pre-wrap">
              {r.feedback}
            </blockquote>
          )}
          {waiting && r.verdict === 'changes' && !r.acted && r.feedback && (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              disabled={rework.isPending}
              onClick={() =>
                rework.mutate(
                  { id: task.id, comment: r.feedback },
                  {
                    onSuccess: () => toast.success('Sent back with your clone’s note'),
                    onError: (err) => toast.error(errorMessage(err)),
                  },
                )
              }
            >
              Send back with this
            </Button>
          )}
          {r.humanVerdict && (
            <p className="text-xs text-muted-foreground">
              {r.agreed ? 'You decided the same.' : 'You decided differently: it learns from that.'}
            </p>
          )}
        </>
      )}
    </div>
  );
}
