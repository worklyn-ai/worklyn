import { idsIn } from './access.js';
import type { Kysely, Transaction } from 'kysely';
import type { Database, GoalRow } from '@worklyn/db';
import {
  extractPlanJson,
  goalStatusSchema,
  planSchema,
  validatePlan,
  type Goal,
  type GoalPage,
  type Plan,
  type PlanTask,
  type PlanVersion,
} from '@worklyn/shared';
import { HttpError, notFound } from '../http/errors.js';
import { listSpecialists, type Specialist } from './agents.js';
import { checkNewAssignee } from './assign.js';
import { assertFilesFit, attachmentsByIds, parseIds } from './attachments.js';
import { newBranch } from './branches.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { assertWorkProject } from './work-projects.js';
import { collectPeople } from './people.js';
import { postGoalResult } from './chat-results.js';
import { checkAgainNote } from './goal-checks.js';
import { tokensOfGoal } from './goal-limit.js';
import { getTask, loadTasks, newExecution } from './tasks.js';

/** How many invalid Manager outputs are repaired automatically before asking the human. */
const MAX_AUTO_REPAIRS = 1;

export interface GoalEffects {
  /** Tell the UI something changed. */
  publish: (orgId: string, goalId: string) => void;
  /** Ask the dispatcher to look for new work. */
  dispatch: () => void;
  /** A chat got a new message (D205). */
  chat: (orgId: string, conversationId: string) => void;
}

/* ---------- Manager prompt ---------- */

/** Custom agents (D73) the Manager may pick for a task, by "agent": "<slug>". */
function specialistsBlock(specialists: Specialist[]): string {
  if (specialists.length === 0) return '';
  const lines = specialists.map(
    (s) =>
      `  - "${s.slug}" (role "${s.role}"): ${s.name}${s.description ? ` — ${s.description}` : ''}`,
  );
  return `- Specialists: the team also has these custom agents. When a task fits one, add
  "agent": "<its key>" and use its role:
${lines.join('\n')}
`;
}

/** The planning prompt with this organization's specialists. */
async function planPrompt(
  db: Kysely<Database>,
  orgId: string,
  goal: { title: string; prompt: string; brief?: string },
  extra: { feedback?: string; invalid?: string[] } = {},
) {
  return buildPlanPrompt(goal, { ...extra, specialists: await listSpecialists(db, orgId) });
}

export function buildPlanPrompt(
  goal: { title: string; prompt: string; brief?: string },
  extra: { feedback?: string; invalid?: string[]; specialists?: Specialist[] } = {},
): string {
  let text = `Plan this goal for a team of AI software agents.

## Goal: ${goal.title}

${goal.prompt.trim()}
${goal.brief?.trim() ? `\n## Decisions already made\nAgreed before planning (D183). Plan within them; every task also gets them.\n\n${goal.brief.trim()}\n` : ''}
## How to plan
- First read the repository to learn its structure, stack and conventions.
- Split the goal into focused tasks (usually 2-8) that one agent can finish in one session.
- Roles: "architect" (design notes and interfaces only), "backend", "frontend",
  "qa" (runs tests and reviews; does not edit source files).
${specialistsBlock(extra.specialists ?? [])}- Use "dependsOn" when a task needs another task's code. Tasks without a dependency between
  them run in parallel, so avoid parallel tasks that edit the same files.
- Each description must be self-contained: an agent only sees its own task.
- Give each task concrete, checkable "acceptanceCriteria".
- Set "quick": true only for a small, low-risk change that needs little reasoning: a typo,
  copy or label text, a rename, a version bump, a small config change, a one-line fix.
  Leave it out for anything that designs, spans several files or needs care.

## Output
Finish with ONLY a JSON object in a \`\`\`json code block, exactly in this shape:
\`\`\`json
{
  "summary": "One paragraph explaining the approach",
  "tasks": [
    {
      "key": "api-1",
      "title": "Short imperative title",
      "role": "backend",
      "description": "What to do, where, and how to verify it",
      "acceptanceCriteria": ["Checkable outcome"],
      "dependsOn": [],
      "quick": false
    }
  ]
}
\`\`\`
Keys use lowercase letters, digits and hyphens. Do not modify any files.`;
  if (extra.feedback?.trim()) {
    text += `\n\n## Feedback on the previous plan (apply it)\n${extra.feedback.trim()}`;
  }
  if (extra.invalid?.length) {
    text += `\n\n## Your previous answer was invalid\nFix these problems and answer again with only the JSON:\n${extra.invalid.map((e) => `- ${e}`).join('\n')}`;
  }
  return text;
}

