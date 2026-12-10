import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { validatePlan, type Plan } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { PlanWorkflow } from '@/components/goals/goal-workflow';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { useApprovePlan, useRegeneratePlan } from '@/lib/queries';

/**
 * The Manager's proposed plan (D102: as an editable workflow). Change it on the canvas, then
 * approve it, or ask the Manager for another.
 */
export function PlanEditor({
  goalId,
  plan: initial,
  version,
}: {
  goalId: string;
  plan: Plan;
  version: number;
}) {
  const [plan, setPlan] = useState<Plan>(() => structuredClone(initial));
  const [dirty, setDirty] = useState(false);
  const [feedback, setFeedback] = useState('');
  const approve = useApprovePlan();
  // Review the goal once instead of every task (D85).
  const [autoMerge, setAutoMerge] = useState(true);
  const regenerate = useRegeneratePlan();

  // Drop blank criteria lines before validating, exactly as they would be saved.
  const cleaned = useMemo(
    (): Plan => ({
      ...plan,
      tasks: plan.tasks.map((t) => ({
        ...t,
        acceptanceCriteria: t.acceptanceCriteria.filter((c) => c.trim()),
      })),
    }),
    [plan],
  );
  const validation = useMemo(() => validatePlan(cleaned), [cleaned]);
  // Point each problem at its card and say it plainly ("tasks.1.description: Required").
  const { issues, messages } = useMemo(() => {
    const issues = new Map<string, string>();
    const messages: string[] = [];
    if (validation.ok) return { issues, messages };
    for (const e of validation.errors) {
      const m = /^tasks\.(\d+)\.(\w+)/.exec(e);
      const task = m ? plan.tasks[Number(m[1])] : undefined;
      if (!m || !task) {
        messages.push(e.replace(/^[\w.]+: /, ''));
        continue;
      }
      const what =
        m[2] === 'description'
          ? 'Describe the work'
          : m[2] === 'title'
            ? 'Add a title'
            : `Check its ${m[2]}`;
      if (!issues.has(task.key)) issues.set(task.key, what);
      messages.push(`${task.title || task.key}: ${what.toLowerCase()}`);
    }
    return { issues, messages: [...new Set(messages)] };
  }, [validation, plan.tasks]);

  const update = (next: Plan) => {
    setPlan(next);
    setDirty(true);
  };

  const onApprove = () =>
    approve.mutate(
      { id: goalId, autoMerge, ...(dirty && { plan: cleaned }) },
      {
        onSuccess: () =>
          toast.success('Plan approved', {
            description: autoMerge
              ? 'Agents are starting. Finished tasks merge by themselves; you review the goal once.'
              : 'Agents are starting.',
          }),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  const onRegenerate = () =>
    regenerate.mutate(
      { id: goalId, feedback },
      {
        onSuccess: () => toast.success('Asking the Manager for a new plan'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  return (
    <div className="flex flex-col gap-6">
      <SpotlightCard className="p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <AgentAvatar role="manager" size={52} state="waiting_review" />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-muted-foreground">Proposed plan · version {version}</div>
            <h2 className="mt-1 text-lg font-semibold">
              The Manager proposes {plan.tasks.length} tasks
            </h2>
            {plan.summary && (
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{plan.summary}</p>
            )}
          </div>
        </div>
      </SpotlightCard>

      <PlanWorkflow goalId={goalId} plan={plan} onChange={update} issues={issues} />

      {!validation.ok && (
        <div className="flex gap-3 rounded-xl border border-destructive/40 p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <ul className="space-y-1 text-destructive">
            {messages.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      <label className="flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm transition-colors hover:bg-accent/30">
        <span className="min-w-0 flex-1">
          <span className="font-medium">Merge finished tasks automatically</span>
          <span className="mt-0.5 block text-muted-foreground">
            Each task merges into the goal branch as soon as its agent finishes, and the next tasks
            start. You try and review the whole goal once at the end, then ship it as one pull
            request. Off: you accept every task yourself.
          </span>
        </span>
        <Switch className="mt-0.5" checked={autoMerge} onCheckedChange={setAutoMerge} />
      </label>

      <SpotlightCard className="flex flex-col gap-4 p-5 lg:flex-row lg:items-end">
        <div className="flex-1">
          <label htmlFor="feedback" className="text-sm font-medium">
            Not right? Tell the Manager what to change
          </label>
          <Textarea
            id="feedback"
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            rows={2}
            placeholder="e.g. Skip the architect step and add a QA task at the end"
            className="mt-2"
          />
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={onRegenerate}
            disabled={regenerate.isPending || approve.isPending}
          >
            {regenerate.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Regenerate
          </Button>
          <Button
            onClick={onApprove}
            disabled={!validation.ok || approve.isPending || regenerate.isPending}
          >
            {approve.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Check className="h-4 w-4" />
            )}
            {dirty ? 'Approve edited plan' : 'Approve plan'}
          </Button>
        </div>
      </SpotlightCard>
    </div>
  );
}
