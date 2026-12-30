import type { FastifyInstance } from 'fastify';
import type { WorkerHub } from '../live/worker-hub.js';
import { deleteGoal } from '../services/deletion.js';
import { tellDeleted } from '../services/notifications.js';
import { announceAssignment, assignGoal } from '../services/assign.js';
import { recordHumanVerdict } from '../services/clone.js';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  approvePlanSchema,
  goalInputSchema,
  goalTaskInputSchema,
  goalTaskUpdateSchema,
  goalUpdateSchema,
  regeneratePlanSchema,
  type Goal,
  type GoalPage,
  type Task,
  assignInputSchema,
} from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { assertNotPlan, getTask } from '../services/tasks.js';
import { parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import { acceptTask } from '../services/accept.js';
import { checkBase } from '../services/base-branch.js';
import {
  addGoalTask,
  removeGoalTask,
  repairFindings,
  setGoalTokenLimit,
  setGoalAutoMerge,
  updateGoalTask,
} from '../services/goal-edits.js';
import {
  approvePlan,
  createGoal,
  getGoal,
  listGoals,
  pageGoals,
  regeneratePlan,
  type GoalEffects,
} from '../services/goals.js';

type IdParams = { Params: { id: string } };

export async function goalRoutes(
  app: FastifyInstance,
  {
    db,
    bus,
    fx,
    repos,
    hub,
  }: {
    db: Kysely<Database>;
    bus: LiveBus;
    fx: GoalEffects;
    repos: ServerRepos;
    hub: Pick<WorkerHub, 'cancel'>;
  },
) {
  // Delete a goal made by mistake, with its plan and tasks (D74).
  app.delete<{ Params: { id: string } }>('/api/goals/:id', async (request, reply) => {
    const scope = requireScope(request, db);
    await deleteGoal(scope, (id) => hub.cancel(id), request.params.id);
    await tellDeleted(db, bus, scope.orgId, `/goals/${request.params.id}`);
    bus.publish(scope.orgId, { type: 'goal.updated', goalId: request.params.id });
    return reply.code(204).send();
  });

  app.get('/api/goals', async (request): Promise<Goal[]> => listGoals(requireScope(request, db)));

  app.get<{ Querystring: { projectId?: string; limit?: string; offset?: string } }>(
    '/api/goals/page',
    async (request): Promise<GoalPage> => {
      const { projectId, limit, offset } = request.query;
      return pageGoals(requireScope(request, db), {
        ...(projectId && { projectId }),
        limit: Math.min(100, Math.max(1, Math.trunc(Number(limit)) || 10)),
        offset: Math.max(0, Math.trunc(Number(offset)) || 0),
      });
    },
  );

  app.post('/api/goals', async (request, reply): Promise<Goal> => {
    const scope = requireScope(request, db);
    const input = parse(goalInputSchema, request.body);
    const goal = await createGoal(scope, {
      ...input,
      baseBranch: await checkBase(scope, repos, input.projectId, input.baseBranch),
    });
    await announceAssignment(scope, bus, { what: 'goal', id: goal.id });
    fx.publish(scope.orgId, goal.id);
    fx.dispatch();
    reply.code(201);
    return goal;
  });

  /** Who runs the goal's tasks (D183): an owner picks a teammate; that person can hand it back. */
  app.put<IdParams>('/api/goals/:id/assignee', async (request): Promise<Goal> => {
    const scope = requireScope(request, db);
    const { assigneeId } = parse(assignInputSchema, request.body);
    await assignGoal(scope, bus, request.params.id, assigneeId, repos);
    fx.dispatch();
    return getGoal(scope, request.params.id);
  });

  app.get<IdParams>('/api/goals/:id', async (request): Promise<Goal> =>
    getGoal(requireScope(request, db), request.params.id),
  );

  app.post<IdParams>('/api/goals/:id/approve', async (request): Promise<Goal> => {
    const scope = requireScope(request, db);
    const { plan, autoMerge } = parse(approvePlanSchema, request.body ?? {});
    return approvePlan(scope, fx, request.params.id, plan, autoMerge);
  });

  app.post<IdParams>('/api/goals/:id/regenerate', async (request): Promise<Goal> => {
    const scope = requireScope(request, db);
    const { feedback } = parse(regeneratePlanSchema, request.body ?? {});
    return regeneratePlan(scope, fx, request.params.id, feedback);
  });

  /* Changing a goal while it runs (D102): only work that has not started changes. */
  type GoalTaskParams = { Params: { id: string; taskId: string } };

  app.patch<IdParams>('/api/goals/:id', async (request): Promise<Goal> => {
    const scope = requireScope(request, db);
    const { autoMerge, tokenLimit } = parse(goalUpdateSchema, request.body);
    if (tokenLimit !== undefined) {
      await setGoalTokenLimit(scope, fx, request.params.id, tokenLimit);
    }
    return autoMerge === undefined
      ? getGoal(scope, request.params.id)
      : setGoalAutoMerge(scope, fx, request.params.id, autoMerge);
  });

  app.post<IdParams>('/api/goals/:id/tasks', async (request, reply): Promise<Goal> => {
    const { attachmentIds, ...task } = parse(goalTaskInputSchema, request.body);
    const goal = await addGoalTask(
      requireScope(request, db),
      fx,
      request.params.id,
      task,
      attachmentIds,
    );
    reply.code(201);
    return goal;
  });

  app.patch<GoalTaskParams>('/api/goals/:id/tasks/:taskId', async (request): Promise<Goal> =>
    updateGoalTask(
      requireScope(request, db),
      fx,
      request.params.id,
      request.params.taskId,
      parse(goalTaskUpdateSchema, request.body),
    ),
  );

  app.delete<GoalTaskParams>('/api/goals/:id/tasks/:taskId', async (request): Promise<Goal> =>
    removeGoalTask(
      requireScope(request, db),
      fx,
      (id) => hub.cancel(id),
      request.params.id,
      request.params.taskId,
    ),
  );

  /** QA found problems (D261): a developer repairs them, then QA looks again. */
  app.post<IdParams>('/api/tasks/:id/repair', async (request): Promise<Goal> => {
    const scope = requireScope(request, db);
    const goal = await repairFindings(scope, fx, request.params.id);
    bus.publish(scope.orgId, { type: 'task.updated', taskId: request.params.id });
    return goal;
  });

  /**
   * Human accepts a task's result (D17). Goal tasks are merged into the goal branch
   * (never the default branch), which unlocks their dependents.
   */
  app.post<IdParams>('/api/tasks/:id/accept', async (request): Promise<Task> => {
    const scope = requireScope(request, db);
    assertNotPlan(await getTask(scope, request.params.id));
    // Compared with your clone's verdict (D185), before the accept changes the task.
    await recordHumanVerdict(scope, request.params.id, 'accept');
    return acceptTask({ db, bus, fx, repos }, scope, request.params.id);
  });
}
