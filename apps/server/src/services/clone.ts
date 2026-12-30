import { scopeOf } from './access.js';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  CLONE_SMALL,
  CLONE_TRUST,
  neededSecrets,
  cloneAnswerSchema,
  cloneReplySchema,
  type Clone,
  type CloneInput,
  type CloneMode,
  type CloneReview,
  type CloneVerdict,
  type Task,
} from '@worklyn/shared';
import { HttpError } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { foundProblems } from './goal-checks.js';
import { similarNote } from './memory.js';
import { notify } from './notifications.js';
import { readTaskDiff } from './task-files.js';
import { createTask, getTask, loadTasks, queueAttempt } from './tasks.js';

/**
 * Shadow clone (D185, D186). Each person may turn on a clone that does their part first, the
 * way they would: from what they wrote about how they work, their review comments and the
 * decisions they made in chat. It runs as a short read-only chat on their own machines, with
 * their AI account, on a fast model; what it needs comes in the prompt.
 *
 * It looks at a result waiting for them (accept, or what to send back), and answers a question
 * an agent asked them. Shadow: it only suggests, and each of the person's own decisions is
 * compared with it. Act: it sends clear problems back (twice at most per task), answers when
 * it's confident, and, once it has agreed with them often enough and they allow it, accepts
 * small results. It never ships, and never merges into the project's main branch.
 */

/** Automatic send-backs per task before the clone leaves it to the person. */
export const CLONE_SEND_BACKS = 2;
/** Questions per task it answers by itself, so an agent that keeps asking reaches its person. */
export const CLONE_ANSWERS = 3;
/** Lines learned from the person that are kept. */
const LEARNED_MAX = 60;
/** Lines learned that go into one prompt. */
const LEARNED_IN_PROMPT = 30;
/** The diff given to the clone, at most. */
const DIFF_MAX = 60_000;

async function cloneRow(db: Kysely<Database>, userId: string) {
  return db.selectFrom('clones').selectAll().where('user_id', '=', userId).executeTakeFirst();
}

/** Agreed with its person often enough to accept small results (D186). */
export function trusted(compared: number, agreed: number): boolean {
  return compared >= CLONE_TRUST.decisions && agreed / compared >= CLONE_TRUST.agreement;
}

