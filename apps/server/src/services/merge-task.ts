import type { Task } from '@worklyn/shared';
import { HttpError } from '../http/errors.js';
import type { ProjectRef } from '../live/server-repos.js';
import type { AcceptDeps } from './accept.js';
import { audit, nowIso, type Scope } from './context.js';
import { getTask, queueAttempt } from './tasks.js';

/**
 * An accepted task outside a goal goes into the branch it started from (D257). Before, its work
 * stayed on its own branch: a project that never pushes had no way on, and the next task began
 * without it. Changes in the same places go back to the agent, and wait for a review again.
 */
export async function mergeTaskIntoMain(
  { db, bus, fx, repos }: AcceptDeps,
  scope: Scope,
  project: ProjectRef,
  taskId: string,
  push: boolean,
): Promise<Task> {
  const task = await getTask(scope, taskId);
  const e = task.latestExecution;
  if (task.goalId) {
    throw new HttpError(409, 'invalid_state', 'It is part of a goal: the goal goes in as a whole');
  }
  if (task.status === 'merged') {
    throw new HttpError(409, 'invalid_state', `It is in ${project.defaultBranch} already`);
  }
  if (task.kind !== 'work' || task.status !== 'accepted') {
    throw new HttpError(409, 'invalid_state', 'Accept its result first');
  }
  if (task.prUrl) {
    throw new HttpError(409, 'invalid_state', 'Its pull request is open: merge it there');
  }
  if (!e?.headSha || e.planOnly || e.changes.length === 0) {
    throw new HttpError(409, 'invalid_state', 'It changed no files, so there is nothing to merge');
  }

  const into = project.defaultBranch;
  const result = await repos.ship(project, task.branch, `Merge "${task.title}"`, push);
  const seen = () => bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });

  if (!result.ok && !result.headSha) {
    if (!result.conflicts.length) {
      throw new HttpError(502, 'merge_failed', result.error ?? 'The merge failed');
    }
    await queueAttempt(scope, task.id, { syncBranch: into });
    await audit(
      scope,
      'task.conflict_auto_resolve',
      { type: 'task', id: task.id },
      { conflicts: result.conflicts },
    );
    seen();
    fx.dispatch();
    return getTask(scope, task.id);
  }

  // It is merged; that stays true when the folder or the push after it had a problem.
  await db
    .updateTable('tasks')
    .set({ status: 'merged', updated_at: nowIso() })
    .where('id', '=', task.id)
    .where('organization_id', '=', scope.orgId)
    .execute();
  await audit(
    scope,
    'task.shipped',
    { type: 'task', id: task.id },
    { sha: result.headSha, into, pushed: push && result.ok },
  );
  seen();
  if (!result.ok) {
    // A local folder that couldn't take the result says so itself (D182).
    const folder = result.error?.startsWith('Merged in Worklyn') ?? false;
    throw new HttpError(
      502,
      folder ? 'folder_not_updated' : 'push_failed',
      folder
        ? result.error!
        : `Merged locally, but the push failed: ${result.error ?? 'unknown error'}`,
    );
  }
  return getTask(scope, task.id);
}
