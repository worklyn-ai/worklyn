import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { LiveBus } from '../live/bus.js';
import { reviewVerdict } from '@worklyn/shared';
import { findingsOf, isCheck, testsFailed } from './goal-checks.js';
import { notify } from './notifications.js';

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** Plain text from an agent's markdown summary, short enough for a phone. */
function gist(markdown: string | null | undefined, n = 600): string {
  if (!markdown) return '';
  const text = markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clip(text, n);
}

/** Is this goal waiting inside an automation run? That run tells its owner itself (D110). */
async function goalOfAutomation(db: Kysely<Database>, goalId: string): Promise<boolean> {
  const run = await db
    .selectFrom('automation_runs')
    .select('id')
    .where((eb) =>
      eb.or([eb('goal_id', '=', goalId), eb('flow_state', 'like', `%"goalId":"${goalId}"%`)]),
    )
    .executeTakeFirst();
  return !!run;
}

/**
 * A task settled (D159): when what's left needs a person, put it in the Inbox of whoever started
 * it, so it reaches their Telegram too (with Accept or Approve buttons). Runs last, after notes,
 * goal planning and auto-merge had their say, so it sees where the task really ended up:
 * - a result ready for review,
 * - a plan (Plan first) waiting for approval,
 * - a goal's plan waiting for approval,
 * - a failed task, or a goal whose planning failed.
 * Automations' own tasks and goals are left to the automation, which already tells its owner.
 */
export async function alertSettled(
  db: Kysely<Database>,
  bus: LiveBus,
  taskId: string,
): Promise<void> {
  const task = await db
    .selectFrom('tasks')
    .leftJoin('goals', 'goals.id', 'tasks.goal_id')
    .select([
      'tasks.organization_id',
      'tasks.title',
      'tasks.kind',
      'tasks.role',
      'tasks.status',
      'tasks.created_by',
      'tasks.automation_id',
      'tasks.goal_id',
      'goals.title as goal_title',
      'goals.status as goal_status',
      'goals.created_by as goal_created_by',
      'goals.error as goal_error',
      'tasks.assignee_id',
      'goals.assignee_id as goal_assignee',
    ])
    .where('tasks.id', '=', taskId)
    .executeTakeFirst();
  if (!task || task.automation_id) return;
  const orgId = task.organization_id;

  if (task.kind === 'plan') {
    const goalId = task.goal_id;
    const userId = task.goal_created_by;
    if (!goalId || !userId || (await goalOfAutomation(db, goalId))) return;
    if (task.goal_status === 'awaiting_approval') {
      const plan = await db
        .selectFrom('plans')
        .select('plan')
        .where('goal_id', '=', goalId)
        .where('status', '=', 'proposed')
        .orderBy('version', 'desc')
        .executeTakeFirst();
      let body: string;
      try {
        const p = JSON.parse(plan?.plan ?? 'null') as {
          summary?: string;
          tasks?: { title: string }[];
        } | null;
        const tasks = p?.tasks ?? [];
        body = [
          gist(p?.summary, 400),
          tasks.length
            ? `${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}:\n${tasks
                .slice(0, 8)
                .map((t) => `• ${t.title}`)
                .join('\n')}${tasks.length > 8 ? `\n• and ${tasks.length - 8} more` : ''}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n');
      } catch {
        body = '';
      }
      await notify(db, bus, {
        orgId,
        userId,
        tone: 'warning',
        title: `A plan needs your approval: ${task.goal_title ?? 'your goal'}`,
        body,
        link: `/goals/${goalId}`,
      });
    } else if (task.goal_status === 'planning_failed') {
      await notify(db, bus, {
        orgId,
        userId,
        tone: 'danger',
        title: `Planning failed: ${task.goal_title ?? 'your goal'}`,
        body: gist(task.goal_error, 400),
        link: `/goals/${goalId}`,
      });
    }
    return;
  }

  if (task.kind !== 'work' || !task.created_by) return;
  if (task.goal_id && (await goalOfAutomation(db, task.goal_id))) return;
  const e = await db
    .selectFrom('executions')
    .select(['summary', 'plan_only', 'exit_reason', 'pinned_user_id', 'tests'])
    .where('task_id', '=', taskId)
    .orderBy('attempt', 'desc')
    .executeTakeFirst();
  // Whoever continues it on their machine hears about it as well (D213). Someone it's assigned
  // to hears when it fails, on their machine and AI account; approving stays with the asker (D183).
  const continuing = e?.pinned_user_id ?? null;
  const running = continuing ?? task.assignee_id ?? task.goal_assignee;
  const tell = (other: string | null) =>
    [...new Set([task.created_by, other])].filter((id) => id !== null);
  const where = task.goal_title ? `\n\nGoal: ${task.goal_title}` : '';
  if (task.status === 'review') {
    const plan = Number(e?.plan_only) === 1;
    const verdict = isCheck({ ...task, goalId: task.goal_id }) ? reviewVerdict(e?.summary) : null;
    // Why it waits although the work is done (D261, D262).
    const what = plan
      ? 'A plan needs your approval'
      : testsFailed(e?.tests)
        ? 'The tests fail'
        : verdict === 'changes' || verdict === 'reject'
          ? 'QA found problems'
          : 'Ready for review';
    for (const userId of tell(continuing)) {
      await notify(db, bus, {
        orgId,
        userId,
        tone: 'warning',
        title: `${what}: ${task.title}`,
        body: `${gist(verdict ? findingsOf(e?.summary) : e?.summary)}${where}`.trim(),
        link: `/tasks/${taskId}`,
      });
    }
  } else if (task.status === 'failed') {
    for (const userId of tell(running)) {
      await notify(db, bus, {
        orgId,
        userId,
        tone: 'danger',
        title: `Failed: ${task.title}`,
        body: `${gist(e?.exit_reason, 400)}${where}`.trim(),
        link: `/tasks/${taskId}`,
      });
    }
  }
}
