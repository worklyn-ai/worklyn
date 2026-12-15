import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  cloneAnswerSchema,
  type Clone,
  type CloneInput,
  type CloneMode,
  type CloneReview,
  type CloneVerdict,
  type Task,
} from '@worklyn/shared';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { similarNote } from './memory.js';
import { notify } from './notifications.js';
import { readTaskDiff } from './task-files.js';
import { createTask, getTask, loadTasks, queueAttempt } from './tasks.js';

/**
 * Shadow clone (D185). Each person may turn on a clone that reviews their tasks first, the way
 * they would: from what they wrote about how they work, and from their own review comments.
 * It runs as a short read-only chat on their own machine, with their AI account, on a fast
 * model; the diff comes in the prompt, so it barely needs to look around.
 *
 * Shadow: it only suggests; when the person then accepts or asks for changes, Worklyn records
 * whether the clone agreed. Act: a clear "changes" verdict also goes back to the agent by
 * itself, at most twice per task, labelled as the clone's. Accepting, merging and shipping
 * always stay with the person.
 */

/** Automatic send-backs per task before the clone leaves it to the person. */
export const CLONE_SEND_BACKS = 2;
/** Lines learned from the person's comments that are kept. */
const LEARNED_MAX = 40;
/** The diff given to the clone, at most. */
const DIFF_MAX = 60_000;

async function cloneRow(db: Kysely<Database>, userId: string) {
  return db.selectFrom('clones').selectAll().where('user_id', '=', userId).executeTakeFirst();
}

function toClone(
  row:
    | { mode: string; profile: string; learned: string; compared: number; agreed: number }
    | undefined,
): Clone {
  return {
    mode: (row?.mode ?? 'off') as CloneMode,
    profile: row?.profile ?? '',
    learned: row ? (JSON.parse(row.learned) as string[]) : [],
    compared: Number(row?.compared ?? 0),
    agreed: Number(row?.agreed ?? 0),
  };
}

/** Your own clone. */
export async function getClone(scope: Scope): Promise<Clone> {
  return toClone(scope.actor.id ? await cloneRow(scope.db, scope.actor.id) : undefined);
}

export async function updateClone(scope: Scope, input: CloneInput): Promise<Clone> {
  const me = scope.actor.id;
  if (!me) throw new Error('A person has a clone');
  const now = nowIso();
  const existing = await cloneRow(scope.db, me);
  const values = {
    ...(input.mode && { mode: input.mode }),
    ...(input.profile !== undefined && { profile: input.profile.trim() }),
    ...(input.learned && {
      learned: JSON.stringify(input.learned.map((l) => l.trim()).filter(Boolean)),
    }),
    updated_at: now,
  };
  if (existing) {
    await scope.db.updateTable('clones').set(values).where('user_id', '=', me).execute();
  } else {
    await scope.db
      .insertInto('clones')
      .values({ user_id: me, organization_id: scope.orgId, created_at: now, ...values })
      .execute();
  }
  if (input.mode && input.mode !== existing?.mode) {
    await audit(scope, 'clone.mode_changed', { type: 'user', id: me }, { mode: input.mode });
  }
  return getClone(scope);
}

/** Remembers a review comment of the person's, so the clone reviews more like them. */
async function learn(db: Kysely<Database>, userId: string, orgId: string, text: string) {
  const line = text.replace(/\s+/g, ' ').trim().slice(0, 400);
  if (line.length < 8) return;
  const row = await cloneRow(db, userId);
  if (!row || row.mode === 'off') return;
  const learned = JSON.parse(row.learned) as string[];
  if (learned.some((l) => similarNote(l, line))) return;
  await db
    .updateTable('clones')
    .set({
      learned: JSON.stringify([line, ...learned].slice(0, LEARNED_MAX)),
      updated_at: nowIso(),
    })
    .where('user_id', '=', userId)
    .where('organization_id', '=', orgId)
    .execute();
}

