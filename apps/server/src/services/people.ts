import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { Person, PersonRole } from '@worklyn/shared';

/** History entries that say what a person did on a task or goal (D108). */
const ROLE_OF: Record<string, PersonRole> = {
  'goal.created': 'asked',
  'task.created': 'asked',
  'goal.plan_approved': 'approved',
  'goal.plan_regenerated': 'edited',
  'goal.task_added': 'edited',
  'goal.task_removed': 'edited',
  'goal.task_changed': 'edited',
  'task.retried': 'continued',
  'task.rework_requested': 'reviewed',
  'task.accepted': 'accepted',
  'task.merged': 'accepted',
  'task.pull_request': 'shipped',
  'task.shipped': 'shipped',
  'goal.pull_request': 'shipped',
  'goal.pushed': 'shipped',
  'goal.shipped': 'shipped',
};

/**
 * Everyone involved in some work, in order of first involvement (the asker first): what they
 * did, from the history, and whose machines ran it. Removed members stay listed; the web shows
 * them as former members.
 */
export async function collectPeople(
  db: Kysely<Database>,
  orgId: string,
  work: { askedBy: string | null; subjectIds: string[]; taskIds: string[] },
): Promise<Person[]> {
  const entries: { userId: string; role: PersonRole; at: string }[] = [];
  if (work.subjectIds.length) {
    const rows = await db
      .selectFrom('audit_logs')
      .select(['actor_id', 'action', 'created_at'])
      .where('organization_id', '=', orgId)
      .where('actor_type', '=', 'user')
      .where('subject_id', 'in', work.subjectIds)
      .where('action', 'in', Object.keys(ROLE_OF))
      .execute();
    for (const r of rows) {
      if (r.actor_id)
        entries.push({ userId: r.actor_id, role: ROLE_OF[r.action]!, at: r.created_at });
    }
  }
  if (work.taskIds.length) {
    const runs = await db
      .selectFrom('executions')
      .innerJoin('workers', 'workers.id', 'executions.worker_id')
      .select(['workers.owner_user_id', 'executions.started_at'])
      .where('executions.organization_id', '=', orgId)
      .where('executions.task_id', 'in', work.taskIds)
      .where('executions.started_at', 'is not', null)
      .where('workers.owner_user_id', 'is not', null)
      .execute();
    for (const r of runs)
      entries.push({ userId: r.owner_user_id!, role: 'ran', at: r.started_at! });
  }
  entries.sort((a, b) => a.at.localeCompare(b.at));

  const people = new Map<string, Set<PersonRole>>();
  const add = (userId: string, role: PersonRole) => {
    if (!people.has(userId)) people.set(userId, new Set());
    people.get(userId)!.add(role);
  };
  if (work.askedBy) add(work.askedBy, 'asked');
  for (const e of entries) add(e.userId, e.role);
  return [...people].map(([userId, roles]) => ({ userId, roles: [...roles] }));
}
