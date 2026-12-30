import { idsIn } from '../services/access.js';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  reviewVerdict,
  canReopen,
  reworkInputSchema,
  shipInputSchema,
  tryInputSchema,
  type Approval,
  type Goal,
  type ShipCheck,
  type Task,
  type TryResult,
} from '@worklyn/shared';
import { requireScope, requireOwner } from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import { audit, nowIso, type Scope } from '../services/context.js';
import { getGoal, type GoalEffects } from '../services/goals.js';
import { isCheck, testsFailed } from '../services/goal-checks.js';
import { resolveGoalConflicts } from '../services/goal-edits.js';
import type { WorkerHub } from '../live/worker-hub.js';
import { localFolderOf } from '../services/local-repos.js';
import { saveMyFolder } from '../services/my-folder.js';
import { mergeTaskIntoMain } from '../services/merge-task.js';
import { attachToTask } from '../services/attachments.js';
import { createMemory } from '../services/memory.js';
import type { GithubFetch } from '../services/github.js';
import type { PullRequestOpener } from '../services/pull-requests.js';
import type { SecretBox } from '../services/secrets.js';
import { approvePlan, assertNotPlan, getTask, queueAttempt } from '../services/tasks.js';
import { takeWaitingNotes } from '../services/task-notes.js';
import { recordHumanVerdict } from '../services/clone.js';
import {
  openGoalPullRequest,
  openTaskPullRequest,
  projectRef,
  type ShipDeps,
} from '../services/ship.js';
import { noOwnWorker } from '../services/workers.js';

type IdParams = { Params: { id: string } };

