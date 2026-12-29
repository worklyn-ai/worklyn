import type { Database } from '@worklyn/db';
import type { Kysely } from 'kysely';

const MAX_ROUNDS = 10;
const MAX_CHARS = 1500;

/**
 * What people asked for in earlier rounds of changes (D256). Every attempt is a new session: with
 * only the newest comment, an agent didn't know why its own work looks the way it does, and could
 * undo it or ask about it again.
 */
export async function earlierRounds(
  db: Kysely<Database>,
  taskId: string,
  attempt: number,
  now: string | null,
): Promise<string | null> {
  const rows = await db
    .selectFrom('executions')
    .select('feedback')
    .where('task_id', '=', taskId)
    .where('attempt', '<', attempt)
    .where('feedback', 'is not', null)
    .orderBy('attempt', 'desc')
    .execute();
  const said: string[] = [];
  for (const { feedback } of rows) {
    const text = feedback!.trim();
    // A run that went on after a stop carries the same words along: once is enough.
    if (!text || now?.includes(text) || said.some((s) => s.includes(text))) continue;
    said.push(text);
  }
  if (!said.length) return null;
  const list = said
    .slice(0, MAX_ROUNDS)
    .reverse()
    .map((t) => (t.length > MAX_CHARS ? `${t.slice(0, MAX_CHARS)}…` : t))
    .map((t) => `- ${t.replaceAll('\n', '\n  ')}`);
  return `## Changes people asked for in earlier rounds
Oldest first. They were handled in your earlier attempts: keep them as they are, unless the newest
feedback says otherwise.
${list.join('\n')}`;
}
