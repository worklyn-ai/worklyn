import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { HttpError, notFound } from '../http/errors.js';
import { audit, type Scope } from './context.js';
import { ACTIVE_EXECUTION } from './tasks.js';

/* ---------- Deleting goals and tasks (D74) ---------- */

/** Stops a running agent; the worker's late reports for deleted work are ignored. */
export type CancelExecution = (executionId: string) => Promise<void>;

/**
 * Removes tasks and what hangs off them: their runs and logs (cascade), their task chats.
 * Chat messages and memories that point at them keep their text and lose the link.
 * Git branches the agents pushed stay in the repository.
 */
export async function removeTasks(db: Kysely<Database>, cancel: CancelExecution, ids: string[]) {
  if (ids.length === 0) return;
  const active = await db
    .selectFrom('executions')
    .select('id')
    .where('task_id', 'in', ids)
    .where('status', 'in', [...ACTIVE_EXECUTION])
    .execute();
  for (const e of active) await cancel(e.id);

  await db.transaction().execute(async (trx) => {
    const chats = await trx
      .selectFrom('conversations')
      .select('id')
      .where('task_id', 'in', ids)
      .execute();
    if (chats.length) {
      const chatIds = chats.map((c) => c.id);
      await trx.deleteFrom('messages').where('conversation_id', 'in', chatIds).execute();
      await trx.deleteFrom('conversations').where('id', 'in', chatIds).execute();
    }
    await trx.updateTable('messages').set({ task_id: null }).where('task_id', 'in', ids).execute();
    await trx
      .updateTable('memories')
      .set({ source_task_id: null })
      .where('source_task_id', 'in', ids)
      .execute();
    const runs = await trx
      .selectFrom('executions')
      .select('id')
      .where('task_id', 'in', ids)
      .execute();
    if (runs.length) {
      await trx
        .deleteFrom('execution_events')
        .where(
          'execution_id',
          'in',
          runs.map((r) => r.id),
        )
        .execute();
      await trx.deleteFrom('executions').where('task_id', 'in', ids).execute();
    }
    await trx.deleteFrom('tasks').where('id', 'in', ids).execute();
  });
}

/** Deletes a task that is not part of a goal (goal tasks go with their goal). */
export async function deleteTask(scope: Scope, cancel: CancelExecution, id: string) {
  const task = await scope.db
    .selectFrom('tasks')
    .select(['id', 'title', 'goal_id', 'kind'])
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', id)
    .executeTakeFirst();
  if (!task || task.kind !== 'work') throw notFound('Task');
  if (task.goal_id) {
    throw new HttpError(
      409,
      'invalid_state',
      'This task is part of a goal. Delete the goal to remove its tasks.',
    );
  }
  await removeTasks(scope.db, cancel, [id]);
  await audit(scope, 'task.deleted', { type: 'task', id }, { title: task.title });
}

/** Deletes a goal with its plan and all its tasks. */
export async function deleteGoal(scope: Scope, cancel: CancelExecution, id: string) {
  const goal = await scope.db
    .selectFrom('goals')
    .select(['id', 'title'])
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', id)
    .executeTakeFirst();
  if (!goal) throw notFound('Goal');
  const tasks = await scope.db.selectFrom('tasks').select('id').where('goal_id', '=', id).execute();
  // The goal points at its planning task; drop that link before the tasks go.
  await scope.db.updateTable('goals').set({ plan_task_id: null }).where('id', '=', id).execute();
  await removeTasks(
    scope.db,
    cancel,
    tasks.map((t) => t.id),
  );
  await scope.db.deleteFrom('plans').where('goal_id', '=', id).execute();
  await scope.db.deleteFrom('goals').where('id', '=', id).execute();
  await audit(scope, 'goal.deleted', { type: 'goal', id }, { title: goal.title });
}
