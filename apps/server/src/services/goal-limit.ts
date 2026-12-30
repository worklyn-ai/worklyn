import type { Database } from '@worklyn/db';
import { sql, type Kysely } from 'kysely';
import type { LiveBus } from '../live/bus.js';
import { notify } from './notifications.js';

/*
 * A goal's token limit (D263): at the limit nothing new of it starts, and its person is asked.
 * What runs then finishes, so no work is thrown away.
 */

/** Tokens the runs of a goal used, its planning included. */
export async function tokensOfGoal(db: Kysely<Database>, goalId: string): Promise<number> {
  const row = await db
    .selectFrom('executions')
    .innerJoin('tasks', 'tasks.id', 'executions.task_id')
    .select(
      sql<number>`coalesce(sum(coalesce(executions.tokens_in, 0) + coalesce(executions.tokens_out, 0)), 0)`.as(
        'n',
      ),
    )
    .where('tasks.goal_id', '=', goalId)
    .executeTakeFirst();
  return Number(row?.n ?? 0);
}

/** "850k", "1.2M": enough to compare with a limit. */
export const tokensText = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`
    : `${Math.round(n / 1000)}k`;

/** The run that just ended took the goal over its limit: tell its person, once per limit. */
export async function alertGoalLimit(
  db: Kysely<Database>,
  bus: LiveBus,
  taskId: string,
): Promise<void> {
  const row = await db
    .selectFrom('tasks')
    .innerJoin('goals', 'goals.id', 'tasks.goal_id')
    .select([
      'goals.id',
      'goals.organization_id',
      'goals.title',
      'goals.status',
      'goals.token_limit',
      'goals.created_by',
    ])
    .where('tasks.id', '=', taskId)
    .executeTakeFirst();
  if (!row?.token_limit || !row.created_by || row.status !== 'running') return;
  const limit = Number(row.token_limit);
  const used = await tokensOfGoal(db, row.id);
  const run = await db
    .selectFrom('executions')
    .select(['tokens_in', 'tokens_out'])
    .where('task_id', '=', taskId)
    .where('ended_at', 'is not', null)
    .orderBy('attempt', 'desc')
    .executeTakeFirst();
  const before = used - (run?.tokens_in ?? 0) - (run?.tokens_out ?? 0);
  if (used < limit || before >= limit) return;
  await notify(db, bus, {
    orgId: row.organization_id,
    userId: row.created_by,
    tone: 'warning',
    title: `Paused at its token limit: ${row.title}`,
    body: `It used ${tokensText(used)} of ${tokensText(limit)} tokens. What runs now finishes; nothing new starts until you give it more.`,
    link: `/goals/${row.id}`,
  });
}
