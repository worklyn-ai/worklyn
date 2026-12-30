import { idsIn } from './access.js';
import type { Database, ExecutionRow } from '@worklyn/db';
import type { Kysely } from 'kysely';
import {
  agentRoleSchema,
  agentStateSchema,
  engineIdSchema,
  executionStatusSchema,
  fileChangeSchema,
  reviewVerdict,
  runtimeEventSchema,
  taskStatusSchema,
  testRunSchema,
  type AiChoice,
  type Execution,
  type ExecutionEvent,
  type Person,
  type Task,
} from '@worklyn/shared';
import { z } from 'zod';
import { HttpError, notFound } from '../http/errors.js';
import { requireCustomAgent } from './agents.js';
import { toChoice } from './ai.js';
import { checkNewAssignee } from './assign.js';
import { newBranch } from './branches.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { assertWorkProject } from './work-projects.js';
import { collectPeople } from './people.js';

export const TERMINAL_EXECUTION = ['succeeded', 'failed', 'cancelled', 'lost'] as const;
export const ACTIVE_EXECUTION = ['queued', 'leased', 'running'] as const;

const changesSchema = z.array(fileChangeSchema);

export function executionToDto(
  row: ExecutionRow,
  workerName: string | null,
  workerOwnerId: string | null = null,
): Execution {
  return {
    id: row.id,
    attempt: row.attempt,
    status: executionStatusSchema.parse(row.status),
    workerId: row.worker_id,
    workerName,
    engine: engineIdSchema.safeParse(row.engine).data ?? null,
    model: row.model,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    exitReason: row.exit_reason,
    summary: row.summary,
    costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
    tokensIn: row.tokens_in,
    tokensOut: row.tokens_out,
    headSha: row.head_sha,
    changes: changesSchema.parse(JSON.parse(row.changes)),
    agentState: agentStateSchema.parse(row.agent_state),
    feedback: row.feedback,
    planOnly: Number(row.plan_only) === 1,
    waitReason: row.status === 'queued' ? row.wait_reason : null,
    workerOwnerId,
    verdict: reviewVerdict(row.summary),
    tests: row.tests ? testRunSchema.parse(JSON.parse(row.tests)) : null,
  };
}

export function newExecution(
  orgId: string,
  taskId: string,
  attempt: number,
  extra: {
    feedback?: string | null;
    syncBranch?: string | null;
    pinnedUserId?: string | null;
    planOnly?: boolean;
  } = {},
): ExecutionRow {
  return {
    id: newId(),
    organization_id: orgId,
    task_id: taskId,
    attempt,
    status: 'queued',
    worker_id: null,
    lease_expires_at: null,
    started_at: null,
    ended_at: null,
    exit_reason: null,
    summary: null,
    cost_usd: null,
    tokens_in: null,
    tokens_out: null,
    head_sha: null,
    changes: '[]',
    agent_state: 'idle',
    created_at: nowIso(),
    feedback: extra.feedback ?? null,
    sync_branch: extra.syncBranch ?? null,
    wait_reason: null,
    pinned_user_id: extra.pinnedUserId ?? null,
    engine: null,
    model: null,
    plan_only: extra.planOnly ? 1 : 0,
    tests: null,
  };
}

/** An agent's tasks: a custom agent's carry its id, a built-in one's only its role (D73). */
export interface AgentTasks {
  role: string;
  id: string | null;
}

