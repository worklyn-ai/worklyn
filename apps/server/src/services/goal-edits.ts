import { planLevels, type Goal, type PlanTask, type Task } from '@worklyn/shared';
import { HttpError, notFound } from '../http/errors.js';
import { listSpecialists, type Specialist } from './agents.js';
import { attachedNote, attachmentsByIds } from './attachments.js';
import { audit, nowIso, type Scope } from './context.js';
import { removeTasks, type CancelExecution } from './deletion.js';
import { advanceGoal, getGoal, insertGoalTask, queueWaiting, type GoalEffects } from './goals.js';
import { findingsOf, foundProblems, whoRepairs } from './goal-checks.js';
import { getTask } from './tasks.js';

/*
 * Changing a goal while it runs (D102, D129): add a task, change one that has not
 * started, remove one (unless its code is merged), switch auto-merge. Work that started or
 * finished is never rewritten, so what
 * the goal shows is what happened.
 */

const MAX_GOAL_TASKS = 40;

/** Not run yet: waiting on others, or queued and not picked up by a machine. */
export function isUnstarted(t: Task): boolean {
  if (t.status === 'pending') return true;
  const e = t.latestExecution;
  return t.status === 'ready' && !!e && e.status === 'queued' && e.attempt === 1;
}

async function editableGoal(scope: Scope, goalId: string): Promise<Goal> {
  const goal = await getGoal(scope, goalId);
  if (goal.status !== 'running' && goal.status !== 'completed') {
    throw new HttpError(
      409,
      'invalid_state',
      goal.status === 'shipped'
        ? 'This goal is shipped. Start a new goal for more work.'
        : 'Tasks can be added or changed once the plan is approved.',
    );
  }
  return goal;
}

function unstartedTask(goal: Goal, taskId: string): Task {
  const task = goal.tasks.find((t) => t.id === taskId);
  if (!task) throw notFound('Task');
  if (!isUnstarted(task)) {
    throw new HttpError(
      409,
      'invalid_state',
      'This task has already started. You can still change its AI, retry or cancel it.',
    );
  }
  return task;
}

/** Each dependency is another task of the goal, and nothing waits on itself in a loop. */
function checkDependencies(goal: Goal, key: string, dependsOn: string[]) {
  const keys = new Set(goal.tasks.map((t) => t.key));
  for (const d of dependsOn) {
    if (d === key) throw new HttpError(400, 'validation_error', 'A task cannot wait for itself');
    if (!keys.has(d)) throw new HttpError(400, 'validation_error', `There is no task "${d}"`);
  }
  const graph = [
    ...goal.tasks
      .filter((t) => t.key !== key)
      .map((t) => ({ key: t.key!, dependsOn: t.dependsOn })),
    { key, dependsOn },
  ];
  if (!planLevels(graph)) {
    throw new HttpError(
      400,
      'validation_error',
      'That would make tasks wait for each other in a loop',
    );
  }
}

async function specialistFor(scope: Scope, slug: string | null | undefined) {
  if (!slug) return undefined;
  const found = (await listSpecialists(scope.db, scope.orgId)).find((a) => a.slug === slug);
  if (!found) throw new HttpError(400, 'validation_error', `There is no agent "${slug}"`);
  return found;
}

const mergedKeys = (goal: Goal) =>
  new Set(goal.tasks.filter((t) => t.status === 'merged').map((t) => t.key));

/** Takes back a queued first run before a machine picks it up; false if one already did. */
async function withdrawQueuedRun(scope: Scope, task: Task): Promise<boolean> {
  const e = task.latestExecution;
  if (!e) return true;
  const res = await scope.db
    .deleteFrom('executions')
    .where('id', '=', e.id)
    .where('status', '=', 'queued')
    .executeTakeFirst();
  return Number(res.numDeletedRows) === 1;
}

const justStarted = () =>
  new HttpError(409, 'invalid_state', 'This task just started on a machine, so it stays as it is.');

