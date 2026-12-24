import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Loader2, MessageSquareReply } from 'lucide-react';
import { toast } from 'sonner';
import { AGENT_ROLE_LABELS, type AgentRole, type Goal } from '@worklyn/shared';
import { useComposerFiles } from '@/components/chat/attachments';
import { FileTextarea } from '@/components/chat/file-textarea';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { useAddGoalTask } from '@/lib/queries';

type WorkRole = Exclude<AgentRole, 'manager'>;
const ROLES: WorkRole[] = ['backend', 'frontend', 'architect', 'qa'];

/** The role most of the goal's tasks had: the likeliest one to fix what it built. */
function usualRole(goal: Goal): WorkRole {
  const counts = new Map<WorkRole, number>();
  for (const t of goal.tasks) {
    const r = t.role as WorkRole;
    if (ROLES.includes(r)) counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'backend';
}

/** A key no task of the goal has yet: fix-1, fix-2, … */
function nextFixKey(goal: Goal): string {
  const taken = new Set(goal.tasks.map((t) => t.key));
  let n = 1;
  while (taken.has(`fix-${n}`)) n += 1;
  return `fix-${n}`;
}

/**
 * Found a problem while trying a finished goal (D161): say what's wrong in a sentence, and a
 * fix task starts from the goal branch, with everything merged so far. It merges back like the
 * others, then the goal is ready to ship again.
 */
export function FixGoalCard({ goal }: { goal: Goal }) {
  const add = useAddGoalTask();
  const attach = useComposerFiles();
  const [text, setText] = useState('');
  const [role, setRole] = useState<WorkRole>(() => usualRole(goal));
  const box = useRef<HTMLTextAreaElement>(null);

  // Arriving from a task's "Found a problem?" link: bring the box into view, ready to type.
  useEffect(() => {
    if (window.location.hash !== '#fix') return;
    const el = box.current;
    el?.closest('section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el?.focus({ preventScroll: true });
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = text.trim();
    if (!problem || attach.uploading) return;
    const first = problem.split('\n')[0]!.trim();
    add.mutate(
      {
        id: goal.id,
        task: {
          key: nextFixKey(goal),
          title: `Fix: ${first.length > 110 ? `${first.slice(0, 109)}…` : first}`,
          role,
          description: [
            problem,
            `Found while testing the goal "${goal.title}" with all its tasks merged. Fix it on top of the goal branch, and keep the rest of the goal's work as it is.`,
          ].join('\n\n'),
          acceptanceCriteria: [],
          dependsOn: [],
          attachmentIds: attach.ready,
        },
      },
      {
        onSuccess: () => {
          setText('');
          attach.clear();
          toast.success('Fix sent', {
            description: 'It starts from the goal branch and merges back when you accept it.',
          });
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <SpotlightCard className="p-6">
      <section id="fix" className="scroll-mt-24">
        <h2 className="flex items-center gap-2 font-semibold">
          <MessageSquareReply className="h-4 w-4 text-primary" />
          Found a problem?
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Say what&apos;s wrong. An agent fixes it on the goal branch before you ship.
        </p>
        <form onSubmit={submit} className="mt-4 flex flex-col gap-3">
          <FileTextarea
            attach={attach}
            ref={box}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e);
            }}
            rows={3}
            maxLength={6000}
            placeholder="e.g. The Save button does nothing on the profile page when the name is empty"
            aria-label="What's wrong"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Pick
              size="sm"
              value={role}
              onChange={(v) => setRole(v as WorkRole)}
              options={ROLES.map((r) => ({ value: r, label: AGENT_ROLE_LABELS[r] }))}
              aria-label="Who fixes it"
              className="w-40"
            />
            <Button type="submit" disabled={!text.trim() || attach.uploading || add.isPending}>
              {add.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Send a fix
            </Button>
          </div>
        </form>
      </section>
    </SpotlightCard>
  );
}
