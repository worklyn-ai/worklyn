import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Loader2, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import type { Attempt, Task } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';

/** Checkpoints (D156): every attempt, and going back to an earlier one's result. */
export function AttemptsCard({ task }: { task: Task }) {
  const qc = useQueryClient();
  const key = ['tasks', task.id, 'attempts'];
  const attempts = useQuery({
    queryKey: key,
    queryFn: () => api<Attempt[]>('GET', `/api/tasks/${task.id}/attempts`),
    enabled: task.kind === 'work' && (task.latestExecution?.attempt ?? 1) > 1,
  });
  const restore = useMutation({
    mutationFn: (attempt: number) =>
      api<null>('POST', `/api/tasks/${task.id}/restore`, { attempt }),
    onSuccess: (_d, attempt) => {
      toast.success(`Back to attempt ${attempt}'s result`, {
        description: 'Later attempts are kept: you can go back to them too.',
      });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const list = attempts.data ?? [];
  if (list.length < 2) return null;
  const canRestore = ['review', 'failed'].includes(task.status);

  return (
    <SpotlightCard className="min-w-0 p-5">
      <div className="flex items-center gap-2">
        <History className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold">Attempts</h2>
      </div>
      <ol className="mt-3 flex flex-col gap-2">
        {list.map((a) => (
          <li key={a.attempt} className="flex items-start gap-2 text-xs">
            <span className="mt-0.5 w-6 shrink-0 font-mono text-muted-foreground">
              #{a.attempt}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2">
                <span>{a.planOnly ? 'Plan' : a.status}</span>
                {a.files > 0 && (
                  <span className="text-muted-foreground">
                    {a.files} file{a.files === 1 ? '' : 's'}
                  </span>
                )}
                {a.current && <span className="text-primary">now</span>}
              </div>
              {a.summary && (
                <p className="line-clamp-2 text-muted-foreground" title={a.summary}>
                  {a.summary}
                </p>
              )}
            </div>
            {canRestore && a.restorable && !a.current && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 shrink-0 px-2"
                title="Make this attempt's result the task's result again"
                disabled={restore.isPending}
                onClick={() => restore.mutate(a.attempt)}
              >
                {restore.isPending && restore.variables === a.attempt ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                Go back
              </Button>
            )}
          </li>
        ))}
      </ol>
    </SpotlightCard>
  );
}
