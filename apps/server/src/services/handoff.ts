import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { FileChange } from '@worklyn/shared';

/*
 * Handoff notes (D106): a goal task starts knowing what the tasks it waits for did, in
 * their agents' own words, and which files they changed, instead of reading the code
 * again to find out.
 */

const SUMMARY_CHARS = 1_200;
const FILES = 25;
const TOTAL_CHARS = 6_000;

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`;

export async function handoffBlock(
  db: Kysely<Database>,
  goalId: string,
  dependsOn: string[],
): Promise<string> {
  if (!dependsOn.length) return '';
  const tasks = await db
    .selectFrom('tasks')
    .select(['id', 'title', 'task_key', 'status'])
    .where('goal_id', '=', goalId)
    .where('task_key', 'in', dependsOn)
    .execute();
  if (!tasks.length) return '';
  // Each task's latest finished run: the agent's summary and the files it changed.
  const runs = await db
    .selectFrom('executions')
    .select(['task_id', 'summary', 'changes', 'attempt'])
    .where(
      'task_id',
      'in',
      tasks.map((t) => t.id),
    )
    .where('status', '=', 'succeeded')
    .orderBy('attempt', 'desc')
    .execute();
  const latest = new Map<string, (typeof runs)[number]>();
  for (const r of runs) if (!latest.has(r.task_id)) latest.set(r.task_id, r);

  const order = new Map(dependsOn.map((k, i) => [k, i]));
  tasks.sort((a, b) => (order.get(a.task_key ?? '') ?? 0) - (order.get(b.task_key ?? '') ?? 0));

  const parts: string[] = [];
  for (const t of tasks) {
    const run = latest.get(t.id);
    if (!run) continue;
    let changes: FileChange[] = [];
    try {
      changes = JSON.parse(run.changes) as FileChange[];
    } catch {
      // Unreadable: leave the file list out.
    }
    const files = changes
      .slice(0, FILES)
      .map((c) => `- ${c.path} (+${c.additions} −${c.deletions})`)
      .join('\n');
    const more = changes.length > FILES ? `\n- …and ${changes.length - FILES} more` : '';
    parts.push(
      [
        `### ${t.title}${t.status === 'merged' ? '' : ' (finished, not merged yet)'}`,
        run.summary?.trim() ? clip(run.summary.trim(), SUMMARY_CHARS) : null,
        files ? `Files changed:\n${files}${more}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }
  if (!parts.length) return '';
  let body = '';
  for (const p of parts) {
    if (body.length + p.length > TOTAL_CHARS) break;
    body += `${body ? '\n\n' : ''}${p}`;
  }
  return `## Work this task builds on\nThese tasks of the goal finished before this one; their work is already on your branch. Use it rather than reading everything again.\n\n${body}`;
}
