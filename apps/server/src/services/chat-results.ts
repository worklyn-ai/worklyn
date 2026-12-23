import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { newId, nowIso } from './context.js';
import { splitRemember } from './memory.js';

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
/** What an agent reported when it finished, short enough to read in a chat. */
const report = (summary: string | null | undefined, n: number) =>
  clip(splitRemember(summary ?? '').text.trim(), n);

/** The project chat a task or goal was started from, if any. A task's own chat isn't one. */
async function chatOf(db: Kysely<Database>, orgId: string, id: string) {
  return db
    .selectFrom('messages')
    .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
    .select('conversations.id')
    .where('conversations.organization_id', '=', orgId)
    .where('conversations.task_id', 'is', null)
    .where((eb) =>
      eb.or([
        eb.and([
          eb('messages.kind', 'in', ['task_created', 'goal_created']),
          eb('messages.task_id', '=', id),
        ]),
        eb('messages.proposal_result', 'like', `%"${id}"%`),
      ]),
    )
    .executeTakeFirst();
}

async function post(
  db: Kysely<Database>,
  conversationId: string,
  kind: 'task_result' | 'goal_result',
  id: string,
  content: string,
  error: string | null = null,
): Promise<string> {
  const now = nowIso();
  await db
    .insertInto('messages')
    .values({
      id: newId(),
      conversation_id: conversationId,
      role: 'assistant',
      kind,
      content,
      author_id: null,
      task_id: id,
      // "done" even for a failure: the next answer has to know about it.
      status: 'done',
      error,
      proposal: null,
      proposal_result: null,
      attachments: null,
      created_at: now,
    })
    .execute();
  await db
    .updateTable('conversations')
    .set({ updated_at: now })
    .where('id', '=', conversationId)
    .execute();
  return conversationId;
}

/**
 * Work started from a chat reports back there (D205), like a terminal session does: what was done,
 * how it was checked and what is left open, in the agent's own words. Of a goal's tasks only the
 * failures are told; the goal reports once, when it's complete. Returns the chat it wrote in.
 */
export async function postTaskResult(
  db: Kysely<Database>,
  taskId: string,
  /** It stopped to ask the person something (D176). */
  asked = false,
): Promise<string | null> {
  const task = await db
    .selectFrom('tasks')
    .select(['organization_id', 'title', 'kind', 'status', 'goal_id'])
    .where('id', '=', taskId)
    .executeTakeFirst();
  if (!task || task.kind !== 'work') return null;
  const failed = task.status === 'failed';
  if (!failed && (task.status !== 'review' || task.goal_id)) return null;
  const chat = await chatOf(db, task.organization_id, task.goal_id ?? taskId);
  if (!chat) return null;
  const run = await db
    .selectFrom('executions')
    .select(['summary', 'exit_reason', 'plan_only'])
    .where('task_id', '=', taskId)
    .orderBy('attempt', 'desc')
    .executeTakeFirst();
  if (failed) {
    const reason = clip(run?.exit_reason ?? 'The agent could not finish', 600);
    return post(
      db,
      chat.id,
      'task_result',
      taskId,
      `**${task.title}** failed.\n\n${reason}`,
      reason,
    );
  }
  const state = asked
    ? 'needs your answer'
    : Number(run?.plan_only) === 1
      ? 'has a plan for you to approve'
      : 'is ready for your review';
  return post(
    db,
    chat.id,
    'task_result',
    taskId,
    `**${task.title}** ${state}.\n\n${report(run?.summary, 2500)}`.trim(),
  );
}

/** A goal is complete: one report with what each task did (D205). */
export async function postGoalResult(db: Kysely<Database>, goalId: string): Promise<string | null> {
  const goal = await db
    .selectFrom('goals')
    .select(['organization_id', 'title'])
    .where('id', '=', goalId)
    .executeTakeFirst();
  const chat = goal && (await chatOf(db, goal.organization_id, goalId));
  if (!goal || !chat) return null;
  const tasks = await db
    .selectFrom('tasks')
    .select(['id', 'title'])
    .where('goal_id', '=', goalId)
    .where('kind', '=', 'work')
    .orderBy('created_at')
    .execute();
  const parts: string[] = [];
  for (const t of tasks) {
    const run = await db
      .selectFrom('executions')
      .select('summary')
      .where('task_id', '=', t.id)
      .where('status', '=', 'succeeded')
      .orderBy('attempt', 'desc')
      .executeTakeFirst();
    // Shared out, so a big goal still fits in the next answer's context.
    parts.push(`**${t.title}**\n\n${report(run?.summary, Math.floor(5000 / tasks.length))}`.trim());
  }
  return post(
    db,
    chat.id,
    'goal_result',
    goalId,
    `The goal **${goal.title}** is done and ready for your final review.\n\n${parts.join('\n\n')}`,
  );
}

/** Results that arrived in a chat between two answers, for an AI session that hasn't seen them. */
export async function resultsBetween(
  db: Kysely<Database>,
  conversationId: string,
  after: string,
  before: string,
): Promise<string> {
  const rows = await db
    .selectFrom('messages')
    .select('content')
    .where('conversation_id', '=', conversationId)
    .where('kind', 'in', ['task_result', 'goal_result'])
    .where('created_at', '>', after)
    .where('created_at', '<', before)
    .orderBy('created_at', 'desc')
    .limit(5)
    .execute();
  if (!rows.length) return '';
  const text = rows.reverse().map((r) => r.content);
  return `## Results since your last answer\n\n${text.join('\n\n---\n\n')}\n\n`;
}
