import { opens, projectsOf } from './access.js';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { LiveBus } from '../live/bus.js';
import { HttpError, notFound } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import { renameUnstarted } from './branches.js';
import { audit, type Scope } from './context.js';
import { notify } from './notifications.js';

/**
 * Who runs the work (D183). An owner can hand a goal or a task to a teammate: it then runs on
 * that person's own machines, with their AI account, by itself (no accept step), the same way
 * their own work does (D120). Approvals stay with the person who asked. The teammate can hand
 * it back, and an owner can move it again.
 */

/** A person of this workspace, or a clear error. */
export async function checkAssignee(
  scope: Scope,
  userId: string,
  projectId: string,
): Promise<{ name: string }> {
  const user = await scope.db
    .selectFrom('users')
    .select('name')
    .where('id', '=', userId)
    .where('organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!user) {
    throw new HttpError(400, 'validation_error', 'That person is not in this workspace', [
      { path: 'assigneeId', message: 'Pick someone in this workspace' },
    ]);
  }
  // It would run on their machine, with the code (D217).
  if (!opens(await projectsOf(scope.db, userId), projectId)) {
    throw new HttpError(409, 'no_access', `${user.name} can’t open this project`, [
      { path: 'assigneeId', message: 'Give them access first (Settings → Team)' },
    ]);
  }
  return user;
}

/** Owners assign; the person it's assigned to may only hand it back. */
async function mayAssign(scope: Scope, current: string | null, next: string | null) {
  if (scope.actor.type !== 'user' || !scope.actor.id) return;
  if (current === scope.actor.id && next === null) return;
  const me = await scope.db
    .selectFrom('users')
    .select('role')
    .where('id', '=', scope.actor.id)
    .executeTakeFirst();
  if (me?.role === 'owner') return;
  throw new HttpError(403, 'forbidden', 'Only a workspace owner can choose who runs this');
}

/**
 * Work created already assigned (D183): someone else runs it only when an owner says so. Set
 * when it's created, so no machine picks it up in between.
 */
export async function checkNewAssignee(
  scope: Scope,
  assigneeId: string | null | undefined,
  projectId: string,
) {
  if (!assigneeId || assigneeId === scope.actor.id) return;
  await checkAssignee(scope, assigneeId, projectId);
  await mayAssign(scope, null, assigneeId);
}

/** Tells the person a new goal or task was created for them to run (D183). */
export async function announceAssignment(
  scope: Scope,
  bus: LiveBus,
  o: { what: 'goal' | 'task'; id: string },
): Promise<void> {
  const row =
    o.what === 'goal'
      ? await scope.db
          .selectFrom('goals')
          .select(['title', 'assignee_id', 'created_by'])
          .where('id', '=', o.id)
          .executeTakeFirst()
      : await scope.db
          .selectFrom('tasks')
          .select(['title', 'assignee_id', 'created_by'])
          .where('id', '=', o.id)
          .executeTakeFirst();
  if (!row?.assignee_id) return;
  await tellAssignee(scope, bus, {
    assigneeId: row.assignee_id,
    what: o.what,
    title: row.title,
    link: `/${o.what}s/${o.id}`,
    askedBy: row.created_by,
  });
}

async function nameOf(db: Kysely<Database>, id: string | null) {
  if (!id) return 'Someone';
  const u = await db.selectFrom('users').select('name').where('id', '=', id).executeTakeFirst();
  return u?.name ?? 'Someone';
}

async function tellAssignee(
  scope: Scope,
  bus: LiveBus,
  o: {
    assigneeId: string;
    what: 'goal' | 'task';
    title: string;
    link: string;
    askedBy: string | null;
  },
) {
  if (scope.actor.type === 'user' && o.assigneeId === scope.actor.id) return;
  const by = scope.actor.type === 'user' ? await nameOf(scope.db, scope.actor.id) : 'Worklyn';
  const asker = o.askedBy && o.askedBy !== o.assigneeId ? await nameOf(scope.db, o.askedBy) : null;
  await notify(scope.db, bus, {
    orgId: scope.orgId,
    userId: o.assigneeId,
    tone: 'info',
    title: `${by} assigned you a ${o.what}: ${o.title}`,
    body: `It runs on your machine with your own AI account, starting by itself when your machine is online.${
      asker ? ` ${asker} still reviews and approves the result.` : ''
    } You can hand it back from its page.`,
    link: o.link,
  });
}

export async function assignGoal(
  scope: Scope,
  bus: LiveBus,
  goalId: string,
  assigneeId: string | null,
  repos: Pick<ServerRepos, 'hasBranch'>,
): Promise<void> {
  const goal = await scope.db
    .selectFrom('goals')
    .select(['id', 'title', 'status', 'assignee_id', 'created_by', 'project_id'])
    .where('id', '=', goalId)
    .where('organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!goal) throw notFound('Goal');
  if (goal.status === 'shipped' || goal.status === 'cancelled') {
    throw new HttpError(409, 'invalid_state', 'This goal is finished');
  }
  await mayAssign(scope, goal.assignee_id, assigneeId);
  if (assigneeId) await checkAssignee(scope, assigneeId, goal.project_id);
  if (goal.assignee_id === assigneeId) return;
  await scope.db
    .updateTable('goals')
    .set({ assignee_id: assigneeId })
    .where('id', '=', goal.id)
    .execute();
  await audit(scope, 'goal.assigned', { type: 'goal', id: goal.id }, { assigneeId });
  await renameUnstarted(scope.db, repos, { goalId: goal.id });
  // Its waiting tasks are handed out again, to the new person's machines.
  bus.publish(scope.orgId, { type: 'goal.updated', goalId: goal.id });
  if (assigneeId) {
    await tellAssignee(scope, bus, {
      assigneeId,
      what: 'goal',
      title: goal.title,
      link: `/goals/${goal.id}`,
      askedBy: goal.created_by,
    });
  }
}

const FINISHED = ['merged', 'accepted', 'cancelled'];

export async function assignTask(
  scope: Scope,
  bus: LiveBus,
  taskId: string,
  assigneeId: string | null,
  repos: Pick<ServerRepos, 'hasBranch'>,
): Promise<void> {
  const task = await scope.db
    .selectFrom('tasks')
    .leftJoin('goals', 'goals.id', 'tasks.goal_id')
    .select([
      'tasks.id',
      'tasks.title',
      'tasks.kind',
      'tasks.status',
      'tasks.assignee_id',
      'tasks.project_id',
      'tasks.created_by',
      'goals.created_by as goal_creator',
      'goals.assignee_id as goal_assignee',
    ])
    .where('tasks.id', '=', taskId)
    .where('tasks.organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!task || task.kind !== 'work') throw notFound('Task');
  if (FINISHED.includes(task.status)) {
    throw new HttpError(409, 'invalid_state', 'This task is finished');
  }
  const current = task.assignee_id ?? task.goal_assignee ?? null;
  await mayAssign(scope, current, assigneeId);
  if (assigneeId) await checkAssignee(scope, assigneeId, task.project_id);
  if (task.assignee_id === assigneeId) return;
  await scope.db
    .updateTable('tasks')
    .set({ assignee_id: assigneeId })
    .where('id', '=', task.id)
    .execute();
  await audit(scope, 'task.assigned', { type: 'task', id: task.id }, { assigneeId });
  await renameUnstarted(scope.db, repos, { taskId: task.id });
  bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });
  if (assigneeId) {
    await tellAssignee(scope, bus, {
      assigneeId,
      what: 'task',
      title: task.title,
      link: `/tasks/${task.id}`,
      askedBy: task.goal_creator ?? task.created_by,
    });
  }
}
