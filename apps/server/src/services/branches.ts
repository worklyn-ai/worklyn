import type { Kysely, Transaction } from 'kysely';
import type { Database } from '@worklyn/db';
import type { ServerRepos } from '../live/server-repos.js';

/**
 * Branch names (D213): `worklyn/<person>/<goal|task>-<id>`, so a git host's branch list says
 * whose work each one is. The person is who runs it when the branch is made: who it's assigned
 * to, else who asked. A branch with code in it is never renamed: pull requests, checkouts and
 * other tasks point to it.
 */

/** Names Windows can't use for a folder; git keeps a branch's parts as folders. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/;

/** A name as one safe part of a branch, or '' when nothing in it can be written that way. */
export function branchSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/[øØ]/g, 'o')
    .replace(/[łŁ]/g, 'l')
    .replace(/ß/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .toLowerCase()
    // "O'Neil" is one word; everything else that isn't a letter or digit separates words.
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 24)
    .replace(/^-+|-+$/g, '');
  return RESERVED.test(slug) ? `${slug}-x` : slug;
}

/**
 * The person's part of a branch. A name written in another script (Khmer, Korean…) uses their
 * git account's name, else a short code. Never their email: branches are pushed to git hosts.
 */
async function personPart(
  db: Kysely<Database> | Transaction<Database>,
  userId: string | null,
): Promise<string | null> {
  if (!userId) return null;
  const user = await db
    .selectFrom('users')
    .leftJoin('user_connections', (join) =>
      join
        .onRef('user_connections.user_id', '=', 'users.id')
        .on('user_connections.kind', '=', 'github'),
    )
    .select(['users.name', 'user_connections.account'])
    .where('users.id', '=', userId)
    .executeTakeFirst();
  if (!user) return null;
  // A name mixing scripts must not shrink to a stray letter or two.
  const letters = user.name.match(/\p{L}/gu)?.length ?? 0;
  const slug = branchSlug(user.name);
  const kept = slug.match(/[a-z]/g)?.length ?? 0;
  if (slug && kept * 2 >= letters) return slug;
  return branchSlug(user.account ?? '') || `member-${userId.replace(/-/g, '').slice(-4)}`;
}

/** The branch for new work of this person; without one (Worklyn's own work), no name. */
export async function newBranch(
  db: Kysely<Database> | Transaction<Database>,
  kind: 'goal' | 'task',
  id: string,
  userId: string | null,
): Promise<string> {
  const person = await personPart(db, userId);
  return `worklyn/${person ? `${person}/` : ''}${kind}-${id.slice(0, 8)}`;
}

/**
 * Handed to someone else before it started (D213): a branch that doesn't exist yet takes the
 * new person's name. Work that started keeps its branch, whoever continues it.
 */
export async function renameUnstarted(
  db: Kysely<Database>,
  repos: Pick<ServerRepos, 'hasBranch'>,
  what: { goalId: string } | { taskId: string },
): Promise<void> {
  const rows = await db
    .selectFrom('tasks')
    .leftJoin('goals', 'goals.id', 'tasks.goal_id')
    .select([
      'tasks.id',
      'tasks.project_id',
      'tasks.branch',
      'tasks.created_by',
      'tasks.assignee_id',
      'goals.created_by as goal_creator',
      'goals.assignee_id as goal_assignee',
      (eb) =>
        eb
          .selectFrom('executions')
          .select((e) => e.fn.countAll<number>().as('n'))
          .whereRef('executions.task_id', '=', 'tasks.id')
          .where('executions.status', '!=', 'queued')
          .as('started'),
    ])
    .where('tasks.kind', '=', 'work')
    .where('tasks.status', 'in', ['pending', 'ready'])
    .$if('taskId' in what, (q) => q.where('tasks.id', '=', (what as { taskId: string }).taskId))
    .$if('goalId' in what, (q) =>
      q.where('tasks.goal_id', '=', (what as { goalId: string }).goalId),
    )
    .execute();

  for (const t of rows) {
    if (Number(t.started) > 0) continue;
    const person = t.assignee_id ?? t.goal_assignee ?? t.goal_creator ?? t.created_by;
    const branch = await newBranch(db, 'task', t.id, person);
    // Files may be waiting on it already (D162).
    if (branch === t.branch || (await repos.hasBranch(t.project_id, t.branch))) continue;
    await db
      .updateTable('tasks')
      .set({ branch })
      .where('id', '=', t.id)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('executions')
              .select('executions.id')
              .where('executions.task_id', '=', t.id)
              .where('executions.status', '!=', 'queued'),
          ),
        ),
      )
      .execute();
  }

  if (!('goalId' in what)) return;
  const goal = await db
    .selectFrom('goals')
    .select(['id', 'project_id', 'branch', 'created_by', 'assignee_id'])
    .where('id', '=', what.goalId)
    .executeTakeFirst();
  if (!goal) return;
  const branch = await newBranch(db, 'goal', goal.id, goal.assignee_id ?? goal.created_by);
  if (branch === goal.branch || (await repos.hasBranch(goal.project_id, goal.branch))) return;
  await db
    .updateTable('goals')
    .set({ branch })
    .where('id', '=', goal.id)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('executions')
            .innerJoin('tasks', 'tasks.id', 'executions.task_id')
            .select('executions.id')
            .where('tasks.goal_id', '=', goal.id)
            .where('tasks.kind', '=', 'work')
            .where('executions.status', '!=', 'queued'),
        ),
      ),
    )
    .execute();
}
