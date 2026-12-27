import { ProjectName } from '@/components/projects/project-mark';
import { Link } from 'react-router';
import type { AgentRole, Approval } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { WelcomeChecklist } from '@/components/welcome-checklist';
import { moodOf } from '@/lib/agent-mood';
import { useApprovals } from '@/lib/queries';
import { doingOf, useCrew } from './crew';

const WHY: Record<Approval['kind'], string> = {
  plan: 'Approve the plan',
  review: 'Review the result',
  conflict: 'Solve a conflict',
  ship: 'Ready to ship',
};

/** Under an empty chat: what waits for you and what runs, so the day can start from here. */
export function StartHere() {
  const waiting = useApprovals().data ?? [];
  const { busy } = useCrew();
  return (
    <div className="flex flex-col gap-3">
      {waiting.length > 0 && (
        <section className="rounded-xl border">
          <h2 className="flex items-center justify-between border-b px-3.5 py-2 text-xs font-medium text-muted-foreground">
            Waiting for you
            <Link to="/approvals" className="hover:text-foreground">
              All {waiting.length}
            </Link>
          </h2>
          {waiting.slice(0, 3).map((a) => (
            <Link
              key={`${a.kind}${a.id}`}
              to={a.taskId ? `/tasks/${a.taskId}` : `/goals/${a.goalId}`}
              className="flex items-center gap-3 border-b px-3.5 py-2.5 transition-colors last:border-0 hover:bg-foreground/4"
            >
              <AgentAvatar
                role={(a.role as AgentRole | null) ?? 'manager'}
                state="waiting_review"
                size={30}
              />
              <span className="min-w-0 flex-1 leading-snug">
                <span className="block truncate text-sm font-medium">{a.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  <ProjectName id={a.projectId} name={a.projectName} />
                </span>
              </span>
              <span className="shrink-0 text-xs text-warning">{WHY[a.kind]}</span>
            </Link>
          ))}
        </section>
      )}
      {busy.length > 0 && (
        <section aria-label="Working now" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {busy.slice(0, 4).map((t) => (
            <Link
              key={t.id}
              to={`/tasks/${t.id}`}
              className="flex items-center gap-3 rounded-xl border px-3.5 py-3 transition-colors hover:border-foreground/25"
            >
              <AgentAvatar role={t.role} agentId={t.agentId} state={moodOf(t)} size={36} />
              <span className="min-w-0 flex-1 leading-snug">
                <span className="block truncate text-sm font-medium">{t.title}</span>
                <span className="block truncate text-xs text-running">{doingOf(t)}</span>
              </span>
            </Link>
          ))}
        </section>
      )}
      <WelcomeChecklist />
    </div>
  );
}