/* ---------- Reading ---------- */

async function latestPlan(db: Kysely<Database>, goalId: string): Promise<PlanVersion | null> {
  const row = await db
    .selectFrom('plans')
    .selectAll()
    .where('goal_id', '=', goalId)
    .orderBy('version', 'desc')
    .executeTakeFirst();
  if (!row) return null;
  return {
    id: row.id,
    version: row.version,
    status: row.status as PlanVersion['status'],
    plan: row.plan ? planSchema.parse(JSON.parse(row.plan)) : null,
    errors: JSON.parse(row.errors) as string[],
    createdAt: row.created_at,
  };
}

async function toDto(
  scope: Scope,
  row: GoalRow & {
    project_name: string;
    default_branch: string;
    push_policy: 'never' | 'ask' | 'auto';
  },
): Promise<Goal> {
  const tasks = await loadTasks(scope, { goalId: row.id, kind: 'work' });
  tasks.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    title: row.title,
    prompt: row.prompt,
    status: goalStatusSchema.parse(row.status),
    branch: row.branch,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    planTaskId: row.plan_task_id,
    plan: await latestPlan(scope.db, row.id),
    tasks,
    createdBy: row.created_by,
    people: await collectPeople(scope.db, scope.orgId, {
      askedBy: row.created_by,
      subjectIds: [row.id, ...tasks.map((t) => t.id)],
      taskIds: tasks.map((t) => t.id),
    }),
    progress: { merged: tasks.filter((t) => t.status === 'merged').length, total: tasks.length },
    defaultBranch: row.base_branch ?? row.default_branch,
    baseBranch: row.base_branch,
    pushPolicy: row.push_policy,
    autoMerge: row.auto_merge === 1,
    tokenLimit: row.token_limit === null ? null : Number(row.token_limit),
    tokensUsed: null,
    brief: row.brief,
    assigneeId: row.assignee_id,
    delivery: {
      shippedAt: row.shipped_at,
      shipSha: row.ship_sha,
      pushedAt: row.pushed_at,
      pushedRef: row.pushed_ref,
      prUrl: row.pr_url,
    },
  };
}

function goalQuery(scope: Scope) {
  const q = scope.db
    .selectFrom('goals')
    .innerJoin('projects', 'projects.id', 'goals.project_id')
    .selectAll('goals')
    .select(['projects.name as project_name', 'projects.default_branch', 'projects.push_policy'])
    .where('goals.organization_id', '=', scope.orgId);
  return scope.projects ? q.where('goals.project_id', 'in', idsIn(scope.projects)) : q;
}

/** A goal in a list (D258): its long texts and its tasks' results come with the goal itself. */
const inList = (g: Goal): Goal => ({
  ...g,
  prompt: '',
  brief: '',
  plan: null,
  tasks: g.tasks.map((t) => ({
    ...t,
    description: '',
    acceptanceCriteria: [],
    latestExecution: t.latestExecution && {
      ...t.latestExecution,
      summary: null,
      feedback: null,
      changes: [],
    },
  })),
});

export async function listGoals(scope: Scope): Promise<Goal[]> {
  const rows = await goalQuery(scope).orderBy('goals.updated_at', 'desc').limit(100).execute();
  const goals = await Promise.all(rows.map((r) => toDto(scope, r)));
  return goals.map((g) => ({ ...inList(g), tasks: [], people: [] }));
}

