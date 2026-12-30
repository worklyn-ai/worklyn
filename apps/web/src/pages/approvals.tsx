import { ProjectName } from '@/components/projects/project-mark';
import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  ClipboardCheck,
  GitMerge,
  GitPullRequestArrow,
  Inbox,
  Loader2,
  MessageSquareReply,
  Rocket,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { agentRoleSchema, type AgentRole, type Approval } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { PersonAvatar, usePeople } from '@/components/people/people';
import { EmptyMark } from '@/components/effects/empty-mark';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { ReworkDialog } from '@/components/tasks/rework-dialog';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { useAcceptTask, useApprovals } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { ListLoading } from '@/components/ui/loading';
import { Pager, usePages } from '@/components/ui/pager';

const KIND: Record<Approval['kind'], { label: string; icon: LucideIcon; className: string }> = {
  plan: {
    label: 'Plan to approve',
    icon: ClipboardCheck,
    className: 'text-primary border-primary/30',
  },
  review: {
    label: 'Result to review',
    icon: GitPullRequestArrow,
    className: 'text-warning border-warning/40',
  },
  conflict: {
    label: 'Merge conflict',
    icon: TriangleAlert,
    className: 'text-destructive border-destructive/40',
  },
  ship: { label: 'Ready to ship', icon: Rocket, className: 'text-success border-success/40' },
};

/** Items older than a day are flagged so nothing waits silently. */
const isOverdue = (since: string) => Date.now() - new Date(since).getTime() > 24 * 60 * 60 * 1000;

function roleOf(a: Approval): AgentRole {
  const parsed = agentRoleSchema.safeParse(a.role);
  return parsed.success ? parsed.data : 'manager';
}