export async function addGoalTask(
  scope: Scope,
  fx: GoalEffects,
  goalId: string,
  input: PlanTask,
  /** Files that show the problem (D213). */
  attachmentIds: string[] = [],
): Promise<Goal> {
  const files = await attachmentsByIds(scope.db, scope.orgId, attachmentIds);
  if (files.length !== new Set(attachmentIds).size) throw notFound('Attachment');
  input = {
    ...input,
    description: input.description + attachedNote(files.map((f) => f.name)),
  };
  const goal = await editableGoal(scope, goalId);
  if (goal.tasks.length >= MAX_GOAL_TASKS) {
    throw new HttpError(409, 'limit', `A goal can have at most ${MAX_GOAL_TASKS} tasks`);
  }
  if (goal.tasks.some((t) => t.key === input.key)) {
    throw new HttpError(409, 'conflict', `There is already a task "${input.key}"`);
  }
  checkDependencies(goal, input.key, input.dependsOn);
  const specialist = await specialistFor(scope, input.agent);
  const merged = mergedKeys(goal);
  const now = nowIso();
  await scope.db.transaction().execute(async (trx) => {
    await insertGoalTask(trx, scope, goal, input, specialist, {
      ready: input.dependsOn.every((d) => merged.has(d)),
      now,
      attachments: attachmentIds,
    });
    if (goal.status === 'completed') {
      await trx
        .updateTable('goals')
        .set({ status: 'running', updated_at: now })
        .where('id', '=', goalId)
        .execute();
    }
  });
  await audit(scope, 'goal.task_added', { type: 'goal', id: goalId }, { key: input.key });
  fx.publish(scope.orgId, goalId);
  fx.dispatch();
  return getGoal(scope, goalId);
}

/**
 * The branch a finished goal goes into changed in the same places (D249): an agent brings that
 * branch into the goal and settles it there. The branch itself is not touched, and the result
 * is reviewed like any task before the goal can be merged.
 */
export async function resolveGoalConflicts(
  scope: Scope,
  fx: GoalEffects,
  goalId: string,
  files: string[],
): Promise<Goal> {
  const goal = await getGoal(scope, goalId);
  const into = goal.defaultBranch;
  const taken = new Set(goal.tasks.map((t) => t.key));
  let n = 1;
  while (taken.has(`sync-${n}`)) n += 1;
  // Whoever wrote the goal's code settles it.
  const wrote = goal.tasks.findLast((t) => t.role === 'frontend' || t.role === 'backend');
  const task: PlanTask = {
    key: `sync-${n}`,
    title: `Bring in ${into}`.slice(0, 120),
    role: wrote?.role === 'frontend' ? 'frontend' : 'backend',
    description: [
      `${into} changed while this goal was being built, in the same places as this goal. It is merged into your branch: settle the conflicts so the goal keeps what it built and ${into} keeps what it got.`,
      files.length && `Files that conflict:\n${files.map((f) => `- ${f}`).join('\n')}`,
      "Change nothing else. When both sides can't be kept, keep the one that is safest and say so in your result.",
    ]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 8000),
    acceptanceCriteria: ['No conflict is left', 'What both sides built still works'],
    dependsOn: [],
  };
  const now = nowIso();
  await scope.db.transaction().execute(async (trx) => {
    // Only one press counts: the goal leaves "completed" in the same step.
    const res = await trx
      .updateTable('goals')
      .set({ status: 'running', updated_at: now })
      .where('id', '=', goalId)
      .where('organization_id', '=', scope.orgId)
      .where('status', '=', 'completed')
      .executeTakeFirst();
    if (Number(res.numUpdatedRows) !== 1) {
      throw new HttpError(409, 'invalid_state', 'This goal is not waiting to be merged');
    }
    await insertGoalTask(trx, scope, goal, task, undefined, { ready: true, now, syncBranch: into });
  });
  await audit(scope, 'goal.conflicts_handed_over', { type: 'goal', id: goalId }, { into, files });
  fx.publish(scope.orgId, goalId);
  fx.dispatch();
  return getGoal(scope, goalId);
}

/**
 * Turns a check's findings into a task for a developer, and lets the check wait for it. Used by
 * Worklyn (auto-merge goals) and by the button on the task.
 */