/** One page of goals with the total (D248): older ones never fall off the list. */
export async function pageGoals(
  scope: Scope,
  { projectId, limit, offset }: { projectId?: string; limit: number; offset: number },
): Promise<GoalPage> {
  const of = goalQuery(scope).$if(!!projectId, (q) => q.where('goals.project_id', '=', projectId!));
  const { total } = await of
    .clearSelect()
    .select((eb) => eb.fn.countAll<number>().as('total'))
    .executeTakeFirstOrThrow();
  const rows = await of
    .orderBy('goals.updated_at', 'desc')
    .orderBy('goals.id')
    .limit(limit)
    .offset(offset)
    .execute();
  const items = await Promise.all(rows.map((r) => toDto(scope, r)));
  return { items: items.map(inList), total: Number(total) };
}

export async function getGoal(scope: Scope, id: string): Promise<Goal> {
  const row = await goalQuery(scope).where('goals.id', '=', id).executeTakeFirst();
  if (!row) throw notFound('Goal');
  return { ...(await toDto(scope, row)), tokensUsed: await tokensOfGoal(scope.db, row.id) };
}

/* ---------- Creating & planning ---------- */

export async function createGoal(
  scope: Scope,
  input: {
    projectId: string;
    title: string;
    prompt: string;
    /** What was decided before it started (D183): every task reads it. */
    brief?: string;
    /** A plan already agreed (D183): the goal starts with it, without a Manager run. */
    plan?: Plan | null;
    /** Who runs its tasks (D183); null = the person creating it. */
    assigneeId?: string | null;
    /** Files for the Manager and every task (D213). */
    attachments?: string[];
    /** Checked before (D226); null = the project's default. */
    baseBranch?: string | null;
    /** Earlier work it goes on with (D228): that work's branch. */
    startBranch?: string | null;
  },
): Promise<Goal> {
  await checkNewAssignee(scope, input.assigneeId, input.projectId);
  if (input.plan) {
    const checked = validatePlan(input.plan);
    // A plan that doesn't hold together goes to the Manager instead, with the brief.
    if (checked.ok) return startAgreedGoal(scope, input, checked.plan);
  }
  await assertWorkProject(scope, input.projectId);
  const project = await scope.db
    .selectFrom('projects')
    .select('id')
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', input.projectId)
    .executeTakeFirst();
  if (!project) {
    throw new HttpError(400, 'validation_error', 'Unknown project', [
      { path: 'projectId', message: 'Unknown project' },
    ]);
  }
  const goalId = newId();
  const planTaskId = newId();
  const now = nowIso();
  const branch = await newBranch(scope.db, 'goal', goalId, input.assigneeId ?? scope.actor.id);
  const prompt = await planPrompt(scope.db, scope.orgId, input);
  await scope.db.transaction().execute(async (trx) => {
    await trx
      .insertInto('goals')
      .values({
        id: goalId,
        organization_id: scope.orgId,
        project_id: input.projectId,
        title: input.title,
        prompt: input.prompt,
        status: 'planning',
        branch,
        error: null,
        plan_task_id: planTaskId,
        created_by: scope.actor.id,
        created_at: now,
        updated_at: now,
        brief: input.brief ?? '',
        assignee_id: input.assigneeId ?? null,
        base_branch: input.baseBranch ?? null,
        start_branch: input.startBranch ?? null,
      })
      .execute();
    // The Manager's planning run is an ordinary (read-only) task, so it streams live too.
    await trx
      .insertInto('tasks')
      .values({
        id: planTaskId,
        organization_id: scope.orgId,
        project_id: input.projectId,
        role: 'manager',
        title: `Plan: ${input.title}`,
        description: prompt,
        status: 'ready',
        branch: `worklyn/plan-${goalId.slice(0, 8)}`,
        attachments: input.attachments?.length ? JSON.stringify(input.attachments) : null,
        created_by: scope.actor.id,
        created_at: now,
        updated_at: now,
        goal_id: goalId,
        kind: 'plan',
        task_key: null,
        depends_on: '[]',
        acceptance_criteria: '[]',
        flow_task_id: null,
        flow_post_id: null,
        flow_status: null,
        flow_error: null,
        flow_commented_attempt: null,
      })
      .execute();
    await trx
      .insertInto('executions')
      .values(newExecution(scope.orgId, planTaskId, 1))
      .execute();
  });
  await audit(scope, 'goal.created', { type: 'goal', id: goalId }, { title: input.title });
  return getGoal(scope, goalId);
}

