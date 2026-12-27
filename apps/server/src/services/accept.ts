import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { Task } from '@worklyn/shared';
import { HttpError } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import { audit, nowIso, type Scope } from './context.js';
import { advanceGoal, getGoal, type GoalEffects } from './goals.js';
import { harvestMemories } from './memory.js';
import { conflictAttempts, getTask, queueAttempt } from './tasks.js';

/** How often an agent may resolve a merge conflict itself before a person steps in (D26). */
const MAX_AUTO_CONFLICT_FIXES = 1;

export interface AcceptDeps {
  db: Kysely<Database>;
  bus: LiveBus;
  fx: GoalEffects;
  repos: ServerRepos;
}

/**
 * Accept a task's result (D17). Goal tasks are merged into the goal branch (never the default
 * branch), which unlocks their dependents; a conflict goes back to the agent once (D26).
 * Used by people and by auto-merge goals (D85).
 */
export async function acceptTask(
  { db, bus, fx, repos }: AcceptDeps,
  scope: Scope,
  taskId: string,
): Promise<Task> {
  const task = await getTask(scope, taskId);
  if (task.kind !== 'work' || (task.status !== 'review' && task.status !== 'merge_conflict')) {
    throw new HttpError(409, 'invalid_state', 'Only a task waiting for review can be accepted');
  }
  const execution = task.latestExecution;
  const setStatus = (status: string) =>
    db
      .updateTable('tasks')
      .set({ status, updated_at: nowIso() })
      .where('id', '=', task.id)
      .where('organization_id', '=', scope.orgId)
      .execute();

  if (!task.goalId) {
    await setStatus('accepted');
    // Accepted work may suggest one memory note (D165).
    await harvestMemories(db, task.id).catch(() => 0);
    await audit(scope, 'task.accepted', { type: 'task', id: task.id });
    bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });
    return getTask(scope, task.id);
  }

  const goal = await getGoal(scope, task.goalId);
  const project = await db
    .selectFrom('projects')
    .select(['id', 'repo_url'])
    .where('id', '=', task.projectId)
    .executeTakeFirstOrThrow();

  // Merges happen on the server mirror, where every worker pushed its branch (D47).
  const result = await repos.mergeTask(
    { id: project.id, repoUrl: project.repo_url, defaultBranch: goal.defaultBranch },
    goal.branch,
    task.branch,
    `Merge "${task.title}" (${task.key ?? task.id})`,
  );

  if (result.ok) {
    await setStatus('merged');
    await harvestMemories(db, task.id).catch(() => 0);
    await audit(
      scope,
      'task.merged',
      { type: 'task', id: task.id },
      {
        goalBranch: goal.branch,
        headSha: result.headSha,
      },
    );
    bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });
    await advanceGoal(scope, fx, goal.id);
  } else if (
    result.conflicts.length &&
    // Once by itself; after that each time a person asks for it (D249).
    (task.status === 'merge_conflict' ||
      (await conflictAttempts(scope, task.id)) < MAX_AUTO_CONFLICT_FIXES)
  ) {
    // D26: hand the conflict back to the same agent once, with the goal branch merged in.
    await queueAttempt(scope, task.id, { syncBranch: goal.branch });
    await audit(
      scope,
      'task.conflict_auto_resolve',
      { type: 'task', id: task.id },
      {
        conflicts: result.conflicts,
      },
    );
    bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });
    fx.publish(scope.orgId, goal.id);
    fx.dispatch();
  } else if (result.conflicts.length) {
    await setStatus('merge_conflict');
    if (execution) {
      await db
        .updateTable('executions')
        .set({ exit_reason: `Merge conflict in: ${result.conflicts.join(', ')}` })
        .where('id', '=', execution.id)
        .execute();
    }
    await audit(
      scope,
      'task.merge_conflict',
      { type: 'task', id: task.id },
      {
        conflicts: result.conflicts,
      },
    );
    bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });
    fx.publish(scope.orgId, goal.id);
  } else {
    throw new HttpError(502, 'merge_failed', result.error ?? 'The merge failed');
  }
  return getTask(scope, task.id);
}