export async function repairFindings(scope: Scope, fx: GoalEffects, taskId: string): Promise<Goal> {
  const check = await getTask(scope, taskId);
  if (!foundProblems(check) || check.status !== 'review') {
    throw new HttpError(409, 'invalid_state', 'This task has no findings to repair');
  }
  const goal = await getGoal(scope, check.goalId!);
  if (goal.status !== 'running') {
    throw new HttpError(409, 'invalid_state', 'This goal is not running');
  }
  if (goal.tasks.length >= MAX_GOAL_TASKS) {
    throw new HttpError(409, 'limit', `A goal can have at most ${MAX_GOAL_TASKS} tasks`);
  }
  const findings = findingsOf(check.latestExecution?.summary);
  const by = whoRepairs(goal, findings);
  const specialist = by?.agentId
    ? (await listSpecialists(scope.db, scope.orgId)).find((a) => a.id === by.agentId)
    : undefined;
  const taken = new Set(goal.tasks.map((t) => t.key));
  let n = 1;
  while (taken.has(`fix-${n}`)) n += 1;
  const key = `fix-${n}`;
  const task: PlanTask = {
    key,
    title: `Repair what “${check.title}” found`.slice(0, 120),
    role: by?.role === 'frontend' ? 'frontend' : 'backend',
    description: `The work of this goal was checked, and these problems were found. Repair each one, on top of what is there, and keep the rest as it is.

${findings}

If one of them is not a real problem, leave it and say why in your summary: the check runs again and reads it.`,
    acceptanceCriteria: ['Every problem in the list is solved', 'What worked before still works'],
    dependsOn: check.dependsOn,
    ...(by?.ai.engine && { ai: by.ai }),
  };
  const now = nowIso();
  await scope.db.transaction().execute(async (trx) => {
    // Only one press counts, and never after someone else decided about it.
    const res = await trx
      .updateTable('tasks')
      .set({
        status: 'pending',
        depends_on: JSON.stringify([...check.dependsOn, key]),
        updated_at: now,
      })
      .where('id', '=', check.id)
      .where('organization_id', '=', scope.orgId)
      .where('status', '=', 'review')
      .executeTakeFirst();
    if (Number(res.numUpdatedRows) !== 1) {
      throw new HttpError(409, 'invalid_state', 'This task has no findings to repair');
    }
    await insertGoalTask(trx, scope, goal, task, specialist, {
      ready: true,
      now,
      fixes: { taskId: check.id, createdBy: goal.createdBy },
    });
  });
  await audit(scope, 'goal.findings_sent', { type: 'goal', id: goal.id }, { check: check.id, key });
  fx.publish(scope.orgId, goal.id);
  fx.dispatch();
  return getGoal(scope, goal.id);
}

export async function updateGoalTask(
  scope: Scope,
  fx: GoalEffects,
  goalId: string,
  taskId: string,
  patch: Partial<Omit<PlanTask, 'key'>>,
): Promise<Goal> {
  const goal = await editableGoal(scope, goalId);
  const task = unstartedTask(goal, taskId);
  const key = task.key!;
  const dependsOn = patch.dependsOn ?? task.dependsOn;
  if (patch.dependsOn) checkDependencies(goal, key, dependsOn);

  // Picking a custom agent sets the role from it; picking a role clears the agent.
  let who: { role: string; agent_id: string | null } | undefined;
  if (patch.agent !== undefined || patch.role !== undefined) {
    const specialist: Specialist | undefined = await specialistFor(scope, patch.agent);
    who = {
      role: specialist?.role ?? patch.role ?? task.role,
      agent_id: specialist?.id ?? null,
    };
  }

  const merged = mergedKeys(goal);
  const ready = dependsOn.every((d) => merged.has(d));
  const now = nowIso();
  if (task.status === 'ready' && !ready && !(await withdrawQueuedRun(scope, task))) {
    throw justStarted();
  }
  await scope.db.transaction().execute(async (trx) => {
    if (task.status === 'ready' && ready) {
      // Hold the queued run: if a machine took it meanwhile, nothing changes.
      const held = await trx
        .updateTable('executions')
        .set({ status: 'queued' })
        .where('id', '=', task.latestExecution!.id)
        .where('status', '=', 'queued')
        .executeTakeFirst();
      if (Number(held.numUpdatedRows) !== 1) throw justStarted();
    }
    await trx
      .updateTable('tasks')
      .set({
        ...(patch.title !== undefined && { title: patch.title }),
        ...(patch.description !== undefined && { description: patch.description }),
        ...(patch.acceptanceCriteria && {
          acceptance_criteria: JSON.stringify(patch.acceptanceCriteria),
        }),
        ...(patch.dependsOn && { depends_on: JSON.stringify(dependsOn) }),
        ...(who && who),
        ...(patch.quick !== undefined && { quick: patch.quick ? 1 : 0 }),
        ...(patch.ai !== undefined && {
          engine: patch.ai?.engine ?? null,
          model: patch.ai?.engine ? patch.ai.model : null,
        }),
        status: ready ? 'ready' : 'pending',
        updated_at: now,
      })
      .where('id', '=', taskId)
      .execute();
    if (task.status === 'pending' && ready)
      await queueWaiting(trx, scope.orgId, taskId, goal.branch);
  });
  await audit(
    scope,
    'goal.task_changed',
    { type: 'task', id: taskId },
    {
      fields: Object.keys(patch),
    },
  );
  fx.publish(scope.orgId, goalId);
  fx.dispatch();
  return getGoal(scope, goalId);
}