/**
 * A goal whose plan was agreed in chat (D183): it starts running at once, with that plan
 * approved by the person who confirmed it and finished tasks merging by themselves. No Manager
 * run plans it again, so the decisions aren't paid for twice.
 */
async function startAgreedGoal(
  scope: Scope,
  input: {
    projectId: string;
    title: string;
    prompt: string;
    brief?: string;
    assigneeId?: string | null;
    baseBranch?: string | null;
    startBranch?: string | null;
  },
  plan: Plan,
): Promise<Goal> {
  await assertWorkProject(scope, input.projectId);
  const goalId = newId();
  const now = nowIso();
  const branch = await newBranch(scope.db, 'goal', goalId, input.assigneeId ?? scope.actor.id);
  const bySlug = new Map((await listSpecialists(scope.db, scope.orgId)).map((a) => [a.slug, a]));
  // Which AI runs a task is a person's choice (D102), never the chat's.
  for (const t of plan.tasks) delete t.ai;
  await scope.db.transaction().execute(async (trx) => {
    await trx
      .insertInto('goals')
      .values({
        id: goalId,
        organization_id: scope.orgId,
        project_id: input.projectId,
        title: input.title,
        prompt: input.prompt,
        status: 'running',
        branch,
        error: null,
        plan_task_id: null,
        created_by: scope.actor.id,
        created_at: now,
        updated_at: now,
        auto_merge: 1,
        brief: input.brief ?? '',
        assignee_id: input.assigneeId ?? null,
        base_branch: input.baseBranch ?? null,
        start_branch: input.startBranch ?? null,
      })
      .execute();
    await trx
      .insertInto('plans')
      .values({
        id: newId(),
        goal_id: goalId,
        version: 1,
        status: 'approved',
        plan: JSON.stringify(plan),
        errors: '[]',
        created_by: scope.actor.id,
        created_at: now,
      })
      .execute();
    const goal = { id: goalId, projectId: input.projectId };
    for (const t of plan.tasks) {
      await insertGoalTask(trx, scope, goal, t, t.agent ? bySlug.get(t.agent) : undefined, {
        ready: t.dependsOn.length === 0,
        now,
      });
    }
  });
  await audit(
    scope,
    'goal.created',
    { type: 'goal', id: goalId },
    { title: input.title, agreedPlan: true, tasks: plan.tasks.length },
  );
  return getGoal(scope, goalId);
}

async function nextPlanVersion(db: Kysely<Database> | Transaction<Database>, goalId: string) {
  const row = await db
    .selectFrom('plans')
    .select((eb) => eb.fn.max('version').as('v'))
    .where('goal_id', '=', goalId)
    .executeTakeFirst();
  return Number(row?.v ?? 0) + 1;
}

/** Re-run the Manager with a new prompt (repair or human feedback). */
async function rerunPlanning(db: Kysely<Database>, goal: GoalRow, description: string) {
  const planTaskId = goal.plan_task_id;
  if (!planTaskId) throw new Error('Goal has no planning task');
  const last = await db
    .selectFrom('executions')
    .select((eb) => eb.fn.max('attempt').as('a'))
    .where('task_id', '=', planTaskId)
    .executeTakeFirst();
  const now = nowIso();
  await db.transaction().execute(async (trx) => {
    await trx
      .updateTable('tasks')
      .set({ description, status: 'ready', updated_at: now })
      .where('id', '=', planTaskId)
      .execute();
    await trx
      .insertInto('executions')
      .values(newExecution(goal.organization_id, planTaskId, Number(last?.a ?? 0) + 1))
      .execute();
    await trx
      .updateTable('goals')
      .set({ status: 'planning', error: null, updated_at: now })
      .where('id', '=', goal.id)
      .execute();
  });
}

/**
 * Called whenever any task reaches a terminal execution state. For the Manager's planning
 * task: parse and validate the plan, auto-repair once, or surface the failure.
 */