/** Which tasks belong to an agent, for its profile (D212). */
export async function tasksOfAgent(scope: Scope, agentId: string): Promise<AgentTasks> {
  const agent = await scope.db
    .selectFrom('agent_definitions')
    .select(['id', 'role', 'custom'])
    .where('id', '=', agentId)
    .where('organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!agent) throw notFound('Agent');
  return { role: agent.role, id: agent.custom === 1 ? agent.id : null };
}

export async function loadTasks(
  scope: Scope,
  filter: {
    id?: string;
    projectId?: string;
    goalId?: string;
    kind?: 'work' | 'plan';
    /** Only these statuses (D84). */
    statuses?: string[];
    /** Title contains this text, case ignored (D84). */
    search?: string;
    /** Asked for by this person (D108). */
    askedBy?: string;
    /** Done by this agent (D212). */
    agent?: AgentTasks;
    limit?: number;
    offset?: number;
  },
) {
  let q = scope.db
    .selectFrom('tasks')
    .innerJoin('projects', 'projects.id', 'tasks.project_id')
    .leftJoin('goals', 'goals.id', 'tasks.goal_id')
    .selectAll('tasks')
    .select(['projects.name as project_name', 'projects.flow_project_id'])
    .select((eb) => eb.fn.coalesce('goals.created_by', 'tasks.created_by').as('asked_by'))
    .select('goals.assignee_id as goal_assignee')
    .where('tasks.organization_id', '=', scope.orgId)
    .orderBy('tasks.updated_at', 'desc');
  if (scope.projects) q = q.where('tasks.project_id', 'in', idsIn(scope.projects));
  if (filter.id) q = q.where('tasks.id', '=', filter.id);
  if (filter.projectId) q = q.where('tasks.project_id', '=', filter.projectId);
  if (filter.goalId) q = q.where('tasks.goal_id', '=', filter.goalId);
  if (filter.kind) q = q.where('tasks.kind', '=', filter.kind);
  // Chat replies (D69) are not tasks people manage; they only show up in their chat.
  // Automation checks (D110) show up on their automation, not in task lists.
  else if (!filter.id) q = q.where('tasks.kind', 'not in', ['chat', 'check']);
  if (filter.statuses?.length) q = q.where('tasks.status', 'in', filter.statuses);
  if (filter.search) {
    const text = `%${escapeLike(filter.search).toLowerCase()}%`;
    q = q.where((eb) => eb(eb.fn('lower', ['tasks.title']), 'like', text));
  }
  if (filter.askedBy) {
    const who = filter.askedBy;
    q = q.where((eb) => eb(eb.fn.coalesce('goals.created_by', 'tasks.created_by'), '=', who));
  }
  if (filter.agent) {
    q = q
      .where('tasks.role', '=', filter.agent.role)
      .where('tasks.agent_id', filter.agent.id ? '=' : 'is', filter.agent.id);
  }
  const rows = await q
    .limit(filter.limit ?? 200)
    .offset(filter.offset ?? 0)
    .execute();
  if (rows.length === 0) return [];

  const executions = await scope.db
    .selectFrom('executions')
    .leftJoin('workers', 'workers.id', 'executions.worker_id')
    .selectAll('executions')
    .select(['workers.name as worker_name', 'workers.owner_user_id as worker_owner'])
    .where(
      'executions.task_id',
      'in',
      rows.map((r) => r.id),
    )
    .orderBy('executions.attempt', 'desc')
    .execute();
  const latest = new Map<string, (typeof executions)[number]>();
  for (const e of executions) if (!latest.has(e.task_id)) latest.set(e.task_id, e);

  return rows.map((r): Task => {
    const e = latest.get(r.id);
    return {
      id: r.id,
      projectId: r.project_id,
      projectName: r.project_name,
      role: agentRoleSchema.parse(r.role),
      agentId: r.agent_id,
      prUrl: r.pr_url,
      ai: toChoice(r.engine, r.model),
      quick: r.quick === 1,
      askedBy: r.asked_by,
      assigneeId: r.assignee_id ?? r.goal_assignee ?? null,
      assignedHere: Boolean(r.assignee_id),
      title: r.title,
      description: r.description,
      status: taskStatusSchema.parse(r.status),
      branch: r.branch,
      baseBranch: r.base_branch,
      goalId: r.goal_id,
      kind: r.kind,
      key: r.task_key,
      fixesTaskId: r.fixes_task_id,
      dependsOn: JSON.parse(r.depends_on) as string[],
      acceptanceCriteria: JSON.parse(r.acceptance_criteria) as string[],
      flow: r.flow_project_id ? { taskId: r.flow_task_id, error: r.flow_error } : null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      latestExecution: e ? executionToDto(e, e.worker_name, e.worker_owner) : null,
    };
  });
}

/** Search text for LIKE: wildcards removed, so % and _ in a search don't match everything. */
const escapeLike = (text: string) => text.replace(/[%_]/g, '');

/**
 * One page of tasks, newest activity first, with the total for page links (D84). Lists stay
 * fast however many tasks a team has: only this page's runs are loaded.
 */
export async function pageTasks(
  scope: Scope,
  filter: {
    projectId?: string;
    statuses?: string[];
    search?: string;
    askedBy?: string;
    agent?: AgentTasks;
    limit: number;
    offset: number;
  },
): Promise<{ items: Task[]; total: number }> {
  let count = workTasks(scope, filter).select((eb) => eb.fn.countAll<number>().as('n'));
  if (filter.statuses?.length) count = count.where('tasks.status', 'in', filter.statuses);
  if (filter.search) {
    const text = `%${escapeLike(filter.search).toLowerCase()}%`;
    count = count.where((eb) => eb(eb.fn('lower', ['tasks.title']), 'like', text));
  }
  const [items, total] = await Promise.all([
    loadTasks(scope, { ...filter }),
    count.executeTakeFirst(),
  ]);
  return { items, total: Number(total?.n ?? 0) };
}

/** A workspace's tasks people manage (not chat replies), in a project or asked for by someone. */
function workTasks(
  scope: Scope,
  filter: { projectId?: string; askedBy?: string; agent?: AgentTasks },
) {
  // The goals only when they decide something: looking each one up doubled the time (D256).
  let q = scope.db
    .selectFrom('tasks')
    .where('tasks.organization_id', '=', scope.orgId)
    .where('tasks.kind', 'not in', ['chat', 'check']);
  if (scope.projects) q = q.where('tasks.project_id', 'in', idsIn(scope.projects));
  if (filter.projectId) q = q.where('tasks.project_id', '=', filter.projectId);
  if (filter.askedBy) {
    const who = filter.askedBy;
    q = q.where((eb) =>
      eb(
        eb.fn.coalesce(
          eb
            .selectFrom('goals')
            .select('goals.created_by')
            .whereRef('goals.id', '=', 'tasks.goal_id'),
          'tasks.created_by',
        ),
        '=',
        who,
      ),
    );
  }
  if (filter.agent) {
    q = q
      .where('tasks.role', '=', filter.agent.role)
      .where('tasks.agent_id', filter.agent.id ? '=' : 'is', filter.agent.id);
  }
  return q;
}

/**
 * How many work tasks are in each status, for the sidebar (D84), optionally in one
 * project or asked for by one person (the Tasks page filters, D108).
 */
export async function countTasks(
  scope: Scope,
  filter: { projectId?: string; askedBy?: string; agent?: AgentTasks } = {},
): Promise<Record<string, number>> {
  let tasks = workTasks(scope, filter);
  // An agent's own numbers count the Manager's plans too: planning is its work.
  if (!filter.agent) tasks = tasks.where('tasks.kind', '=', 'work');
  const rows = await tasks
    .select(['tasks.status', (eb) => eb.fn.countAll<number>().as('n')])
    .groupBy('tasks.status')
    .execute();
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}

export const listTasks = (scope: Scope, projectId?: string) =>
  loadTasks(scope, { ...(projectId && { projectId }) });

export async function getTask(scope: Scope, id: string): Promise<Task> {
  const [task] = await loadTasks(scope, { id });
  if (!task || (task.kind === 'chat' && !(await canSeeChatTask(scope, id)))) {
    throw notFound('Task');
  }
  return task;
}

/** Everyone involved in a task (D108): who asked, did what, and whose machines ran it. */
export async function taskPeople(scope: Scope, id: string): Promise<Person[]> {
  const task = await getTask(scope, id);
  return collectPeople(scope.db, scope.orgId, {
    askedBy: task.askedBy,
    subjectIds: [task.id, ...(task.goalId ? [task.goalId] : [])],
    taskIds: [task.id],
  });
}

/**
 * A chat reply runs as a task (D69). Project chats are private to the person who started
 * them (D76), so their reply tasks (question, answer, run log) are too; a task's chat is
 * shared like the task. Worklyn itself (system actor) sees everything.
 */
async function canSeeChatTask(scope: Scope, taskId: string): Promise<boolean> {
  if (scope.actor.type !== 'user') return true;
  const chat = await scope.db
    .selectFrom('messages')
    .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
    .select(['conversations.task_id', 'conversations.created_by'])
    .where('messages.task_id', '=', taskId)
    .where('conversations.organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!chat) return false;
  return chat.task_id !== null || chat.created_by === scope.actor.id;
}

/**
 * Who may see a task's live activity (D76, D95): everyone, or only the person whose private
 * chat it answers. "unknown" while a new chat reply is not linked to its message yet.
 */
export async function taskAudience(
  db: Kysely<Database>,
  taskId: string,
): Promise<{ kind: 'everyone' } | { kind: 'only'; userId: string } | { kind: 'unknown' }> {
  const task = await db
    .selectFrom('tasks')
    .select('kind')
    .where('id', '=', taskId)
    .executeTakeFirst();
  if (!task) return { kind: 'unknown' };
  if (task.kind !== 'chat') return { kind: 'everyone' };
  const chat = await db
    .selectFrom('messages')
    .innerJoin('conversations', 'conversations.id', 'messages.conversation_id')
    .select(['conversations.task_id', 'conversations.created_by'])
    .where('messages.task_id', '=', taskId)
    .executeTakeFirst();
  if (!chat) return { kind: 'unknown' };
  if (chat.task_id !== null || !chat.created_by) return { kind: 'everyone' };
  return { kind: 'only', userId: chat.created_by };
}

export async function createTask(
  scope: Scope,
  input: {
    projectId: string;
    role: string;
    title: string;
    description: string;
    /** A custom agent (D73); the task takes that agent's role. */
    agentId?: string | undefined;
    /** Which AI and model (D96); omitted = the agent's or workspace's. */
    ai?: AiChoice | undefined;
    /** A small task (D107). */
    quick?: boolean | undefined;
    /** Plan first (D155). */
    planFirst?: boolean | undefined;
    /** Who runs it (D183): a teammate's machine and AI account; null = who asks. */
    assigneeId?: string | null | undefined;
    /** Checked before (D226); null = the project's default. */
    baseBranch?: string | null | undefined;
    /** Earlier work it goes on with (D228): that work's branch. */
    startBranch?: string | null | undefined;
  },
  options: {
    kind?: 'work' | 'chat' | 'check';
    attachments?: string[];
    /** Started by this automation (D110). */
    automationId?: string;
    /** Its id and branch, made beforehand: the branch has files already (D162). */
    prepared?: { id: string; branch: string };
    /** Runs only on this person's machines (a shadow clone's review, D185). */
    pinnedUserId?: string;
  } = {},
): Promise<Task> {
  const kind = options.kind ?? 'work';
  const project = await scope.db
    .selectFrom('projects')
    .select('id')
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', input.projectId)
    .executeTakeFirst();
  if (!project)
    throw new HttpError(400, 'validation_error', 'Unknown project', [
      { path: 'projectId', message: 'Unknown project' },
    ]);
  await assertWorkProject(scope, input.projectId);

  const agent = input.agentId
    ? await requireCustomAgent(scope.db, scope.orgId, input.agentId)
    : null;
  const role = agent?.role ?? input.role;
  await checkNewAssignee(scope, input.assigneeId, input.projectId);

  const id = options.prepared?.id ?? newId();
  const now = nowIso();
  const branch =
    options.prepared?.branch ??
    (kind === 'work'
      ? await newBranch(scope.db, 'task', id, input.assigneeId ?? scope.actor.id)
      : `worklyn/${kind}-${id.slice(0, 8)}`);
  await scope.db.transaction().execute(async (trx) => {
    await trx
      .insertInto('tasks')
      .values({
        id,
        organization_id: scope.orgId,
        project_id: input.projectId,
        role,
        agent_id: agent?.id ?? null,
        engine: input.ai?.engine ?? null,
        model: input.ai?.engine ? input.ai.model : null,
        quick: input.quick ? 1 : 0,
        title: input.title,
        description: input.description,
        status: 'ready',
        branch,
        created_by: scope.actor.id,
        created_at: now,
        updated_at: now,
        goal_id: null,
        kind,
        task_key: null,
        depends_on: '[]',
        acceptance_criteria: '[]',
        flow_task_id: null,
        flow_post_id: null,
        flow_status: null,
        flow_error: null,
        flow_commented_attempt: null,
        attachments: options.attachments?.length ? JSON.stringify(options.attachments) : null,
        automation_id: options.automationId ?? null,
        assignee_id: input.assigneeId ?? null,
        base_branch: input.baseBranch ?? null,
        start_branch: input.startBranch ?? null,
      })
      .execute();
    await trx
      .insertInto('executions')
      .values(
        newExecution(scope.orgId, id, 1, {
          planOnly: kind === 'work' && !!input.planFirst,
          ...(options.pinnedUserId && { pinnedUserId: options.pinnedUserId }),
        }),
      )
      .execute();
  });
  await audit(
    scope,
    'task.created',
    { type: 'task', id },
    { role, title: input.title, ...(agent && { agent: agent.name }) },
  );
  // Read back directly: a chat reply is not linked to its message yet, and whoever created
  // a task may always see it.
  const [created] = await loadTasks(scope, { id });
  return created!;
}

/** New attempt for a failed or cancelled task (human-authorized retry, D17). */
/**
 * New attempt for a failed or stopped task. It continues on the same branch, which keeps the
 * work the last attempt saved (D83). With onMyMachine it runs only on the asker's own
 * machines, with their Claude account: how a teammate carries on after a usage limit.
 */
export async function retryTask(
  scope: Scope,
  id: string,
  options: { onMyMachine?: boolean } = {},
): Promise<Task> {
  const task = await getTask(scope, id);
  // A run still waiting for a machine (e.g. after a usage limit, D108) moves to the asker's own.
  if (options.onMyMachine && task.status === 'ready' && task.latestExecution?.status === 'queued') {
    const moved = await scope.db
      .updateTable('executions')
      .set({ pinned_user_id: scope.actor.id, wait_reason: null })
      .where('id', '=', task.latestExecution.id)
      .where('status', '=', 'queued')
      .executeTakeFirst();
    if (Number(moved.numUpdatedRows) !== 1) {
      throw new HttpError(409, 'invalid_state', 'It has just started on another machine');
    }
    await audit(
      scope,
      'task.retried',
      { type: 'task', id },
      { attempt: task.latestExecution.attempt, onMyMachine: true },
    );
    return getTask(scope, id);
  }
  if (task.status !== 'failed' && task.status !== 'cancelled') {
    throw new HttpError(409, 'invalid_state', `A ${task.status} task cannot be retried`);
  }
  const last = task.latestExecution;
  const attempt = (last?.attempt ?? 0) + 1;
  const carriedOver = last?.headSha
    ? `Continue this task. The previous attempt stopped before finishing${last.exitReason ? ` (${last.exitReason.slice(0, 300)})` : ''}. Its work so far is already on this branch: review it, keep what is good, and finish the task.${
        last.feedback
          ? `

Earlier reviewer feedback still applies: ${last.feedback}`
          : ''
      }`
    : (last?.feedback ?? null);
  await scope.db.transaction().execute(async (trx) => {
    await trx
      .insertInto('executions')
      .values(
        newExecution(scope.orgId, id, attempt, {
          feedback: carriedOver,
          pinnedUserId: options.onMyMachine ? scope.actor.id : null,
        }),
      )
      .execute();
    await trx
      .updateTable('tasks')
      .set({ status: 'ready', updated_at: nowIso() })
      .where('id', '=', id)
      .where('organization_id', '=', scope.orgId)
      .execute();
  });
  await audit(
    scope,
    'task.retried',
    { type: 'task', id },
    {
      attempt,
      ...(options.onMyMachine && { onMyMachine: true }),
    },
  );
  return getTask(scope, id);
}

/** How many times in a row a task carries on by itself after outages before a person decides. */
export const MAX_AUTO_RESUMES = 2;

/**
 * A run was cut off by an outage (its machine slept, crashed or restarted), not by the agent
 * (D94). Queue a new attempt that carries on from the work saved on the branch, on the same
 * terms as the last one, unless that already happened ${MAX_AUTO_RESUMES} times in a row.
 * Returns whether it was queued.
 */
export async function resumeInterrupted(
  db: Kysely<Database>,
  taskId: string,
  reason: string,
): Promise<boolean> {
  const task = await db
    .selectFrom('tasks')
    .select(['id', 'organization_id', 'status'])
    .where('id', '=', taskId)
    .executeTakeFirst();
  if (!task || task.status !== 'failed') return false;
  const recent = await db
    .selectFrom('executions')
    .select(['attempt', 'status', 'feedback', 'pinned_user_id', 'sync_branch'])
    .where('task_id', '=', taskId)
    .orderBy('attempt', 'desc')
    .limit(MAX_AUTO_RESUMES + 1)
    .execute();
  const last = recent[0];
  if (!last || last.status !== 'lost') return false;
  if (recent.length > MAX_AUTO_RESUMES && recent.every((e) => e.status === 'lost')) return false;

  // Keep the original instructions (reviewer feedback, conflict sync) and say what happened.
  const note = `Your previous attempt at this task was interrupted (${reason}) before it finished. Any work it saved is already on this branch: check it (git log, git diff), keep what is good, and finish the task.`;
  const feedback = last.feedback?.includes('was interrupted')
    ? last.feedback
    : last.feedback
      ? `${note}

${last.feedback}`
      : note;
  const scope: Scope = {
    db,
    orgId: task.organization_id,
    actor: { type: 'system', id: null },
    projects: null,
  };
  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto('executions')
      .values(
        newExecution(task.organization_id, taskId, last.attempt + 1, {
          feedback,
          syncBranch: last.sync_branch,
          pinnedUserId: last.pinned_user_id,
        }),
      )
      .execute();
    await trx
      .updateTable('tasks')
      .set({ status: 'ready', updated_at: nowIso() })
      .where('id', '=', taskId)
      .execute();
  });
  await audit(scope, 'task.auto_resumed', { type: 'task', id: taskId }, { reason });
  return true;
}

