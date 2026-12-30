import type { Database } from '@worklyn/db';
import { testRunSchema, withoutVerdict, type Goal, type Task } from '@worklyn/shared';
import type { Kysely } from 'kysely';
import { splitRemember } from './memory.js';

/*
 * QA's findings get repaired (D261). A goal went on whatever QA wrote: its report was merged like
 * code, and nobody read it. Now a check ends with a verdict. When something must change, a
 * developer gets the findings as a task and QA looks again; after two rounds a person decides.
 */

/** How often Worklyn sends findings back by itself before a person decides. */
export const MAX_CHECK_ROUNDS = 2;

const MAX_FINDINGS = 6500;

/** Added to every QA task of a goal, custom agents included. */
export const VERDICT_NOTE = `## End with your verdict

If this task checks work that other agents did, end your final message with one of these, on a line of its own:

- \`VERDICT: APPROVE\`: it does what was asked. Small remarks can stay in your report.
- \`VERDICT: CHANGES\`: something must be fixed before the goal can go on. List every problem first: which file, what happens, and what should happen. A developer gets your list, repairs it, and you check again. Only real problems: no matters of taste, nothing that was already there and has nothing to do with this goal.
- \`VERDICT: REJECT\`: the approach itself is wrong, or you can't check it at all. A person decides.

If this task doesn't check anything (it writes in another service, or makes a document), leave that line out.`;

/** A task of a goal that checks what the others did. */
export const isCheck = (t: { role: string; goalId: string | null; kind: string }) =>
  t.kind === 'work' && t.role === 'qa' && t.goalId !== null;

/** A check that ended with something to repair or decide. */
export const foundProblems = (t: Pick<Task, 'role' | 'goalId' | 'kind' | 'latestExecution'>) =>
  isCheck(t) && ['changes', 'reject'].includes(t.latestExecution?.verdict ?? '');

/** The project's tests ran after the work and failed (D262). */
export const testsFailed = (tests: string | null | undefined): boolean =>
  !!tests && !testRunSchema.parse(JSON.parse(tests)).ok;

/** The report as the developer and the next check read it. */
export const findingsOf = (summary: string | null | undefined) => {
  const text = withoutVerdict(splitRemember(summary ?? '').text);
  return text.length > MAX_FINDINGS ? `${text.slice(0, MAX_FINDINGS)}…` : text;
};

/** What a check is told when the repairs are in (its task starts again by itself). */
export const checkAgainNote = (summary: string | null) =>
  `You checked this work before and asked for changes. The repairs are merged into your branch now. Go through your list again, problem by problem, and make sure nothing else broke. Then give your verdict again.

Your list:

${findingsOf(summary)}`;

/** How many repairs this check already asked for. */
export async function checkRounds(db: Kysely<Database>, taskId: string): Promise<number> {
  const row = await db
    .selectFrom('tasks')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('fixes_task_id', '=', taskId)
    .executeTakeFirstOrThrow();
  return Number(row.n);
}

/**
 * Who repairs it: the task whose files the findings name most, else the last one that wrote
 * code. The same agent and AI then get it.
 */
export function whoRepairs(goal: Pick<Goal, 'tasks'>, findings: string): Task | undefined {
  const coders = goal.tasks.filter(
    (t) =>
      t.status === 'merged' &&
      t.role !== 'qa' &&
      t.role !== 'architect' &&
      (t.latestExecution?.changes.length ?? 0) > 0,
  );
  let best = coders.at(-1);
  let most = 0;
  for (const t of coders) {
    const named = t.latestExecution!.changes.filter((c) =>
      findings.includes(c.path.split('/').at(-1)!),
    ).length;
    if (named > 0 && named >= most) {
      best = t;
      most = named;
    }
  }
  return best;
}