export async function handleTaskSettled(db: Kysely<Database>, fx: GoalEffects, taskId: string) {
  const task = await db.selectFrom('tasks').selectAll().where('id', '=', taskId).executeTakeFirst();
  if (!task || task.kind !== 'plan' || !task.goal_id) return;
  const goal = await db
    .selectFrom('goals')
    .selectAll()
    .where('id', '=', task.goal_id)
    .executeTakeFirst();
  if (!goal || goal.status !== 'planning') return;
  const execution = await db
    .selectFrom('executions')
    .selectAll()
    .where('task_id', '=', taskId)
    .orderBy('attempt', 'desc')
    .executeTakeFirst();
  if (!execution) return;
  const now = nowIso();

  if (execution.status !== 'succeeded') {
    const reason =
      execution.status === 'cancelled'
        ? 'Planning was cancelled'
        : `The Manager could not finish planning: ${execution.exit_reason ?? execution.status}`;
    await db
      .updateTable('goals')
      .set({ status: 'planning_failed', error: reason, updated_at: now })
      .where('id', '=', goal.id)
      .execute();
    fx.publish(goal.organization_id, goal.id);
    return;
  }

  let result: ReturnType<typeof validatePlan>;
  try {
    result = validatePlan(extractPlanJson(execution.summary ?? ''));
  } catch (err) {
    result = { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
  }

  const version = await nextPlanVersion(db, goal.id);
  if (result.ok) {
    // Which AI runs a task is a person's choice (D102), never the Manager's.
    for (const t of result.plan.tasks) delete t.ai;
    await db.transaction().execute(async (trx) => {
      await trx
        .updateTable('plans')
        .set({ status: 'superseded' })
        .where('goal_id', '=', goal.id)
        .where('status', '=', 'proposed')
        .execute();
      await trx
        .insertInto('plans')
        .values({
          id: newId(),
          goal_id: goal.id,
          version,
          status: 'proposed',
          plan: JSON.stringify(result.plan),
          errors: '[]',
          created_by: null,
          created_at: now,
        })
        .execute();
      await trx
        .updateTable('goals')
        .set({ status: 'awaiting_approval', error: null, updated_at: now })
        .where('id', '=', goal.id)
        .execute();
      await trx
        .updateTable('tasks')
        .set({ status: 'accepted', updated_at: now })
        .where('id', '=', taskId)
        .execute();
    });
    fx.publish(goal.organization_id, goal.id);
    return;
  }

  await db
    .insertInto('plans')
    .values({
      id: newId(),
      goal_id: goal.id,
      version,
      status: 'invalid',
      plan: null,
      errors: JSON.stringify(result.errors),
      created_by: null,
      created_at: now,
    })
    .execute();

  // Count consecutive invalid versions to cap automatic repairs.
  const recent = await db
    .selectFrom('plans')
    .select('status')
    .where('goal_id', '=', goal.id)
    .orderBy('version', 'desc')
    .limit(MAX_AUTO_REPAIRS + 1)
    .execute();
  const invalidStreak = recent.findIndex((p) => p.status !== 'invalid');
  const streak = invalidStreak === -1 ? recent.length : invalidStreak;

  if (streak <= MAX_AUTO_REPAIRS) {
    await rerunPlanning(
      db,
      goal,
      await planPrompt(db, goal.organization_id, goal, { invalid: result.errors }),
    );
    fx.publish(goal.organization_id, goal.id);
    fx.dispatch();
  } else {
    await db
      .updateTable('goals')
      .set({
        status: 'planning_failed',
        error: `The Manager's plan was invalid: ${result.errors.slice(0, 3).join('; ')}`,
        updated_at: now,
      })
      .where('id', '=', goal.id)
      .execute();
    fx.publish(goal.organization_id, goal.id);
  }
}

export async function regeneratePlan(
  scope: Scope,
  fx: GoalEffects,
  goalId: string,
  feedback: string,
) {
  const goal = await scope.db
    .selectFrom('goals')
    .selectAll()
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', goalId)
    .executeTakeFirst();
  if (!goal) throw notFound('Goal');
  if (goal.status !== 'awaiting_approval' && goal.status !== 'planning_failed') {
    throw new HttpError(409, 'invalid_state', 'Only a proposed or failed plan can be regenerated');
  }
  await scope.db
    .updateTable('plans')
    .set({ status: 'superseded' })
    .where('goal_id', '=', goalId)
    .where('status', '=', 'proposed')
    .execute();
  await rerunPlanning(scope.db, goal, await planPrompt(scope.db, scope.orgId, goal, { feedback }));
  await audit(scope, 'goal.plan_regenerated', { type: 'goal', id: goalId }, { feedback });
  fx.publish(scope.orgId, goalId);
  fx.dispatch();
  return getGoal(scope, goalId);
}

/* ---------- Approval & execution ---------- */

/** Human approves the plan (optionally edited). Creates the tasks; roots start immediately. */
export async function approvePlan(
  scope: Scope,
  fx: GoalEffects,
  goalId: string,
  edited?: Plan,
  autoMerge?: boolean,
) {
  const goal = await getGoal(scope, goalId);
  if (goal.status !== 'awaiting_approval' || goal.plan?.status !== 'proposed' || !goal.plan.plan) {
    throw new HttpError(409, 'invalid_state', 'There is no proposed plan to approve');
  }
  let plan = goal.plan.plan;
  if (edited) {
    const result = validatePlan(edited);
    if (!result.ok) {
      throw new HttpError(
        400,
        'validation_error',
        'The edited plan is invalid',
        result.errors.map((message) => ({ path: 'plan', message })),
      );
    }
    plan = result.plan;
  }

  const now = nowIso();
  const bySlug = new Map((await listSpecialists(scope.db, scope.orgId)).map((a) => [a.slug, a]));
  await scope.db.transaction().execute(async (trx) => {
    if (edited) {
      await trx
        .updateTable('plans')
        .set({ status: 'superseded' })
        .where('id', '=', goal.plan!.id)
        .execute();
      await trx
        .insertInto('plans')
        .values({
          id: newId(),
          goal_id: goalId,
          version: await nextPlanVersion(trx, goalId),
          status: 'approved',
          plan: JSON.stringify(plan),
          errors: '[]',
          created_by: scope.actor.id,
          created_at: now,
        })
        .execute();
    } else {
      await trx
        .updateTable('plans')
        .set({ status: 'approved' })
        .where('id', '=', goal.plan!.id)
        .execute();
    }

    for (const t of plan.tasks) {
      await insertGoalTask(trx, scope, goal, t, t.agent ? bySlug.get(t.agent) : undefined, {
        ready: t.dependsOn.length === 0,
        now,
      });
    }
    await trx
      .updateTable('goals')
      .set({
        status: 'running',
        ...(autoMerge !== undefined && { auto_merge: autoMerge ? 1 : 0 }),
        updated_at: now,
      })
      .where('id', '=', goalId)
      .execute();
  });
  await audit(
    scope,
    'goal.plan_approved',
    { type: 'goal', id: goalId },
    {
      edited: Boolean(edited),
      tasks: plan.tasks.length,
    },
  );
  fx.publish(scope.orgId, goalId);
  fx.dispatch();
  return getGoal(scope, goalId);
}

/** Creates one of a goal's tasks; a ready one gets its first run queued. */
export async function insertGoalTask(
  trx: Transaction<Database>,
  scope: Scope,
  goal: Pick<Goal, 'id' | 'projectId'>,
  t: PlanTask,
  specialist: Specialist | undefined,
  {
    ready,
    now,
    attachments = [],
    syncBranch,
    fixes,
  }: {
    ready: boolean;
    now: string;
    attachments?: string[];
    syncBranch?: string;
    /** The check whose findings it repairs (D261): Worklyn may add it, so it is for its person. */
    fixes?: { taskId: string; createdBy: string | null };
  },
): Promise<string> {
  const id = newId();
  // Named after who runs the goal's work now (D213), as its machines are picked (D183). Files
  // given with the goal (on its planning run) go to every task.
  const owner = await trx
    .selectFrom('goals')
    .leftJoin('tasks as plan_task', 'plan_task.id', 'goals.plan_task_id')
    .select(['goals.assignee_id', 'goals.created_by', 'plan_task.attachments'])
    .where('goals.id', '=', goal.id)
    .executeTakeFirst();
  const branch = await newBranch(
    trx,
    'task',
    id,
    owner?.assignee_id ?? owner?.created_by ?? scope.actor.id,
  );
  const files = [...new Set([...parseIds(owner?.attachments ?? null), ...attachments])];
  if (attachments.length) assertFilesFit(await attachmentsByIds(trx, scope.orgId, files));
  await trx
    .insertInto('tasks')
    .values({
      id,
      organization_id: scope.orgId,
      project_id: goal.projectId,
      role: specialist?.role ?? t.role,
      agent_id: specialist?.id ?? null,
      engine: t.ai?.engine ?? null,
      model: t.ai?.engine ? t.ai.model : null,
      quick: t.quick ? 1 : 0,
      title: t.title,
      description: t.description,
      status: ready ? 'ready' : 'pending',
      branch,
      attachments: files.length ? JSON.stringify(files) : null,
      created_by: scope.actor.id ?? fixes?.createdBy ?? null,
      created_at: now,
      updated_at: now,
      goal_id: goal.id,
      kind: 'work',
      task_key: t.key,
      ...(fixes && { fixes_task_id: fixes.taskId }),
      depends_on: JSON.stringify(t.dependsOn),
      acceptance_criteria: JSON.stringify(t.acceptanceCriteria),
      flow_task_id: null,
      flow_post_id: null,
      flow_status: null,
      flow_error: null,
      flow_commented_attempt: null,
    })
    .execute();
  if (ready)
    await trx
      .insertInto('executions')
      .values(newExecution(scope.orgId, id, 1, { ...(syncBranch && { syncBranch }) }))
      .execute();
  return id;
}

/**
 * After a task merges into the goal branch: start tasks whose dependencies are all merged,
 * and complete the goal when every task is merged.
 */
/**
 * The run of a task that waited for others: its first, or the next one of a check whose findings
 * were repaired (D261), with those repairs in its branch.
 */
export async function queueWaiting(
  trx: Transaction<Database>,
  orgId: string,
  taskId: string,
  goalBranch: string,
): Promise<void> {
  const last = await trx
    .selectFrom('executions')
    .select(['attempt', 'summary', 'status'])
    .where('task_id', '=', taskId)
    .orderBy('attempt', 'desc')
    .executeTakeFirst();
  // Two tasks that finish at once both see it waiting: one run is enough.
  if (last && ['queued', 'leased', 'running'].includes(last.status)) return;
  await trx
    .insertInto('executions')
    .values(
      last
        ? newExecution(orgId, taskId, last.attempt + 1, {
            feedback: checkAgainNote(last.summary),
            syncBranch: goalBranch,
          })
        : newExecution(orgId, taskId, 1),
    )
    .execute();
}

export async function advanceGoal(scope: Scope, fx: GoalEffects, goalId: string) {
  const goal = await scope.db
    .selectFrom('goals')
    .select('branch')
    .where('id', '=', goalId)
    .executeTakeFirst();
  if (!goal) return;
  const tasks = await scope.db
    .selectFrom('tasks')
    .select(['id', 'task_key', 'status', 'depends_on'])
    .where('goal_id', '=', goalId)
    .where('kind', '=', 'work')
    .execute();
  const merged = new Set(tasks.filter((t) => t.status === 'merged').map((t) => t.task_key));
  const now = nowIso();
  for (const t of tasks) {
    if (t.status !== 'pending') continue;
    const deps = JSON.parse(t.depends_on) as string[];
    if (deps.every((d) => merged.has(d))) {
      await scope.db.transaction().execute(async (trx) => {
        await trx
          .updateTable('tasks')
          .set({ status: 'ready', updated_at: now })
          .where('id', '=', t.id)
          .execute();
        await queueWaiting(trx, scope.orgId, t.id, goal.branch);
      });
    }
  }
  if (tasks.length > 0 && tasks.every((t) => t.status === 'merged')) {
    const done = await scope.db
      .updateTable('goals')
      .set({ status: 'completed', updated_at: now })
      .where('id', '=', goalId)
      .where('status', '!=', 'completed')
      .executeTakeFirst();
    if (Number(done.numUpdatedRows) > 0) {
      await audit(scope, 'goal.completed', { type: 'goal', id: goalId });
      const chat = await postGoalResult(scope.db, goalId).catch(() => null);
      if (chat) fx.chat(scope.orgId, chat);
    }
  }
  fx.publish(scope.orgId, goalId);
  fx.dispatch();
}

export { getTask };