/** How many times in a row a task carries on by itself after usage limits (D108). */
export const MAX_LIMIT_CONTINUES = 3;

/**
 * A run stopped because its machine's AI account hit its usage limit (D83). Rather than wait for
 * a person, queue the next attempt at once (D108): any machine with capacity takes it (its
 * owner's AI account does the thinking), building on the work saved on the branch; if every
 * machine is limited it waits and starts at the first reset. Connectors, Flow and git still act
 * for the person who asked for the work, never for the machine's owner. A pinned run ("Continue
 * on my machine") stays pinned. Returns whether it was queued.
 */
export async function continueAfterLimit(
  db: Kysely<Database>,
  taskId: string,
  info: { engine: string; machine: string },
): Promise<boolean> {
  const task = await db
    .selectFrom('tasks')
    .select(['id', 'organization_id', 'status', 'kind'])
    .where('id', '=', taskId)
    .executeTakeFirst();
  // A chat answer is asked again in the chat; only work and plans carry on.
  if (!task || task.status !== 'failed' || task.kind === 'chat') return false;
  const recent = await db
    .selectFrom('executions')
    .select(['attempt', 'status', 'feedback', 'pinned_user_id', 'sync_branch', 'exit_reason'])
    .where('task_id', '=', taskId)
    .orderBy('attempt', 'desc')
    .limit(MAX_LIMIT_CONTINUES + 1)
    .execute();
  const last = recent[0];
  if (!last || last.status !== 'failed') return false;
  const limited = (e: (typeof recent)[number]) =>
    e.status === 'failed' && !!e.exit_reason?.includes('usage limit reached');
  if (recent.length > MAX_LIMIT_CONTINUES && recent.every(limited)) return false;

  const note = `Your previous attempt stopped because ${info.engine} hit its usage limit on ${info.machine}. Any work it saved is already on this branch: check it (git log, git diff), keep what is good, and finish the task.`;
  // Keep the original instructions (reviewer feedback, conflict sync), not an older note.
  const earlier = last.feedback?.replace(/^Your previous attempt stopped because [^\n]*\n*/, '');
  const feedback = earlier
    ? `${note}

${earlier}`
    : note;
  const scope: Scope = {
    db,
    orgId: task.organization_id,
    actor: { type: 'system', id: null },
    projects: null,
  };
  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto('executions')
      .values(
        newExecution(task.organization_id, taskId, last.attempt + 1, {
          feedback,
          syncBranch: last.sync_branch,
          pinnedUserId: last.pinned_user_id,
        }),
      )
      .execute();
    await trx
      .updateTable('tasks')
      .set({ status: 'ready', updated_at: nowIso() })
      .where('id', '=', taskId)
      .execute();
  });
  await audit(scope, 'task.auto_continued', { type: 'task', id: taskId }, info);
  return true;
}