interface ReviewRow {
  id: string;
  task_id: string;
  attempt: number;
  user_id: string;
  status: string;
  verdict: string | null;
  reason: string;
  feedback: string;
  acted: number;
  human_verdict: string | null;
  agreed: number | null;
  created_at: string;
}

function toReview(r: ReviewRow): CloneReview {
  return {
    id: r.id,
    taskId: r.task_id,
    attempt: r.attempt,
    userId: r.user_id,
    status: r.status as CloneReview['status'],
    verdict: r.verdict as CloneVerdict | null,
    reason: r.reason,
    feedback: r.feedback,
    acted: Number(r.acted) === 1,
    humanVerdict: r.human_verdict as CloneVerdict | null,
    agreed: r.agreed === null ? null : Number(r.agreed) === 1,
    createdAt: r.created_at,
  };
}

/** The clone review of a task's latest attempt, if any (the reviewer's own clone). */
export async function latestCloneReview(scope: Scope, taskId: string): Promise<CloneReview | null> {
  const task = await getTask(scope, taskId);
  const row = await scope.db
    .selectFrom('clone_reviews')
    .selectAll()
    .where('organization_id', '=', scope.orgId)
    .where('task_id', '=', task.id)
    .orderBy('attempt', 'desc')
    .orderBy('created_at', 'desc')
    .executeTakeFirst();
  return row ? toReview(row) : null;
}

/** Who reviews a task's result: the person who asked for it (a goal's creator for its tasks). */
async function reviewerOf(db: Kysely<Database>, taskId: string) {
  return db
    .selectFrom('tasks')
    .leftJoin('goals', 'goals.id', 'tasks.goal_id')
    .select([
      'tasks.organization_id',
      'tasks.kind',
      'tasks.status',
      'tasks.created_by',
      'goals.created_by as goal_creator',
    ])
    .where('tasks.id', '=', taskId)
    .executeTakeFirst();
}

function cloneInstructions(): string {
  return `You are a reviewer's shadow clone in Worklyn. You review an AI agent's result the way this person would, using how they work and what they have asked for before. You only read: never change files.

Look at the task, its acceptance criteria, the agent's summary and the diff. Open files on this branch only when the diff isn't enough. Be brief: this is a first pass, not an essay.

Say "changes" only for a real problem the person would send back: a missed requirement or criterion, a bug, a broken rule of theirs, missing tests they expect, a question the agent left open that you can answer from their way of working. Otherwise say "accept".

End your answer with exactly one block:

\`\`\`worklyn-clone
{"verdict": "accept" | "changes", "reason": "one or two sentences for the person", "feedback": "for changes: what the agent should fix, as the person would write it; empty for accept"}
\`\`\``;
}

