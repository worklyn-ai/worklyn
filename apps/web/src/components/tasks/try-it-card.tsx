import { ExternalLink, GitPullRequest, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ExecutionEvent, Task } from '@worklyn/shared';
import { Link } from 'react-router';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { toastAccountError } from '@/lib/accounts';
import { agentFolder } from '@/lib/editor';
import { useMe, useProjects, useTaskPullRequest } from '@/lib/queries';
import { Command } from './command-block';
import { TryInMyFolder } from './try-in-my-folder';

/* ---------- Try a result before merging, or ship one task as a PR (D77) ---------- */

export { Command };

export function TryItCard({ task, events }: { task: Task; events: ExecutionEvent[] }) {
  const projects = useProjects();
  const openPr = useTaskPullRequest();
  const me = useMe().data;
  const e = task.latestExecution;
  // The agent's own folder only exists on the machine that ran it.
  const mine = Boolean(me && e?.workerOwnerId === me.user.id);
  const project = projects.data?.find((p) => p.id === task.projectId);
  if (task.kind !== 'work' || !e?.headSha) return null;
  if (!['review', 'accepted', 'merge_conflict', 'merged'].includes(task.status)) return null;
  // Nothing to try or ship (D160): a job that changed no files (it updated Jira, posted,
  // answered), or a proposed plan.
  if (e.planOnly || e.changes.length === 0) return null;

  // Tasks in a goal are tried together, from the goal (D85).
  if (task.goalId) {
    return (
      <SpotlightCard className="min-w-0 p-5">
        <h2 className="text-sm font-semibold">Try it</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          This task is part of a goal. Try the whole goal at once, with every merged task, and ship
          it as one pull request.
        </p>
        <Button variant="outline" asChild className="mt-3 w-full">
          <Link to={`/goals/${task.goalId}`}>Open the goal</Link>
        </Button>
      </SpotlightCard>
    );
  }
  const worked = agentFolder(events);
  const standalone = !task.goalId;
  const canPr = standalone && (task.status === 'review' || task.status === 'accepted');

  return (
    <SpotlightCard className="min-w-0 p-5">
      <h2 className="text-sm font-semibold">Try it</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        The result is on branch <span className="font-mono">{task.branch}</span>.{' '}
        {task.status === 'accepted'
          ? task.prUrl
            ? 'Its pull request is open: ask for changes there.'
            : 'Found a problem while trying it? Request changes sends it back to the agent, on the same branch.'
          : 'Run it like any branch before you accept it.'}
      </p>

      <div className="mt-4 flex flex-col gap-3">
        {project && (
          // Each person gets the branch in their own clone, by their own worker (D127).
          <TryInMyFolder
            kind="task"
            id={task.id}
            projectId={project.id}
            projectName={project.name}
            projectLocal={project.local}
            scripts={project.scripts}
            label="Put it in my folder"
          />
        )}
        {worked && mine && (
          <>
            <p className="text-xs text-muted-foreground">
              It ran on your machine ({e.workerName ?? 'your worker'}): the agent&apos;s own folder
              is ready to run too:
            </p>
            <Command text={`cd "${worked}"`} />
          </>
        )}

        {task.prUrl ? (
          <Button variant="outline" asChild>
            <a href={task.prUrl} target="_blank" rel="noreferrer">
              <ExternalLink className="h-3.5 w-3.5" />
              View pull request
            </a>
          </Button>
        ) : (
          canPr && (
            <Button
              disabled={openPr.isPending}
              onClick={() =>
                openPr.mutate(task.id, {
                  onSuccess: (t) => {
                    toast.success('Pull request opened', {
                      description: 'Opened as you, with your own git account.',
                    });
                    if (t.prUrl) window.open(t.prUrl, '_blank', 'noreferrer');
                  },
                  onError: toastAccountError,
                })
              }
            >
              {openPr.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitPullRequest className="h-3.5 w-3.5" />
              )}
              Open pull request
            </Button>
          )
        )}
        {!standalone && (
          <p className="text-xs text-muted-foreground">
            This task is part of a goal: accept it here, and the goal opens one pull request for
            everything.
          </p>
        )}
      </div>
    </SpotlightCard>
  );
}