export async function reviewRoutes(
  app: FastifyInstance,
  {
    db,
    bus,
    fx,
    repos,
    openPullRequest,
    secrets,
    githubFetch,
    hub,
    onGoalDelivered,
  }: {
    /** Automations waiting for a delivered goal (D115). */
    onGoalDelivered?: (goalId: string, how: string) => void;
    db: Kysely<Database>;
    bus: LiveBus;
    fx: GoalEffects;
    repos: ServerRepos;
    openPullRequest: PullRequestOpener;
    secrets: SecretBox;
    githubFetch?: GithubFetch;
    hub: Pick<WorkerHub, 'publishFrom' | 'ownWorkerOnline' | 'ownComputerCanPush' | 'fetchInto'>;
  },
) {
  const shipDeps: ShipDeps = {
    db,
    bus,
    fx,
    repos,
    openPullRequest,
    secrets,
    hub,
    ...(githubFetch && { githubFetch }),
    ...(onGoalDelivered && { onGoalDelivered }),
  };
  /**
   * Ship as a pull request (D64): push the goal branch and open a PR into the default branch,
   * so the team reviews and merges it on the git host like any other change.
   */
  app.post<IdParams>('/api/goals/:id/pull-request', async (request): Promise<Goal> => {
    // Members may open PRs too, with their own GitHub account (D66).
    const scope = requireScope(request, db);
    const isOwner = request.me!.user.role === 'owner';
    return openGoalPullRequest(shipDeps, scope, isOwner, request.params.id);
  });

  /**
   * A pull request for one task (D77): a task outside a goal, done and reviewed, goes to the
   * git host as its own PR, opened with the person's own GitHub account.
   */
  app.post<IdParams>('/api/tasks/:id/pull-request', async (request): Promise<Task> => {
    const scope = requireScope(request, db);
    const isOwner = request.me!.user.role === 'owner';
    assertNotPlan(await getTask(scope, request.params.id));
    return openTaskPullRequest(shipDeps, scope, isOwner, request.params.id);
  });

  /** An accepted task outside a goal, into the branch it started from (D257). */
  app.post<IdParams>('/api/tasks/:id/merge', async (request): Promise<Task> => {
    const scope = requireOwner(request, db);
    const { push } = parse(shipInputSchema, request.body ?? {});
    const task = await getTask(scope, request.params.id);
    const project = await db
      .selectFrom('projects')
      .select('push_policy')
      .where('id', '=', task.projectId)
      .executeTakeFirstOrThrow();
    if (push && project.push_policy === 'never') {
      throw new HttpError(
        403,
        'push_disabled',
        'This project never pushes. Change its push policy to allow it.',
      );
    }
    return mergeTaskIntoMain(
      { db, bus, fx, repos },
      scope,
      await projectRef(db, task.projectId, task.baseBranch),
      task.id,
      push || project.push_policy === 'auto',
    );
  });

  /**
   * Put a branch where the person can run it (D77, D85, D127). With `folder` (their own clone),
   * their own worker fetches it there from the server; it works for every project and from
   * any computer. Without it, the server pushes it into a local project's folder, which is
   * on the server's computer.
   */
  async function tryBranch(
    scope: Scope,
    projectId: string,
    branch: string,
    body: unknown,
  ): Promise<TryResult> {
    const { folder: mine } = parse(tryInputSchema, body);
    const project = await projectRef(db, projectId);
    if (mine) {
      const result = await hub.fetchInto(scope.actor.id!, { projectId, branch, folder: mine });
      if (!result) {
        throw await noOwnWorker(scope, 'to put the branch in your folder');
      }
      if (!result.ok) {
        throw new HttpError(409, 'fetch_failed', result.error ?? 'Could not update your folder');
      }
      const folder = result.folder ?? mine;
      // Remembered for this person, in every browser (D134).
      await saveMyFolder(scope, projectId, folder);
      return { folder, branch, yours: true };
    }
    const folder = localFolderOf(project.repoUrl);
    if (!folder) {
      throw new HttpError(
        409,
        'not_local',
        'Set where the project is on your computer to put the branch there',
      );
    }
    const pushed = await repos.push(project, branch);
    if (!pushed.ok) {
      throw new HttpError(502, 'push_failed', pushed.error ?? 'Could not update the folder');
    }
    return { folder, branch, yours: false };
  }

  /** Try a result before merging (D77, D127). */
  app.post<IdParams>('/api/tasks/:id/try', async (request): Promise<TryResult> => {
    const scope = requireScope(request, db);
    const task = await getTask(scope, request.params.id);
    if (task.kind !== 'work' || !task.latestExecution?.headSha) {
      throw new HttpError(409, 'invalid_state', 'The agent has not produced a result yet');
    }
    assertNotPlan(task);
    const tried = await tryBranch(scope, task.projectId, task.branch, request.body);
    await audit(
      scope,
      'task.tried',
      { type: 'task', id: task.id },
      { branch: task.branch, yours: tried.yours },
    );
    return tried;
  });

  /** Try a whole goal (D85, D127), with every merged task. */
  app.post<IdParams>('/api/goals/:id/try', async (request): Promise<TryResult> => {
    const scope = requireScope(request, db);
    const goal = await getGoal(scope, request.params.id);
    if (goal.progress.merged === 0) {
      throw new HttpError(409, 'invalid_state', 'No task is merged into the goal yet');
    }
    const tried = await tryBranch(scope, goal.projectId, goal.branch, request.body);
    await audit(
      scope,
      'goal.tried',
      { type: 'goal', id: goal.id },
      { branch: goal.branch, yours: tried.yours },
    );
    return tried;
  });

  /** Send a result back to its agent with the reviewer's comment (same branch, new attempt). */
  app.post<IdParams & { Body: { note?: string } }>(
    '/api/tasks/:id/approve-plan',
    async (request): Promise<Task> => {
      const scope = requireScope(request, db);
      await recordHumanVerdict(scope, request.params.id, 'accept');
      await approvePlan(scope, request.params.id, String(request.body?.note ?? '').slice(0, 5000));
      bus.publish(scope.orgId, { type: 'task.updated', taskId: request.params.id });
      fx.dispatch();
      return getTask(scope, request.params.id);
    },
  );

  app.post<IdParams>('/api/tasks/:id/rework', async (request): Promise<Task> => {
    const scope = requireScope(request, db);
    const { comment, remember, attachmentIds } = parse(reworkInputSchema, request.body);
    const task = await getTask(scope, request.params.id);
    const reworkable =
      task.kind === 'work' && ['review', 'merge_conflict', 'failed'].includes(task.status);
    // Accepted, then tried and found wanting (D161): a standalone task goes back to its agent
    // while nothing has left Worklyn yet. Its result is still only on its own branch.
    if (!reworkable && !canReopen(task)) {
      throw new HttpError(
        409,
        'invalid_state',
        task.status === 'accepted' && task.prUrl
          ? 'Its pull request is open already: ask for the change there, or start a new task'
          : task.goalId && task.status === 'merged'
            ? 'It is merged into the goal branch: use Found a problem on the goal to send a fix'
            : 'Only a reviewed, conflicted, failed or accepted task can be reworked',
      );
    }
    const files = await attachToTask(scope, task.id, attachmentIds);
    // A conflict is still there on the next run, so the other side comes along again (D249).
    let syncBranch: string | null = null;
    if (task.status === 'merge_conflict' && task.goalId) {
      syncBranch = (await getGoal(scope, task.goalId)).branch;
    } else if (task.status === 'failed') {
      const last = await db
        .selectFrom('executions')
        .select('sync_branch')
        .where('task_id', '=', task.id)
        .orderBy('attempt', 'desc')
        .executeTakeFirst();
      syncBranch = last?.sync_branch ?? null;
    }
    // Your clone learns from this, and its verdict is compared (D185).
    await recordHumanVerdict(scope, task.id, 'changes', comment);
    // Notes queued while it ran (D148) go along, after the comment.
    const notes = await takeWaitingNotes(db, task.id);
    await queueAttempt(scope, task.id, {
      feedback: `${comment}${files}${notes ? `\n\n${notes}` : ''}`,
      syncBranch,
      // Changes to a proposed plan give a new plan (D155).
      planOnly: !!task.latestExecution?.planOnly && task.status === 'review',
    });
    if (remember) {
      await createMemory(db, {
        orgId: scope.orgId,
        projectId: task.projectId,
        kind: 'preference',
        text: comment,
        status: 'active',
        source: 'review',
        sourceTaskId: task.id,
        createdBy: scope.actor.id,
      });
    }
    await audit(
      scope,
      'task.rework_requested',
      { type: 'task', id: task.id },
      { comment, remember },
    );
    bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });
    if (task.goalId) fx.publish(scope.orgId, task.goalId);
    fx.dispatch();
    return getTask(scope, task.id);
  });

  /** Does the goal still fit the branch it goes into? Looks only, changes nothing (D249). */
  app.get<IdParams>('/api/goals/:id/ship-check', async (request): Promise<ShipCheck> => {
    const scope = requireScope(request, db);
    const goal = await getGoal(scope, request.params.id);
    if (goal.status !== 'completed') return { state: 'unknown', files: [], behind: 0 };
    return repos.shipCheck(
      await projectRef(db, goal.projectId, goal.baseBranch),
      goal.branch,
      20_000,
    );
  });

  /** An agent settles the conflicts on the goal's own branch (D249). */
  app.post<IdParams>('/api/goals/:id/resolve', async (request): Promise<Goal> => {
    const scope = requireScope(request, db);
    const goal = await getGoal(scope, request.params.id);
    if (goal.status !== 'completed') {
      throw new HttpError(409, 'invalid_state', 'This goal is not waiting to be merged');
    }
    const check = await repos.shipCheck(
      await projectRef(db, goal.projectId, goal.baseBranch),
      goal.branch,
    );
    if (check.state === 'clean') {
      throw new HttpError(409, 'no_conflict', 'There is no conflict any more: merge it now');
    }
    return resolveGoalConflicts(scope, fx, goal.id, check.files);
  });

  /**
   * Final approval (D29): merge the goal branch into the default branch. Pushing follows the
   * project's policy (D27): never → local only, ask → only if requested, auto → always.
   */
  app.post<IdParams>('/api/goals/:id/ship', async (request): Promise<Goal> => {
    const scope = requireOwner(request, db);
    const { push: requested } = parse(shipInputSchema, request.body ?? {});
    const goal = await getGoal(scope, request.params.id);
    // Someone was a moment earlier (D256).
    if (goal.status === 'shipped') {
      throw new HttpError(409, 'invalid_state', 'This goal is shipped already');
    }
    if (goal.status !== 'completed') {
      throw new HttpError(409, 'invalid_state', 'Merge every task into the goal branch first');
    }
    if (requested && goal.pushPolicy === 'never') {
      throw new HttpError(
        403,
        'push_disabled',
        'This project never pushes. Change its push policy to allow it.',
      );
    }
    const push = goal.pushPolicy === 'auto' || requested;
    const result = await repos.ship(
      await projectRef(db, goal.projectId, goal.baseBranch),
      goal.branch,
      `Merge goal "${goal.title}" (${goal.branch})`,
      push,
    );

    if (!result.ok && !result.headSha) {
      if (result.conflicts.length) {
        throw new HttpError(
          409,
          'merge_conflict',
          `${goal.defaultBranch} changed in the same places as this goal: ${result.conflicts.join(', ')}. Nothing was merged. Let an agent settle it first.`,
        );
      }
      throw new HttpError(502, 'ship_failed', result.error ?? 'The final merge failed');
    }

    // The merge succeeded; record it even if the push failed afterwards.
    const now = nowIso();
    const pushed = push && result.ok;
    await db
      .updateTable('goals')
      .set({
        status: 'shipped',
        shipped_at: now,
        ship_sha: result.headSha,
        ...(pushed && { pushed_at: now, pushed_ref: goal.defaultBranch }),
        updated_at: now,
      })
      .where('id', '=', goal.id)
      .execute();
    await audit(
      scope,
      'goal.shipped',
      { type: 'goal', id: goal.id },
      {
        sha: result.headSha,
        pushed,
        into: goal.defaultBranch,
      },
    );
    fx.publish(scope.orgId, goal.id);
    onGoalDelivered?.(goal.id, `merged into ${goal.defaultBranch}${pushed ? ' and pushed' : ''}`);
    if (!result.ok) {
      // A local folder that couldn't take the result says so itself (D182).
      const folder = result.error?.startsWith('Merged in Worklyn') ?? false;
      if (folder || push) {
        throw new HttpError(
          502,
          folder ? 'folder_not_updated' : 'push_failed',
          folder
            ? result.error!
            : `Merged locally, but the push failed: ${result.error ?? 'unknown error'}`,
        );
      }
    }
    return getGoal(scope, goal.id);
  });

  /** Push a ref to origin: the default branch after a local ship, or the goal branch for a PR. */
  app.post<IdParams & { Body: { ref?: 'default' | 'goal' } }>(
    '/api/goals/:id/push',
    async (request): Promise<Goal> => {
      const scope = requireOwner(request, db);
      const goal = await getGoal(scope, request.params.id);
      if (goal.pushPolicy === 'never') {
        throw new HttpError(
          403,
          'push_disabled',
          'This project never pushes. Change its push policy to allow it.',
        );
      }
      const which = request.body?.ref === 'goal' ? 'goal' : 'default';
      if (which === 'default' && goal.status !== 'shipped') {
        throw new HttpError(409, 'invalid_state', 'Merge the goal into the default branch first');
      }
      if (which === 'goal' && goal.status !== 'completed' && goal.status !== 'shipped') {
        throw new HttpError(409, 'invalid_state', 'Merge every task into the goal branch first');
      }
      const branch = which === 'goal' ? goal.branch : goal.defaultBranch;
      const result = await repos.push(
        await projectRef(db, goal.projectId, goal.baseBranch),
        branch,
      );
      if (!result.ok) throw new HttpError(502, 'push_failed', result.error ?? 'The push failed');
      const now = nowIso();
      await db
        .updateTable('goals')
        .set({ pushed_at: now, pushed_ref: branch, updated_at: now })
        .where('id', '=', goal.id)
        .execute();
      await audit(scope, 'goal.pushed', { type: 'goal', id: goal.id }, { branch });
      fx.publish(scope.orgId, goal.id);
      return getGoal(scope, goal.id);
    },
  );

  /** Everything waiting for a human, oldest first. */
  app.get('/api/approvals', async (request): Promise<Approval[]> => {
    const scope = requireScope(request, db);
    const goals = await db
      .selectFrom('goals')
      .innerJoin('projects', 'projects.id', 'goals.project_id')
      .select([
        'goals.id',
        'goals.title',
        'goals.status',
        'goals.updated_at',
        'goals.created_by',
        'goals.project_id',
        'projects.name as project_name',
      ])
      .where('goals.organization_id', '=', scope.orgId)
      .where('goals.status', 'in', ['awaiting_approval', 'completed'])
      .$if(scope.projects !== null, (q) =>
        q.where('goals.project_id', 'in', idsIn(scope.projects!)),
      )
      .execute();
    const tasks = await db
      .selectFrom('tasks')
      .innerJoin('projects', 'projects.id', 'tasks.project_id')
      .leftJoin('goals', 'goals.id', 'tasks.goal_id')
      .select([
        'tasks.id',
        'tasks.title',
        'tasks.status',
        'tasks.role',
        'tasks.goal_id',
        'tasks.updated_at',
        'tasks.project_id',
        'projects.name as project_name',
        'goals.title as goal_title',
        'tasks.created_by',
        'goals.created_by as goal_creator',
        'tasks.kind',
      ])
      .where('tasks.organization_id', '=', scope.orgId)
      .where('tasks.kind', '=', 'work')
      .where('tasks.status', 'in', ['review', 'merge_conflict'])
      .$if(scope.projects !== null, (q) =>
        q.where('tasks.project_id', 'in', idsIn(scope.projects!)),
      )
      .execute();

    // Why finished work waits (D261, D262): from each task's newest run.
    const runs = tasks.length
      ? await db
          .selectFrom('executions')
          .select(['task_id', 'summary', 'tests'])
          .where(
            'task_id',
            'in',
            tasks.map((t) => t.id),
          )
          .orderBy('attempt')
          .execute()
      : [];
    const newest = new Map(runs.map((r) => [r.task_id, r]));
    const problemOf = (t: (typeof tasks)[number]): Approval['problem'] => {
      const run = newest.get(t.id);
      if (t.status !== 'review') return null;
      if (testsFailed(run?.tests)) return 'tests';
      const verdict = isCheck({ ...t, goalId: t.goal_id }) ? reviewVerdict(run?.summary) : null;
      return verdict === 'changes' || verdict === 'reject' ? 'findings' : null;
    };

    const items: Approval[] = [
      ...goals.map((g): Approval => ({
        kind: g.status === 'awaiting_approval' ? 'plan' : 'ship',
        id: `goal:${g.id}`,
        title: g.title,
        projectId: g.project_id,
        projectName: g.project_name,
        goalId: g.id,
        goalTitle: g.title,
        taskId: null,
        role: g.status === 'awaiting_approval' ? 'manager' : null,
        askedBy: g.created_by ?? null,
        since: g.updated_at,
        problem: null,
      })),
      ...tasks.map((t): Approval => ({
        kind: t.status === 'review' ? 'review' : 'conflict',
        id: `task:${t.id}`,
        title: t.title,
        projectId: t.project_id,
        projectName: t.project_name,
        goalId: t.goal_id,
        goalTitle: t.goal_title,
        taskId: t.id,
        role: t.role,
        // Whose work it is: the goal's creator, else who asked for the task.
        askedBy: t.goal_creator ?? t.created_by ?? null,
        since: t.updated_at,
        problem: problemOf(t),
      })),
    ];
    return items.sort((a, b) => a.since.localeCompare(b.since));
  });
}
