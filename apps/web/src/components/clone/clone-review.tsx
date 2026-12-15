import { CheckCircle2, Ghost, Loader2, MessageCircleQuestion, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import type { CloneReview, Task } from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { useCloneReview, useMe, useReworkTask, useUseCloneAnswer } from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * Your clone's first look at a task (D185, D186): what it would do, or what it did, with a
 * result or with a question the agent asked you. Shown only to the person whose clone it is.
 */
export function CloneReviewCard({ task }: { task: Task }) {
  const me = useMe();
  const review = useCloneReview(task.id);
  const r = review.data;
  if (!r || r.userId !== me.data?.user.id || r.status === 'failed') return null;

  return (
    <div className="flex flex-col gap-2 rounded-xl border p-4">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Ghost className="h-4 w-4 text-ember" strokeWidth={1.75} />
        {r.kind === 'answer' ? 'Your clone on the agent’s question' : 'Your clone’s first look'}
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          attempt {r.attempt}
        </span>
      </div>
      {r.status === 'running' ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {r.kind === 'answer'
            ? 'Thinking how you would answer…'
            : 'Looking at it the way you would…'}
        </p>
      ) : r.kind === 'answer' ? (
        <Answer task={task} r={r} />
      ) : (
        <Verdict task={task} r={r} />
      )}
      {r.humanVerdict && (
        <p className="text-xs text-muted-foreground">
          {r.agreed ? 'You decided the same.' : 'You decided differently: it learns from that.'}
        </p>
      )}
    </div>
  );
}

function Answer({ task, r }: { task: Task; r: CloneReview }) {
  const use = useUseCloneAnswer();
  const open = !r.acted && !r.humanVerdict && r.status === 'done';
  return (
    <>
      <p className="text-sm text-muted-foreground">
        <MessageCircleQuestion className="mr-1 inline h-3.5 w-3.5" />
        {r.question}
      </p>
      <p className="text-sm font-medium">
        {r.acted ? 'Answered for you: ' : 'Would answer: '}
        <span className="text-foreground">{r.feedback}</span>
        {!r.acted && !r.confident && (
          <span className="ml-2 text-xs font-normal text-muted-foreground">(not sure)</span>
        )}
      </p>
      {r.reason && <p className="text-xs text-muted-foreground">{r.reason}</p>}
      {open && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={use.isPending}
          onClick={() =>
            use.mutate(task.id, {
              onSuccess: () => toast.success('Answered with your clone’s suggestion'),
              onError: (err) => toast.error(errorMessage(err)),
            })
          }
        >
          Use this answer
        </Button>
      )}
    </>
  );
}

function Verdict({ task, r }: { task: Task; r: CloneReview }) {
  const rework = useReworkTask();
  const waiting = task.status === 'review' && r.attempt === task.latestExecution?.attempt;
  return (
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
          ? r.verdict === 'accept'
            ? 'Accepted it for you (a small result)'
            : 'Sent it back to the agent'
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
    </>
  );
}
