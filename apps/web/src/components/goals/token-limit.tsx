import { Coins } from 'lucide-react';
import { toast } from 'sonner';
import type { Goal } from '@worklyn/shared';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { useSetGoalTokenLimit } from '@/lib/queries';
import { cn } from '@/lib/utils';

const STEPS = [5, 10, 25, 50, 100, 250, 500].map((m) => m * 1_000_000);

/** "850k", "1.2M", "48M". */
export function tokens(n: number): string {
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`;
}

/** What a goal used, and where it stops and asks (D263). */
export function TokenLimit({ goal }: { goal: Goal }) {
  const set = useSetGoalTokenLimit();
  const used = goal.tokensUsed ?? 0;
  const limit = goal.tokenLimit;
  const paused = limit !== null && used >= limit;
  // At the limit only more makes sense; one set elsewhere stays in the list.
  const steps = [...new Set([...STEPS, ...(limit === null ? [] : [limit])])]
    .filter((s) => s > used || s === limit)
    .sort((a, b) => a - b);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Coins className={cn('h-3.5 w-3.5 text-muted-foreground', paused && 'text-warning')} />
      <span className="text-muted-foreground">
        {used > 0 ? `${tokens(used)} tokens used, limit` : 'Token limit'}
      </span>
      <Pick
        size="sm"
        aria-label="Token limit"
        className="h-8 w-auto min-w-28"
        disabled={set.isPending}
        value={limit === null ? '' : String(limit)}
        onChange={(v) =>
          set.mutate(
            { id: goal.id, tokenLimit: v ? Number(v) : null },
            {
              onSuccess: () => toast.success(v ? 'Limit saved' : 'No limit'),
              onError: (err) => toast.error(errorMessage(err)),
            },
          )
        }
        options={[
          { value: '', label: 'No limit' },
          ...steps.map((s) => ({ value: String(s), label: `${tokens(s)} tokens` })),
        ]}
      />
      {paused && goal.status === 'running' && (
        <span className="text-xs text-warning">Paused. Give it more to go on.</span>
      )}
    </div>
  );
}