export async function listExecutionEvents(
  scope: Scope,
  taskId: string,
  after = -1,
): Promise<{ executionId: string | null; events: ExecutionEvent[] }> {
  const task = await getTask(scope, taskId);
  const execution = task.latestExecution;
  if (!execution) return { executionId: null, events: [] };
  const rows = await scope.db
    .selectFrom('execution_events')
    .select(['seq', 'event', 'created_at'])
    .where('execution_id', '=', execution.id)
    .where('seq', '>', after)
    .orderBy('seq')
    .limit(2000)
    .execute();
  return {
    executionId: execution.id,
    events: rows.map((r) => ({
      seq: r.seq,
      at: r.created_at,
      event: runtimeEventSchema.parse(JSON.parse(r.event)),
    })),
  };
}

/**
 * Queue a new attempt on the same branch: human rework (with feedback) or automatic
 * conflict resolution (syncBranch). The task goes back to "ready".
 */
export async function queueAttempt(
  scope: Scope,
  taskId: string,
  extra: { feedback?: string | null; syncBranch?: string | null; planOnly?: boolean },
): Promise<void> {
  const last = await scope.db
    .selectFrom('executions')
    .select((eb) => eb.fn.max('attempt').as('a'))
    .where('task_id', '=', taskId)
    .executeTakeFirst();
  const attempt = Number(last?.a ?? 0) + 1;
  await scope.db.transaction().execute(async (trx) => {
    await trx
      .insertInto('executions')
      .values(newExecution(scope.orgId, taskId, attempt, extra))
      .execute();
    await trx
      .updateTable('tasks')
      .set({ status: 'ready', updated_at: nowIso() })
      .where('id', '=', taskId)
      .where('organization_id', '=', scope.orgId)
      .execute();
  });
}

