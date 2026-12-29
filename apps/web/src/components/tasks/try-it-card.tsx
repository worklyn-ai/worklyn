import { ExternalLink, GitMerge, GitPullRequest, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ExecutionEvent, Task } from '@worklyn/shared';
import { Link } from 'react-router';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { toastAccountError } from '@/lib/accounts';
import { errorMessage } from '@/lib/api';
import { agentFolder } from '@/lib/editor';
import { useMe, useMergeTask, useProjects, useTaskPullRequest } from '@/lib/queries';
import { Command } from './command-block';
import { TryInMyFolder } from './try-in-my-folder';

/* ---------- Try a result before merging, or ship one task as a PR (D77) ---------- */

export { Command };

export function TryItCard({ task, events }: { task: Task; events: ExecutionEvent[] }) {
  const projects = useProjects();
  const openPr = useTaskPullRequest();
  const merge = useMergeTask();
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
          It is part of a goal: try the whole goal at once.
        </p>
        <Button variant="outline" asChild className="mt-3 w-full">
          <Link to={`/goals/${task.goalId}`}>Open the goal</Link>
        </Button>
      </SpotlightCard>
    );
  }
  const worked = agentFolder(events);
  const standalone = !task.goalId;
  const main = task.baseBranch ?? project?.defaultBranch ?? 'main';
  // A project that never pushes has no pull requests: its work goes into main here (D257).
  const pushes = project?.pushPolicy !== 'never';
  const canPr = pushes && standalone && (task.status === 'review' || task.status === 'accepted');
  const mergeHere = standalone && !task.prUrl && !!project && (project.local || !pushes);
  const canMerge = mergeHere && task.status === 'accepted';

  return (
    <SpotlightCard className="min-w-0 p-5">
      <h2 className="text-sm font-semibold">Try it</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        The result is on branch <span className="font-mono">{task.branch}</span>.{' '}
        {task.status === 'accepted'
          ? task.prUrl
            ? 'Its pull request is open: ask for changes there.'
            : 'Found a problem? Request changes sends it back to the agent.'
          : task.status === 'merged'
            ? `It is in ${main} now.`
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
              variant={canMerge ? 'outline' : 'default'}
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
        {canMerge &&
          (me?.user.role === 'owner' ? (
            <Button
              className="-order-1"
              disabled={merge.isPending}
              onClick={() =>
                merge.mutate(task.id, {
                  onSuccess: (t) =>
                    t.status === 'merged'
                      ? toast.success(`It is in ${main} now`)
                      : toast.message(`${main} changed in the same places`, {
                          description:
                            'The agent brings both together. Then you review it once more.',
                        }),
                  onError: (err) => toast.error(errorMessage(err)),
                })
              }
            >
              {merge.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitMerge className="h-3.5 w-3.5" />
              )}
              Put it into {main}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">
              A workspace owner puts it into <span className="font-mono">{main}</span>. Until then
              new tasks start without it.
            </p>
          ))}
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