function cloneBrief(task: Task, clone: Clone, owner: string, diff: string): string {
  const learned = clone.learned
    .slice(0, 25)
    .map((l) => `- ${l}`)
    .join('\n');
  return [
    `## Whose clone you are\n\n${owner}. Review as they would.`,
    clone.profile && `## How ${owner} works (their words)\n\n${clone.profile}`,
    learned && `## What ${owner} asked for in past reviews\n\n${learned}`,
    `## The task\n\n**${task.title}**\n\n${task.description}`,
    task.acceptanceCriteria.length &&
      `## Acceptance criteria\n\n${task.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}`,
    task.latestExecution?.planOnly
      ? `## The agent's proposed plan (nothing is changed yet)\n\n${task.latestExecution.summary ?? ''}`
      : `## The agent's summary\n\n${task.latestExecution?.summary ?? '(none)'}`,
    diff && `## The diff\n\n\`\`\`diff\n${diff}\n\`\`\``,
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function diffText(scope: Scope, repos: ServerRepos | null, taskId: string): Promise<string> {
  if (!repos) return '';
  try {
    const d = await readTaskDiff(scope, repos, taskId);
    let out = '';
    for (const f of d.files) {
      const part = f.binary ? `# ${f.path}: binary file changed\n` : `${f.patch}\n`;
      if (out.length + part.length > DIFF_MAX) {
        out += `\n# … more files changed; open them on this branch if needed.\n`;
        break;
      }
      out += part;
    }
    return out.trim();
  } catch {
    return '';
  }
}

/**
 * A task is waiting for review: its asker's clone (if on) looks first. Nothing for tasks that
 * merge by themselves, or that already have a clone review for this attempt.
 */
export async function startCloneReview(
  db: Kysely<Database>,
  repos: ServerRepos | null,
  taskId: string,
): Promise<string | null> {
  const t = await reviewerOf(db, taskId);
  if (!t || t.kind !== 'work' || t.status !== 'review') return null;
  const owner = t.goal_creator ?? t.created_by;
  if (!owner) return null;
  const row = await cloneRow(db, owner);
  if (!row || row.mode === 'off') return null;
  const scope: Scope = { db, orgId: t.organization_id, actor: { type: 'user', id: owner } };
  const task = await getTask(scope, taskId).catch(() => null);
  const attempt = task?.latestExecution?.attempt;
  if (!task || !attempt) return null;
  const done = await db
    .selectFrom('clone_reviews')
    .select('id')
    .where('task_id', '=', taskId)
    .where('attempt', '=', attempt)
    .executeTakeFirst();
  if (done) return null;
  const person = await db
    .selectFrom('users')
    .select('name')
    .where('id', '=', owner)
    .executeTakeFirst();
  const name = person?.name ?? 'The reviewer';

  const run = await createTask(
    scope,
    {
      projectId: task.projectId,
      role: 'qa',
      title: `Clone review: ${task.title}`.slice(0, 120),
      description: cloneBrief(task, toClone(row), name, await diffText(scope, repos, taskId)),
      // A first pass on the fastest model (D107): the diff is in the prompt already.
      quick: true,
    },
    // Only on the person's own machines, with their AI account.
    { kind: 'chat', pinnedUserId: owner },
  );
  await db
    .insertInto('clone_reviews')
    .values({
      id: newId(),
      organization_id: t.organization_id,
      task_id: taskId,
      attempt,
      user_id: owner,
      run_task_id: run.id,
      created_at: nowIso(),
    })
    .execute();
  return run.id;
}

/** The instructions and the branch to read, for a clone's run (or null: not a clone run). */
export async function cloneRunFor(
  db: Kysely<Database>,
  runTaskId: string,
): Promise<{ instructions: string; branch: string | null; title: string } | null> {
  const row = await db
    .selectFrom('clone_reviews')
    .innerJoin('tasks', 'tasks.id', 'clone_reviews.task_id')
    .select(['tasks.branch', 'tasks.title'])
    .where('clone_reviews.run_task_id', '=', runTaskId)
    .executeTakeFirst();
  return row ? { instructions: cloneInstructions(), branch: row.branch, title: row.title } : null;
}

/** Reads the verdict block off the clone's answer. */
export function parseCloneAnswer(text: string) {
  const m = /```worklyn-clone\s*([\s\S]*?)```/.exec(text);
  if (!m) return null;
  try {
    const parsed = cloneAnswerSchema.safeParse(JSON.parse(m[1]!.trim()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The clone's run finished: keep its verdict, and in act mode send clear problems back to the
 * agent. Returns the reviewed task if it was sent back (to dispatch and publish).
 */
export async function onCloneRunSettled(
  db: Kysely<Database>,
  bus: LiveBus,
  runTaskId: string,
): Promise<{ orgId: string; taskId: string; sentBack: boolean } | null> {
  const review = await db
    .selectFrom('clone_reviews')
    .selectAll()
    .where('run_task_id', '=', runTaskId)
    .executeTakeFirst();
  if (!review || review.status !== 'running') return null;
  const run = await db
    .selectFrom('executions')
    .select(['status', 'summary'])
    .where('task_id', '=', runTaskId)
    .orderBy('attempt', 'desc')
    .executeTakeFirst();
  const answer = run?.status === 'succeeded' ? parseCloneAnswer(run.summary ?? '') : null;
  const scope: Scope = {
    db,
    orgId: review.organization_id,
    actor: { type: 'user', id: review.user_id },
  };
  const task = await getTask(scope, review.task_id).catch(() => null);
  // The person decided meanwhile, or a new attempt started: the verdict is only kept.
  const current = task?.status === 'review' && task.latestExecution?.attempt === review.attempt;
  if (!answer) {
    await db
      .updateTable('clone_reviews')
      .set({ status: 'failed' })
      .where('id', '=', review.id)
      .execute();
    bus.publish(review.organization_id, { type: 'task.updated', taskId: review.task_id });
    return null;
  }
  const clone = await cloneRow(db, review.user_id);
  let sentBack = false;
  if (current && task && answer.verdict === 'changes' && answer.feedback && clone?.mode === 'act') {
    const earlier = await db
      .selectFrom('clone_reviews')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('task_id', '=', review.task_id)
      .where('acted', '=', 1)
      .executeTakeFirstOrThrow();
    if (Number(earlier.n) < CLONE_SEND_BACKS) {
      await queueAttempt(scope, task.id, {
        feedback: `${answer.feedback}\n\n(Sent back by the reviewer's clone: Worklyn's first-pass review in their place.)`,
        planOnly: !!task.latestExecution?.planOnly,
      });
      await audit(
        scope,
        'clone.sent_back',
        { type: 'task', id: task.id },
        { reason: answer.reason },
      );
      sentBack = true;
    }
  }
  await db
    .updateTable('clone_reviews')
    .set({
      status: current ? 'done' : 'stale',
      verdict: answer.verdict,
      reason: answer.reason,
      feedback: answer.feedback,
      acted: sentBack ? 1 : 0,
    })
    .where('id', '=', review.id)
    .execute();
  if (current && task) {
    await notify(db, bus, {
      orgId: review.organization_id,
      userId: review.user_id,
      tone: answer.verdict === 'accept' ? 'success' : 'info',
      title: sentBack
        ? `Your clone sent back: ${task.title}`
        : answer.verdict === 'accept'
          ? `Your clone would accept: ${task.title}`
          : `Your clone would ask for changes: ${task.title}`,
      body: answer.reason,
      link: `/tasks/${task.id}`,
    });
  }
  bus.publish(review.organization_id, { type: 'task.updated', taskId: review.task_id });
  return { orgId: review.organization_id, taskId: review.task_id, sentBack };
}

/**
 * The person accepted or asked for changes: compare with their clone's verdict for this attempt,
 * and learn from what they wrote.
 */
export async function recordHumanVerdict(
  scope: Scope,
  taskId: string,
  verdict: CloneVerdict,
  comment?: string,
): Promise<void> {
  const me = scope.actor.id;
  if (scope.actor.type !== 'user' || !me) return;
  const [task] = await loadTasks(scope, { id: taskId });
  if (!task) return;
  const review = await scope.db
    .selectFrom('clone_reviews')
    .select(['id', 'verdict'])
    .where('organization_id', '=', scope.orgId)
    .where('task_id', '=', taskId)
    .where('user_id', '=', me)
    .where('human_verdict', 'is', null)
    .where('verdict', 'is not', null)
    .where('attempt', '=', task.latestExecution?.attempt ?? -1)
    .executeTakeFirst();
  if (review) {
    const agreed = review.verdict === verdict;
    await scope.db
      .updateTable('clone_reviews')
      .set({ human_verdict: verdict, agreed: agreed ? 1 : 0 })
      .where('id', '=', review.id)
      .execute();
    await scope.db
      .updateTable('clones')
      .set((eb) => ({
        compared: eb('compared', '+', 1),
        agreed: eb('agreed', '+', agreed ? 1 : 0),
      }))
      .where('user_id', '=', me)
      .execute();
  }
  if (verdict === 'changes' && comment) await learn(scope.db, me, scope.orgId, comment);
}