export async function removeGoalTask(
  scope: Scope,
  fx: GoalEffects,
  cancel: CancelExecution,
  goalId: string,
  taskId: string,
): Promise<Goal> {
  const goal = await editableGoal(scope, goalId);
  const task = goal.tasks.find((t) => t.id === taskId);
  if (!task) throw notFound('Task');
  // Any task may go (a running one is stopped first), except one whose code is already merged
  // into the goal branch: removing its card would not undo that code (D129).
  if (task.status === 'merged' && (task.latestExecution?.changes.length ?? 0) > 0) {
    throw new HttpError(
      409,
      'invalid_state',
      'This task’s changes are already merged into the goal, so removing it would not undo them. Add a task to change them instead.',
    );
  }
  if (goal.tasks.length <= 1) {
    throw new HttpError(409, 'invalid_state', 'A goal needs at least one task');
  }
  if (isUnstarted(task) && task.status === 'ready' && !(await withdrawQueuedRun(scope, task))) {
    throw justStarted();
  }
  await removeTasks(scope.db, cancel, [taskId]);
  // Tasks that waited for it stop waiting.
  for (const t of goal.tasks) {
    if (t.id === taskId || !t.dependsOn.includes(task.key!)) continue;
    await scope.db
      .updateTable('tasks')
      .set({
        depends_on: JSON.stringify(t.dependsOn.filter((d) => d !== task.key)),
        updated_at: nowIso(),
      })
      .where('id', '=', t.id)
      .execute();
  }
  await audit(scope, 'goal.task_removed', { type: 'goal', id: goalId }, { key: task.key });
  // Starts tasks that no longer wait, and completes the goal if all the rest merged.
  await advanceGoal(scope, fx, goalId);
  return getGoal(scope, goalId);
}

/** How far a goal goes before it stops and asks (D263); more room starts what waits. */
export async function setGoalTokenLimit(
  scope: Scope,
  fx: GoalEffects,
  goalId: string,
  tokenLimit: number | null,
): Promise<Goal> {
  const goal = await getGoal(scope, goalId);
  if (goal.status === 'shipped') {
    throw new HttpError(409, 'invalid_state', 'This goal is shipped');
  }
  await scope.db
    .updateTable('goals')
    .set({ token_limit: tokenLimit, updated_at: nowIso() })
    .where('id', '=', goalId)
    .execute();
  await audit(scope, 'goal.token_limit_changed', { type: 'goal', id: goalId }, { tokenLimit });
  fx.publish(scope.orgId, goalId);
  fx.dispatch();
  return getGoal(scope, goalId);
}

export async function setGoalAutoMerge(
  scope: Scope,
  fx: GoalEffects,
  goalId: string,
  autoMerge: boolean,
): Promise<Goal> {
  await editableGoal(scope, goalId);
  await scope.db
    .updateTable('goals')
    .set({ auto_merge: autoMerge ? 1 : 0, updated_at: nowIso() })
    .where('id', '=', goalId)
    .execute();
  await audit(scope, 'goal.auto_merge_changed', { type: 'goal', id: goalId }, { autoMerge });
  fx.publish(scope.orgId, goalId);
  return getGoal(scope, goalId);
}