/** Number of automatic conflict-resolution attempts already made for a task. */
export async function conflictAttempts(scope: Scope, taskId: string): Promise<number> {
  const row = await scope.db
    .selectFrom('executions')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('task_id', '=', taskId)
    .where('sync_branch', 'is not', null)
    .executeTakeFirstOrThrow();
  return Number(row.n);
}

/** Choose the AI for a task's next runs (D96); a run already going keeps its AI. */
export async function setTaskAi(scope: Scope, taskId: string, ai: AiChoice): Promise<boolean> {
  const res = await scope.db
    .updateTable('tasks')
    .set({ engine: ai.engine, model: ai.engine ? ai.model : null, updated_at: nowIso() })
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', taskId)
    .executeTakeFirst();
  if (Number(res.numUpdatedRows) !== 1) return false;
  await audit(scope, 'task.ai_changed', { type: 'task', id: taskId }, ai);
  return true;
}

/** A plan (D155) is not code: it can't be accepted, tried or opened as a pull request. */
export function assertNotPlan(task: Task): void {
  if (task.latestExecution?.planOnly) {
    throw new HttpError(
      409,
      'plan_only',
      'This is a proposed plan, not code yet: approve the plan to have the agent do the work',
    );
  }
}

/** Approve a proposed plan (D155): the agent now does the work, following it. */
export async function approvePlan(scope: Scope, taskId: string, note: string): Promise<void> {
  const task = await getTask(scope, taskId);
  const e = task.latestExecution;
  if (task.kind !== 'work' || task.status !== 'review' || !e?.planOnly) {
    throw new HttpError(409, 'invalid_state', 'There is no proposed plan waiting for approval');
  }
  const feedback = [
    'Your plan was approved. Now do the work, following it. Change it only where the code shows it must, and say so in your summary.',
    note.trim() ? `Notes on the plan: ${note.trim()}` : '',
    `The approved plan:\n${e.summary ?? '(no text)'}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  await queueAttempt(scope, taskId, { feedback, planOnly: false });
  await audit(scope, 'task.plan_approved', { type: 'task', id: taskId });
}
