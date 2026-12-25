import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { TaskNote } from '@worklyn/shared';
import { HttpError, notFound } from '../http/errors.js';
import { attachToTask } from './attachments.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { getTask, queueAttempt } from './tasks.js';

/**
 * Notes for an agent while it runs (D148): queued, then sent together as its next attempt when
 * the run ends with a result to change (review, failed, conflict). A cancelled run keeps them
 * waiting; they also go with the next Request changes.
 */
const OPEN = ['ready', 'running'];
const SENDABLE = ['review', 'failed', 'merge_conflict'];

export async function listTaskNotes(scope: Scope, taskId: string): Promise<TaskNote[]> {
  await getTask(scope, taskId);
  const rows = await scope.db
    .selectFrom('task_notes')
    .leftJoin('users', 'users.id', 'task_notes.author_id')
    .select([
      'task_notes.id',
      'task_notes.text',
      'task_notes.author_id',
      'task_notes.created_at',
      'task_notes.sent_at',
      'users.name as author_name',
    ])
    .where('task_notes.organization_id', '=', scope.orgId)
    .where('task_notes.task_id', '=', taskId)
    .orderBy('task_notes.created_at')
    .execute();
  return rows.map((r) => ({
    id: r.id,
    text: r.text,
    authorId: r.author_id,
    authorName: r.author_name ?? null,
    createdAt: r.created_at,
    sentAt: r.sent_at,
  }));
}

export async function addTaskNote(
  scope: Scope,
  taskId: string,
  text: string,
  attachmentIds: string[] = [],
): Promise<void> {
  const task = await getTask(scope, taskId);
  if (task.kind !== 'work' || !OPEN.includes(task.status)) {
    throw new HttpError(
      409,
      'invalid_state',
      'Notes are for a task that is waiting or running; use Request changes on a result',
    );
  }
  const pending = await scope.db
    .selectFrom('task_notes')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('task_id', '=', taskId)
    .where('sent_at', 'is', null)
    .executeTakeFirstOrThrow();
  if (Number(pending.n) >= 20) {
    throw new HttpError(409, 'too_many', 'At most 20 waiting notes');
  }
  const files = await attachToTask(scope, taskId, attachmentIds);
  await scope.db
    .insertInto('task_notes')
    .values({
      id: newId(),
      organization_id: scope.orgId,
      task_id: taskId,
      author_id: scope.actor.id,
      text: text + files,
      created_at: nowIso(),
      sent_at: null,
    })
    .execute();
  await audit(scope, 'task.note_added', { type: 'task', id: taskId });
}

/** Only waiting notes can be taken back, by their author or an owner. */
export async function deleteTaskNote(
  scope: Scope,
  taskId: string,
  noteId: string,
  isOwner: boolean,
): Promise<void> {
  let q = scope.db
    .deleteFrom('task_notes')
    .where('id', '=', noteId)
    .where('task_id', '=', taskId)
    .where('organization_id', '=', scope.orgId)
    .where('sent_at', 'is', null);
  if (!isOwner) q = q.where('author_id', '=', scope.actor.id);
  const res = await q.executeTakeFirst();
  if (!res.numDeletedRows) throw notFound('Waiting note');
}

/**
 * Takes the waiting notes as feedback text and marks them sent, or null when there are none.
 * Called inside the step that queues the next attempt.
 */
export async function takeWaitingNotes(
  db: Kysely<Database>,
  taskId: string,
): Promise<string | null> {
  const rows = await db
    .selectFrom('task_notes')
    .leftJoin('users', 'users.id', 'task_notes.author_id')
    .select(['task_notes.id', 'task_notes.text', 'users.name as author'])
    .where('task_notes.task_id', '=', taskId)
    .where('task_notes.sent_at', 'is', null)
    .orderBy('task_notes.created_at')
    .execute();
  if (!rows.length) return null;
  await db
    .updateTable('task_notes')
    .set({ sent_at: nowIso() })
    .where(
      'id',
      'in',
      rows.map((r) => r.id),
    )
    .execute();
  return (
    'Notes the team added while you were working:\n' +
    rows.map((r) => `- ${r.author ? `${r.author}: ` : ''}${r.text}`).join('\n')
  );
}

/**
 * After a run settles (D148): if notes are waiting and the result can be changed, they go as
 * the next attempt right away. Returns whether an attempt was queued.
 */
export async function sendWaitingNotes(db: Kysely<Database>, taskId: string): Promise<boolean> {
  const task = await db
    .selectFrom('tasks')
    .select(['organization_id', 'status', 'kind'])
    .where('id', '=', taskId)
    .executeTakeFirst();
  if (!task || task.kind !== 'work' || !SENDABLE.includes(task.status)) return false;
  const feedback = await takeWaitingNotes(db, taskId);
  if (!feedback) return false;
  const scope: Scope = {
    db,
    orgId: task.organization_id,
    actor: { type: 'system', id: null },
    projects: null,
  };
  // Notes on a proposed plan give a new plan (D155).
  const last = await db
    .selectFrom('executions')
    .select('plan_only')
    .where('task_id', '=', taskId)
    .orderBy('attempt', 'desc')
    .executeTakeFirst();
  await queueAttempt(scope, taskId, { feedback, planOnly: Number(last?.plan_only) === 1 });
  await audit(scope, 'task.notes_sent', { type: 'task', id: taskId });
  return true;
}
