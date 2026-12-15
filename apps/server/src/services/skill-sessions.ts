import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { ChatProposal } from '@worklyn/shared';
import type { LiveBus } from '../live/bus.js';
import { newId, nowIso } from './context.js';
import { extractProposal } from './chat.js';
import { splitRemember } from './memory.js';

/*
 * Skill sessions (D176): a task whose description starts with /name runs that skill of the
 * project's harness or one of its plugins, like typing it in Claude Code in a terminal. A
 * skill that interviews or asks for a sign-off can't wait for an answer in a headless run, so
 * the agent ends its run with a question; the question goes to the task's chat as options to
 * click, and the answer starts the next attempt on the same branch, continuing the same AI
 * session where it can.
 */

/** The /command a text starts with ("kit:plan-project" for "/kit:plan-project …"), or null. */
export function skillCommand(text: string): string | null {
  return /^\/([A-Za-z0-9][\w.:-]{0,119})(?=\s|$)/.exec(text.trimStart())?.[1] ?? null;
}

/** What the agent of a skill session is told, after the task itself. */
export function skillSessionNote(command: string): string {
  return `## Run the skill /${command}

This task runs a skill: run /${command} with the Skill tool (with what follows it in the task as its input) and follow the skill's own instructions. If the name has no plugin part, use the one skill whose name matches.

Nobody can answer you while you run. When the skill needs the person — a question in its interview, a choice between options, a confirmation or a sign-off — save the files you have so far, then end your final message with that one question as a block like this (2 to 5 options, the recommended one marked, the skill's own options if it has them):

\`\`\`worklyn-proposal
{"kind":"choices","question":"Which users matter most?","options":[{"label":"Internal staff","description":"What this means","recommended":true},{"label":"Customers","description":"What this means"}]}
\`\`\`

Ask one question at a time, in the person's language. Their answer comes back to you as the next message, and you carry on from where you stopped. When the skill's work is done, end with a short summary instead, with no question.`;
}

/** The message that continues a skill session with the person's answer. */
export function skillAnswerPrompt(feedback: string): string {
  return `## The person's answer

${feedback}

Carry on with the skill from where you stopped. As before: save your files, and end with a question block when you need the person again.`;
}

/** The question a run ended with, if it ended with one. */
export function endingQuestion(
  summary: string | null,
): { content: string; question: Extract<ChatProposal, { kind: 'choices' }> } | null {
  if (!summary) return null;
  const { content, proposal } = extractProposal(splitRemember(summary).text);
  return proposal?.kind === 'choices' ? { content, question: proposal } : null;
}

/**
 * A work run ended with a question (D176): put it in the task's chat as options to click, and
 * keep the question out of the summary's raw text. Returns whether it asked.
 */
export async function postSkillQuestion(
  db: Kysely<Database>,
  bus: LiveBus,
  taskId: string,
): Promise<boolean> {
  const task = await db
    .selectFrom('tasks')
    .select(['id', 'organization_id', 'project_id', 'kind', 'title', 'created_by'])
    .where('id', '=', taskId)
    .executeTakeFirst();
  if (!task || task.kind !== 'work') return false;
  const run = await db
    .selectFrom('executions')
    .select(['id', 'status', 'summary'])
    .where('task_id', '=', taskId)
    .orderBy('attempt', 'desc')
    .executeTakeFirst();
  if (!run || run.status !== 'succeeded') return false;
  const asked = endingQuestion(run.summary);
  if (!asked) return false;

  const now = nowIso();
  let conversationId = (
    await db
      .selectFrom('conversations')
      .select('id')
      .where('task_id', '=', taskId)
      .executeTakeFirst()
  )?.id;
  if (!conversationId) {
    conversationId = newId();
    await db
      .insertInto('conversations')
      .values({
        id: conversationId,
        organization_id: task.organization_id,
        project_id: task.project_id,
        task_id: taskId,
        title: task.title,
        purpose: 'chat',
        created_by: task.created_by,
        created_at: now,
        updated_at: now,
      })
      .execute();
  }
  await db
    .insertInto('messages')
    .values({
      id: newId(),
      conversation_id: conversationId,
      role: 'assistant',
      kind: 'text',
      content: asked.content || 'I need your answer to carry on.',
      author_id: null,
      // Not linked to the task: a chat reply is matched by its task (handleChatSettled).
      task_id: null,
      status: 'done',
      error: null,
      proposal: JSON.stringify(asked.question),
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
  await db
    .updateTable('executions')
    .set({
      summary: `${asked.content}\n\n**Waiting for your answer:** ${asked.question.question}`.trim(),
    })
    .where('id', '=', run.id)
    .execute();
  bus.publish(task.organization_id, { type: 'chat.updated', conversationId });
  bus.publish(task.organization_id, { type: 'task.updated', taskId });
  return true;
}