export function ApprovalsPage() {
  const approvals = useApprovals();
  const accept = useAcceptTask();
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [rework, setRework] = useState<{ id: string; title: string; role: AgentRole } | null>(null);
  const people = usePeople();
  const team = people.members.length > 1;
  // Mine or everyone's (D135): whose work each item is, so nobody approves a teammate's by mistake.
  const [whose, setWhose] = useState<'mine' | 'all'>('all');
  const all = approvals.data ?? [];
  const mineCount = all.filter((a) => a.askedBy && a.askedBy === people.me).length;
  const shown = whose === 'mine' ? all.filter((a) => a.askedBy === people.me) : all;

  const onAccept = (a: Approval) => {
    if (!a.taskId) return;
    setAcceptingId(a.taskId);
    accept.mutate(a.taskId, {
      onSuccess: (t) =>
        t.status === 'merged'
          ? toast.success(`Merged "${t.title}"`)
          : t.status === 'ready'
            ? toast.message('Conflict found', { description: 'The agent is resolving it now.' })
            : t.status === 'accepted'
              ? toast.success('Accepted')
              : toast.error('Merge conflict needs you'),
      onError: (err) => toast.error(errorMessage(err)),
      onSettled: () => setAcceptingId(null),
    });
  };

  const paged = usePages(shown, 15, whose);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Approvals</h1>
          <p className="mt-1 text-muted-foreground">Nothing merges or ships without you.</p>
        </div>
        {team && all.length > 0 && (
          <div
            role="tablist"
            aria-label="Whose work"
            className="flex h-9 items-center gap-0.5 rounded-md border p-0.5"
          >
            {(
              [
                ['all', `Everyone (${all.length})`],
                ['mine', `Mine (${mineCount})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={whose === id}
                onClick={() => setWhose(id)}
                className={cn(
                  'h-full rounded px-2.5 text-xs font-medium transition-colors',
                  whose === id
                    ? 'bg-accent text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </header>

      {approvals.isPending ? (
        <ListLoading rows={3} />
      ) : approvals.isError ? (
        <p className="text-sm text-destructive">{errorMessage(approvals.error)}</p>
      ) : shown.length === 0 && all.length > 0 ? (
        <SpotlightCard className="flex flex-col items-center gap-3 px-6 py-14 text-center text-sm text-muted-foreground">
          Nothing of yours is waiting.
          <Button variant="outline" size="sm" onClick={() => setWhose('all')}>
            Show everyone's
          </Button>
        </SpotlightCard>
      ) : approvals.data.length === 0 ? (
        <SpotlightCard className="flex flex-col items-center gap-4 px-6 py-20 text-center">
          <EmptyMark icon={Inbox} />
          <div>
            <div className="text-lg font-semibold">All caught up</div>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              Plans, results and merges that need you will appear here.
            </p>
          </div>
        </SpotlightCard>
      ) : (
        <>
          <SpotlightCard className="divide-y overflow-clip p-0">
            <AnimatePresence initial={false}>
              {paged.shown.map((a) => {
                const yours = !!a.askedBy && a.askedBy === people.me;
                const kind = KIND[a.kind];
                const overdue = isOverdue(a.since);
                const href = a.taskId ? `/tasks/${a.taskId}` : `/goals/${a.goalId}`;
                return (
                  <motion.div
                    key={a.id}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, height: 0 }}
                    className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center"
                  >
                    <AgentAvatar
                      role={roleOf(a)}
                      size={38}
                      state={a.kind === 'conflict' ? 'failed' : 'waiting_review'}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                            kind.className,
                          )}
                        >
                          <kind.icon className="h-3 w-3" />
                          {kind.label}
                        </span>
                        {a.problem && (
                          <span className="rounded-full border border-destructive/40 px-2 py-0.5 text-[11px] font-medium text-destructive">
                            {a.problem === 'tests' ? 'Tests fail' : 'QA found problems'}
                          </span>
                        )}
                        {team && yours && (
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                            Yours
                          </span>
                        )}
                        {overdue && (
                          <span className="rounded-full border border-destructive/40 px-2 py-0.5 text-[11px] font-medium text-destructive">
                            Overdue
                          </span>
                        )}
                      </div>
                      <Link to={href} className="mt-1 block truncate font-medium hover:underline">
                        {a.title}
                      </Link>
                      <div className="truncate text-xs text-muted-foreground">
                        <ProjectName id={a.projectId} name={a.projectName} />
                        {a.goalTitle && a.taskId && ` · ${a.goalTitle}`} · waiting{' '}
                        {timeAgo(a.since).replace(' ago', '')}
                      </div>
                    </div>
                    {/* Whose work it is (D135). */}
                    {team && a.askedBy && (
                      <div className="hidden shrink-0 items-center gap-2 text-xs text-muted-foreground sm:flex">
                        <PersonAvatar
                          userId={a.askedBy}
                          label={a.kind === 'plan' || a.kind === 'ship' ? 'Goal by' : 'Asked by'}
                        />
                        <span className="max-w-28 truncate">
                          {yours ? 'You' : people.lookup(a.askedBy).name}
                        </span>
                      </div>
                    )}
                    <div className="flex shrink-0 gap-2">
                      {(a.kind === 'review' || a.kind === 'conflict') && a.taskId && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setRework({ id: a.taskId!, title: a.title, role: roleOf(a) })
                          }
                        >
                          <MessageSquareReply className="h-3.5 w-3.5" />
                          Request changes
                        </Button>
                      )}
                      {a.kind === 'review' && (
                        <Button
                          size="sm"
                          disabled={acceptingId === a.taskId}
                          onClick={() => onAccept(a)}
                        >
                          {acceptingId === a.taskId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <GitMerge className="h-3.5 w-3.5" />
                          )}
                          {a.goalId ? 'Accept & merge' : 'Accept'}
                        </Button>
                      )}
                      {(a.kind === 'plan' || a.kind === 'ship') && (
                        <Button size="sm" asChild>
                          <Link to={href}>
                            {a.kind === 'plan' ? 'Review plan' : 'Ship goal'}
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      )}
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </SpotlightCard>
          <Pager {...paged.pager} />
        </>
      )}

      <ReworkDialog task={rework} onClose={() => setRework(null)} />
    </div>
  );
}