function toClone(
  row:
    | {
        mode: string;
        profile: string;
        learned: string;
        compared: number;
        agreed: number;
        auto_accept: number;
      }
    | undefined,
): Clone {
  const compared = Number(row?.compared ?? 0);
  const agreed = Number(row?.agreed ?? 0);
  return {
    mode: (row?.mode ?? 'off') as CloneMode,
    profile: row?.profile ?? '',
    learned: row ? (JSON.parse(row.learned) as string[]) : [],
    compared,
    agreed,
    autoAccept: Number(row?.auto_accept ?? 0) === 1,
    canAutoAccept: trusted(compared, agreed),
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
  if (input.autoAccept && !trusted(existing?.compared ?? 0, existing?.agreed ?? 0)) {
    throw new HttpError(
      409,
      'not_yet',
      `Small accepts unlock once your clone has agreed with you on ${CLONE_TRUST.decisions} decisions, ${Math.round(CLONE_TRUST.agreement * 100)}% of the time`,
    );
  }
  const values = {
    ...(input.mode && { mode: input.mode }),
    ...(input.profile !== undefined && { profile: input.profile.trim() }),
    ...(input.learned && {
      learned: JSON.stringify(input.learned.map((l) => l.trim()).filter(Boolean)),
    }),
    ...(input.autoAccept !== undefined && { auto_accept: input.autoAccept ? 1 : 0 }),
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
  if (input.autoAccept !== undefined && input.autoAccept !== Boolean(existing?.auto_accept)) {
    await audit(scope, 'clone.auto_accept', { type: 'user', id: me }, { on: input.autoAccept });
  }
  return getClone(scope);
}

/**
 * Remembers something the person decided or asked for, so the clone works more like them. A
 * project's decision is tagged "[Project]" and only reaches that project's prompts.
 */
export async function learn(
  db: Kysely<Database>,
  userId: string,
  orgId: string,
  text: string,
  project?: string,
) {
  const said = text.replace(/\s+/g, ' ').trim().slice(0, 400);
  if (said.length < 8) return;
  const line = project ? `[${project}] ${said}` : said;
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

/** The decisions in a chat's brief (D183), one per bullet, for the clone to learn (D186). */
export function decisionsOf(brief: string): string[] {
  return brief
    .split('\n')
    .map((l) => /^\s*(?:[-*]|\d+[.)])\s+(.+)$/.exec(l)?.[1]?.trim())
    .filter((l): l is string => !!l && l.length >= 8)
    .slice(0, 8);
}

/** A goal was started from chat with its decisions: the person's clone learns them (D186). */
export async function learnFromBrief(scope: Scope, projectId: string, brief: string) {
  const me = scope.actor.id;
  if (scope.actor.type !== 'user' || !me || !brief.trim()) return;
  const project = await scope.db
    .selectFrom('projects')
    .select('name')
    .where('id', '=', projectId)
    .executeTakeFirst();
  for (const d of decisionsOf(brief).reverse()) {
    await learn(scope.db, me, scope.orgId, d, project?.name);
  }
}

interface ReviewRow {
  id: string;
  task_id: string;
  attempt: number;
  user_id: string;
  status: string;
  kind: string;
  question: string;
  confident: number;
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
    kind: r.kind === 'answer' ? 'answer' : 'review',
    question: r.question,
    confident: Number(r.confident) === 1,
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

/** The clone's latest look at a task (a review or an answer), if any. */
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

const READ_ONLY = 'You only read: never change files. Be brief.';

function reviewInstructions(): string {
  return `You are a reviewer's shadow clone in Worklyn. You review an AI agent's result the way this person would, using how they work, what they asked for before and what they decided. ${READ_ONLY}

Look at the task, its acceptance criteria, the agent's summary and the diff. Open files on this branch only when the diff isn't enough. This is a first pass, not an essay.

Say "changes" only for a real problem the person would send back: a missed requirement or criterion, a bug, a broken rule of theirs, missing tests they expect, a question the agent left open that you can answer from their way of working. Otherwise say "accept".

End your answer with exactly one block:

\`\`\`worklyn-clone
{"verdict": "accept" | "changes", "reason": "one or two sentences for the person", "feedback": "for changes: what the agent should fix, as the person would write it; empty for accept"}
\`\`\``;
}

function answerInstructions(): string {
  return `You are a person's shadow clone in Worklyn. An AI agent working for them stopped to ask a question. Answer it the way this person would, from how they work, what they asked for before and what they decided. ${READ_ONLY}

Prefer one of the offered options, word for word; write your own answer only if none fits. Set "confident" to true only when their way of working or a decision of theirs clearly settles it; if it's a matter of taste, a new direction or a risk, set it to false so the person answers.

End your answer with exactly one block:

\`\`\`worklyn-clone
{"answer": "the option or your answer", "confident": true | false, "reason": "one sentence for the person: why this answer"}
\`\`\``;
}

/** What the person taught it: general lines, and this project's decisions. */
function learnedFor(clone: Clone, project: string): string {
  const tag = `[${project}] `;
  return clone.learned
    .filter((l) => !l.startsWith('[') || l.startsWith(tag))
    .slice(0, LEARNED_IN_PROMPT)
    .map((l) => `- ${l.startsWith(tag) ? l.slice(tag.length) : l}`)
    .join('\n');
}

function aboutOwner(clone: Clone, owner: string, project: string, what: string): string[] {
  const learned = learnedFor(clone, project);
  return [
    `## Whose clone you are\n\n${owner}. ${what}`,
    clone.profile ? `## How ${owner} works (their words)\n\n${clone.profile}` : '',
    learned ? `## What ${owner} asked for and decided before\n\n${learned}` : '',
  ];
}

function reviewBrief(task: Task, clone: Clone, owner: string, diff: string): string {
  return [
    ...aboutOwner(clone, owner, task.projectName, 'Review as they would.'),
    `## The task\n\n**${task.title}**\n\n${task.description}`,
    task.acceptanceCriteria.length
      ? `## Acceptance criteria\n\n${task.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}`
      : '',
    task.latestExecution?.planOnly
      ? `## The agent's proposed plan (nothing is changed yet)\n\n${task.latestExecution.summary ?? ''}`
      : `## The agent's summary\n\n${task.latestExecution?.summary ?? '(none)'}`,
    diff ? `## The diff\n\n\`\`\`diff\n${diff}\n\`\`\`` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function answerBrief(
  task: Task,
  clone: Clone,
  owner: string,
  q: { question: string; options: string[]; context: string },
): string {
  return [
    ...aboutOwner(clone, owner, task.projectName, 'Answer as they would.'),
    `## The task\n\n**${task.title}**\n\n${task.description}`,
    q.context ? `## What the agent said\n\n${q.context}` : '',
    `## The agent's question\n\n${q.question}`,
    q.options.length ? `## Options\n\n${q.options.map((o) => `- ${o}`).join('\n')}` : '',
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

/** The person whose clone would act on a task, if their clone is on. */
async function ownerClone(db: Kysely<Database>, taskId: string) {
  const t = await reviewerOf(db, taskId);
  if (!t || t.kind !== 'work') return null;
  const owner = t.goal_creator ?? t.created_by;
  if (!owner) return null;
  const row = await cloneRow(db, owner);
  if (!row || row.mode === 'off') return null;
  const scope = await scopeOf(db, t.organization_id, owner);
  const task = await getTask(scope, taskId).catch(() => null);
  const attempt = task?.latestExecution?.attempt;
  if (!task || !attempt) return null;
  const person = await db
    .selectFrom('users')
    .select('name')
    .where('id', '=', owner)
    .executeTakeFirst();
  return { t, owner, row, scope, task, attempt, name: person?.name ?? 'The reviewer' };
}

async function startRun(
  o: NonNullable<Awaited<ReturnType<typeof ownerClone>>>,
  kind: 'review' | 'answer',
  description: string,
  question = '',
): Promise<string | null> {
  const done = await o.scope.db
    .selectFrom('clone_reviews')
    .select('id')
    .where('task_id', '=', o.task.id)
    .where('attempt', '=', o.attempt)
    .where('kind', '=', kind)
    .executeTakeFirst();
  if (done) return null;
  const run = await createTask(
    o.scope,
    {
      projectId: o.task.projectId,
      role: 'qa',
      title: `${kind === 'answer' ? 'Clone answer' : 'Clone review'}: ${o.task.title}`.slice(
        0,
        120,
      ),
      description,
      // A first pass on the fastest model (D107): what it needs is in the prompt already.
      quick: true,
    },
    // Only on the person's own machines, with their AI account.
    { kind: 'chat', pinnedUserId: o.owner },
  );
  await o.scope.db
    .insertInto('clone_reviews')
    .values({
      id: newId(),
      organization_id: o.t.organization_id,
      task_id: o.task.id,
      attempt: o.attempt,
      user_id: o.owner,
      run_task_id: run.id,
      kind,
      question,
      created_at: nowIso(),
    })
    .execute();
  return run.id;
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
  const o = await ownerClone(db, taskId);
  if (!o || o.t.status !== 'review') return null;
  // It waits for a key only the person has: nothing to review yet.
  if (neededSecrets(o.task.latestExecution?.summary).length) return null;
  // QA's findings or failing tests already say what is wrong (D261, D262): a person decides.
  if (foundProblems(o.task) || o.task.latestExecution?.tests?.ok === false) return null;
  return startRun(
    o,
    'review',
    reviewBrief(o.task, toClone(o.row), o.name, await diffText(o.scope, repos, taskId)),
  );
}

/** The question an agent is waiting on in its task's chat (D176), not yet answered. */
async function openQuestion(db: Kysely<Database>, taskId: string) {
  const msg = await db
    .selectFrom('messages')
    .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
    .select(['messages.id', 'messages.conversation_id', 'messages.proposal', 'messages.content'])
    .where('conversations.task_id', '=', taskId)
    .where('messages.role', '=', 'assistant')
    .where('messages.proposal', 'is not', null)
    .where('messages.proposal_result', 'is', null)
    .orderBy('messages.created_at', 'desc')
    .executeTakeFirst();
  if (!msg?.proposal) return null;
  const p = JSON.parse(msg.proposal) as {
    kind?: string;
    question?: string;
    options?: (string | { label?: string })[];
  };
  if (p.kind !== 'choices' || !p.question) return null;
  return {
    messageId: msg.id,
    conversationId: msg.conversation_id,
    question: p.question,
    options: (p.options ?? [])
      .map((o) => (typeof o === 'string' ? o : (o.label ?? '')))
      .filter(Boolean),
    context: msg.content,
  };
}

/** An agent asked its person a question (D176): their clone (if on) answers first (D186). */
export async function startCloneAnswer(db: Kysely<Database>, taskId: string) {
  const o = await ownerClone(db, taskId);
  if (!o) return null;
  const q = await openQuestion(db, taskId);
  if (!q) return null;
  return startRun(o, 'answer', answerBrief(o.task, toClone(o.row), o.name, q), q.question);
}

/** The instructions and the branch to read, for a clone's run (or null: not a clone run). */
export async function cloneRunFor(
  db: Kysely<Database>,
  runTaskId: string,
): Promise<{ instructions: string; branch: string | null; title: string } | null> {
  const row = await db
    .selectFrom('clone_reviews')
    .innerJoin('tasks', 'tasks.id', 'clone_reviews.task_id')
    .select(['tasks.branch', 'tasks.title', 'clone_reviews.kind'])
    .where('clone_reviews.run_task_id', '=', runTaskId)
    .executeTakeFirst();
  if (!row) return null;
  return {
    instructions: row.kind === 'answer' ? answerInstructions() : reviewInstructions(),
    branch: row.branch,
    title: row.title,
  };
}

function block(text: string): unknown {
  const m = /```worklyn-clone\s*([\s\S]*?)```/.exec(text);
  if (!m) return null;
  try {
    return JSON.parse(m[1]!.trim());
  } catch {
    return null;
  }
}

/** Reads the verdict block off the clone's review. */
export function parseCloneAnswer(text: string) {
  const parsed = cloneAnswerSchema.safeParse(block(text));
  return parsed.success ? parsed.data : null;
}

/** Reads the answer block off the clone's answer to a question (D186). */
export function parseCloneReply(text: string) {
  const parsed = cloneReplySchema.safeParse(block(text));
  return parsed.success ? parsed.data : null;
}

/** Small enough for a trusted clone to accept (D186): a quick task, or a few small changes. */
export function smallResult(task: Task): boolean {
  const e = task.latestExecution;
  if (!e || e.planOnly) return false;
  if (task.quick) return true;
  const lines = e.changes.reduce((n, c) => n + c.additions + c.deletions, 0);
  return e.changes.length <= CLONE_SMALL.files && lines <= CLONE_SMALL.lines;
}

export interface CloneDeps {
  /** Accepts a task as its person would (merges a goal task into its goal branch only). */
  accept?: (scope: Scope, taskId: string) => Promise<unknown>;
  /** Answers an agent's question in its task's chat, labelled as the clone's. */
  answer?: (
    scope: Scope,
    q: { conversationId: string; messageId: string },
    answer: string,
    by: string,
  ) => Promise<unknown>;
}

/**
 * The clone's run finished: keep what it said, and in act mode do its part. Returns the task it
 * looked at, and whether it acted (to dispatch and publish).
 */
export async function onCloneRunSettled(
  db: Kysely<Database>,
  bus: LiveBus,
  runTaskId: string,
  deps: CloneDeps = {},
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
  const text = run?.status === 'succeeded' ? (run.summary ?? '') : '';
  const scope = await scopeOf(db, review.organization_id, review.user_id);
  const task = await getTask(scope, review.task_id).catch(() => null);
  const clone = await cloneRow(db, review.user_id);
  const owner = await db
    .selectFrom('users')
    .select('name')
    .where('id', '=', review.user_id)
    .executeTakeFirst();
  const failed = async () => {
    await db
      .updateTable('clone_reviews')
      .set({ status: 'failed' })
      .where('id', '=', review.id)
      .execute();
    bus.publish(review.organization_id, { type: 'task.updated', taskId: review.task_id });
    return null;
  };

  if (review.kind === 'answer') {
    const reply = parseCloneReply(text);
    if (!reply) return failed();
    const q = await openQuestion(db, review.task_id);
    const current = !!task && !!q && task.latestExecution?.attempt === review.attempt;
    let acted = false;
    const answered = await db
      .selectFrom('clone_reviews')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('task_id', '=', review.task_id)
      .where('kind', '=', 'answer')
      .where('acted', '=', 1)
      .executeTakeFirstOrThrow();
    if (
      current &&
      task &&
      q &&
      reply.confident &&
      clone?.mode === 'act' &&
      deps.answer &&
      Number(answered.n) < CLONE_ANSWERS
    ) {
      await deps.answer(scope, q, reply.answer, owner?.name ?? 'The reviewer');
      await audit(scope, 'clone.answered', { type: 'task', id: task.id }, { answer: reply.answer });
      acted = true;
    }
    await db
      .updateTable('clone_reviews')
      .set({
        status: current ? 'done' : 'stale',
        feedback: reply.answer,
        reason: reply.reason,
        confident: reply.confident ? 1 : 0,
        acted: acted ? 1 : 0,
      })
      .where('id', '=', review.id)
      .execute();
    if (current && task) {
      await notify(db, bus, {
        orgId: review.organization_id,
        userId: review.user_id,
        tone: 'info',
        title: acted
          ? `Your clone answered: ${task.title}`
          : `Your clone would answer: ${task.title}`,
        body: `${review.question}\n→ ${reply.answer}`,
        link: `/tasks/${task.id}`,
      });
    }
    bus.publish(review.organization_id, { type: 'task.updated', taskId: review.task_id });
    return { orgId: review.organization_id, taskId: review.task_id, sentBack: acted };
  }

  const answer = parseCloneAnswer(text);
  if (!answer) return failed();
  // The person decided meanwhile, or a new attempt started: the verdict is only kept.
  const current = task?.status === 'review' && task.latestExecution?.attempt === review.attempt;
  let sentBack = false;
  let accepted = false;
  const acts = current && task && clone?.mode === 'act';
  if (acts && answer.verdict === 'changes' && answer.feedback) {
    const earlier = await db
      .selectFrom('clone_reviews')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('task_id', '=', review.task_id)
      .where('kind', '=', 'review')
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
  } else if (
    acts &&
    answer.verdict === 'accept' &&
    deps.accept &&
    Number(clone.auto_accept) === 1 &&
    trusted(clone.compared, clone.agreed) &&
    smallResult(task)
  ) {
    // Small accepts (D186): only a trusted clone, only small results, never shipping.
    await deps.accept(scope, task.id);
    await audit(scope, 'clone.accepted', { type: 'task', id: task.id }, { reason: answer.reason });
    accepted = true;
  }
  await db
    .updateTable('clone_reviews')
    .set({
      status: current ? 'done' : 'stale',
      verdict: answer.verdict,
      reason: answer.reason,
      feedback: answer.feedback,
      acted: sentBack || accepted ? 1 : 0,
    })
    .where('id', '=', review.id)
    .execute();
  if (current && task) {
    await notify(db, bus, {
      orgId: review.organization_id,
      userId: review.user_id,
      tone: answer.verdict === 'accept' ? 'success' : 'info',
      title: accepted
        ? `Your clone accepted: ${task.title}`
        : sentBack
          ? `Your clone sent back: ${task.title}`
          : answer.verdict === 'accept'
            ? `Your clone would accept: ${task.title}`
            : `Your clone would ask for changes: ${task.title}`,
      body: answer.reason,
      link: `/tasks/${task.id}`,
    });
  }
  bus.publish(review.organization_id, { type: 'task.updated', taskId: review.task_id });
  return { orgId: review.organization_id, taskId: review.task_id, sentBack: sentBack || accepted };
}

async function compared(scope: Scope, reviewId: string, me: string, agreed: boolean) {
  await scope.db
    .updateTable('clone_reviews')
    .set({ human_verdict: agreed ? 'accept' : 'changes', agreed: agreed ? 1 : 0 })
    .where('id', '=', reviewId)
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
    .where('kind', '=', 'review')
    .where('human_verdict', 'is', null)
    .where('verdict', 'is not', null)
    .where('attempt', '=', task.latestExecution?.attempt ?? -1)
    .executeTakeFirst();
  if (review) {
    await scope.db
      .updateTable('clone_reviews')
      .set({ human_verdict: verdict, agreed: review.verdict === verdict ? 1 : 0 })
      .where('id', '=', review.id)
      .execute();
    await scope.db
      .updateTable('clones')
      .set((eb) => ({
        compared: eb('compared', '+', 1),
        agreed: eb('agreed', '+', review.verdict === verdict ? 1 : 0),
      }))
      .where('user_id', '=', me)
      .execute();
  }
  if (verdict === 'changes' && comment) await learn(scope.db, me, scope.orgId, comment);
}

const same = (a: string, b: string) =>
  a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The person answered an agent's question themselves (D186): compare with their clone's answer,
 * and learn the decision for this project.
 */
export async function recordHumanAnswer(
  scope: Scope,
  taskId: string,
  question: string,
  answer: string,
): Promise<void> {
  const me = scope.actor.id;
  if (scope.actor.type !== 'user' || !me) return;
  const review = await scope.db
    .selectFrom('clone_reviews')
    .select(['id', 'feedback'])
    .where('organization_id', '=', scope.orgId)
    .where('task_id', '=', taskId)
    .where('user_id', '=', me)
    .where('kind', '=', 'answer')
    .where('status', '=', 'done')
    .where('human_verdict', 'is', null)
    .orderBy('created_at', 'desc')
    .executeTakeFirst();
  if (review) await compared(scope, review.id, me, same(review.feedback, answer));
  const project = await scope.db
    .selectFrom('tasks')
    .innerJoin('projects', 'projects.id', 'tasks.project_id')
    .select('projects.name')
    .where('tasks.id', '=', taskId)
    .executeTakeFirst();
  await learn(scope.db, me, scope.orgId, `${question} → ${answer}`, project?.name);
}

/** "Use this answer": the person takes their clone's suggested answer (D186). */
export async function cloneSuggestedAnswer(scope: Scope, taskId: string) {
  const review = await latestCloneReview(scope, taskId);
  if (!review || review.kind !== 'answer' || review.userId !== scope.actor.id || !review.feedback) {
    throw new HttpError(404, 'not_found', 'No answer from your clone to use');
  }
  const q = await openQuestion(scope.db, taskId);
  if (!q) throw new HttpError(409, 'invalid_state', 'This question was already answered');
  return { ...q, answer: review.feedback };
}
