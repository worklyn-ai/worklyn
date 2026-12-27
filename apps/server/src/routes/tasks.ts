import type { FastifyInstance } from 'fastify';
import { deleteTask } from '../services/deletion.js';
import { tellDeleted } from '../services/notifications.js';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  retryInputSchema,
  taskAiInputSchema,
  taskInputSchema,
  type Person,
  type Task,
  type TaskPage,
  assignInputSchema,
} from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import type { ServerRepos } from '../live/server-repos.js';
import { checkBase } from '../services/base-branch.js';
import { announceAssignment, assignTask } from '../services/assign.js';
import type { WorkerHub } from '../live/worker-hub.js';
import { audit } from '../services/context.js';
import {
  ACTIVE_EXECUTION,
  createTask,
  getTask,
  listExecutionEvents,
  listTasks,
  retryTask,
  setTaskAi,
  countTasks,
  taskPeople,
  tasksOfAgent,
  pageTasks,
} from '../services/tasks.js';

type IdParams = { Params: { id: string } };

export async function taskRoutes(
  app: FastifyInstance,
  {
    db,
    hub,
    bus,
    repos,
  }: { db: Kysely<Database>; hub: WorkerHub; bus: LiveBus; repos: ServerRepos },
) {
  app.get<{ Querystring: { projectId?: string } }>('/api/tasks', async (request): Promise<Task[]> =>
    listTasks(requireScope(request, db), request.query.projectId),
  );

  // One page of tasks with filters (D84, D108): ?status=a,b&q=text&projectId=&askedBy=&agent=&limit=&offset=
  app.get<{
    Querystring: {
      status?: string;
      q?: string;
      projectId?: string;
      askedBy?: string;
      agent?: string;
      limit?: string;
      offset?: string;
    };
  }>('/api/tasks/page', async (request): Promise<TaskPage> => {
    const { status, q, projectId, askedBy, agent, limit, offset } = request.query;
    const scope = requireScope(request, db);
    const num = (v: string | undefined, d: number, max: number) =>
      Math.min(max, Math.max(0, Number.parseInt(v ?? '', 10) || d));
    return pageTasks(scope, {
      ...(projectId && { projectId }),
      ...(askedBy && { askedBy }),
      ...(agent && { agent: await tasksOfAgent(scope, agent) }),
      ...(status && { statuses: status.split(',').filter(Boolean).slice(0, 10) }),
      ...(q?.trim() && { search: q.trim().slice(0, 200) }),
      limit: num(limit, 20, 100) || 20,
      offset: num(offset, 0, 1_000_000),
    });
  });

  app.get<{ Querystring: { projectId?: string; askedBy?: string; agent?: string } }>(
    '/api/tasks/counts',
    async (request): Promise<Record<string, number>> => {
      const { projectId, askedBy, agent } = request.query;
      const scope = requireScope(request, db);
      return countTasks(scope, {
        ...(projectId && { projectId }),
        ...(askedBy && { askedBy }),
        ...(agent && { agent: await tasksOfAgent(scope, agent) }),
      });
    },
  );

  // Who is involved in a task (D108).
  app.get<IdParams>('/api/tasks/:id/people', async (request): Promise<Person[]> =>
    taskPeople(requireScope(request, db), request.params.id),
  );

  app.post('/api/tasks', async (request, reply): Promise<Task> => {
    const scope = requireScope(request, db);
    const input = parse(taskInputSchema, request.body);
    const task = await createTask(scope, {
      ...input,
      baseBranch: await checkBase(scope, repos, input.projectId, input.baseBranch),
    });
    await announceAssignment(scope, bus, { what: 'task', id: task.id });
    bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });
    void hub.dispatch();
    reply.code(201);
    return task;
  });

  app.get<IdParams>('/api/tasks/:id', async (request): Promise<Task> =>
    getTask(requireScope(request, db), request.params.id),
  );

  app.get<IdParams & { Querystring: { after?: string } }>(
    '/api/tasks/:id/events',
    async (request) => {
      const after = request.query.after === undefined ? -1 : Number(request.query.after);
      return listExecutionEvents(
        requireScope(request, db),
        request.params.id,
        Number.isFinite(after) ? after : -1,
      );
    },
  );

  // Delete a task made by mistake (D74); a running agent is stopped first.
  app.delete<IdParams>('/api/tasks/:id', async (request, reply) => {
    const scope = requireScope(request, db);
    await deleteTask(scope, (id) => hub.cancel(id), request.params.id);
    await tellDeleted(db, bus, scope.orgId, `/tasks/${request.params.id}`);
    bus.publish(scope.orgId, { type: 'task.updated', taskId: request.params.id });
    return reply.code(204).send();
  });

  /** Who runs the task (D183): an owner picks a teammate; that person can hand it back. */
  app.put<IdParams>('/api/tasks/:id/assignee', async (request): Promise<Task> => {
    const scope = requireScope(request, db);
    const { assigneeId } = parse(assignInputSchema, request.body);
    await assignTask(scope, bus, request.params.id, assigneeId, repos);
    void hub.dispatch();
    return getTask(scope, request.params.id);
  });

  app.post<IdParams>('/api/tasks/:id/cancel', async (request): Promise<Task> => {
    const scope = requireScope(request, db);
    const task = await getTask(scope, request.params.id);
    const e = task.latestExecution;
    if (!e || !(ACTIVE_EXECUTION as readonly string[]).includes(e.status)) {
      throw new HttpError(409, 'invalid_state', 'This task is not running');
    }
    await hub.cancel(e.id);
    await audit(scope, 'task.cancel_requested', { type: 'task', id: task.id });
    return getTask(scope, task.id);
  });

  /** Pick the AI and model for a task's next runs (D96). */
  app.put<IdParams>('/api/tasks/:id/ai', async (request): Promise<Task> => {
    const scope = requireScope(request, db);
    const { ai } = parse(taskAiInputSchema, request.body);
    if (!(await setTaskAi(scope, request.params.id, ai))) {
      throw new HttpError(404, 'not_found', 'Task not found');
    }
    bus.publish(scope.orgId, { type: 'task.updated', taskId: request.params.id });
    void hub.dispatch();
    return getTask(scope, request.params.id);
  });

  app.post<IdParams>('/api/tasks/:id/retry', async (request): Promise<Task> => {
    const scope = requireScope(request, db);
    const { onMyMachine } = parse(retryInputSchema, request.body ?? {});
    const task = await retryTask(scope, request.params.id, { onMyMachine });
    bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });
    void hub.dispatch();
    return task;
  });

  /**
   * "Move to my machine" (D139): your task is running on someone else's machine; stop it there
   * with its work saved on the task branch, then carry on on your own machine, from that work.
   */
  app.post<IdParams>('/api/tasks/:id/move-to-me', async (request): Promise<Task> => {
    const scope = requireScope(request, db);
    const me = scope.actor.id;
    const task = await getTask(scope, request.params.id);
    const run = task.latestExecution;
    if (task.kind !== 'work' || !run || !['queued', 'leased', 'running'].includes(run.status)) {
      throw new HttpError(409, 'invalid_state', 'Only a task that is waiting or running can move');
    }
    if (!me || task.askedBy !== me) {
      throw new HttpError(
        403,
        'forbidden',
        'Only the person whose task it is can move it to their machine',
      );
    }
    if (run.workerOwnerId === me) {
      throw new HttpError(409, 'invalid_state', 'It is already running on your machine');
    }
    const mine = await db
      .selectFrom('workers')
      .select('id')
      .where('organization_id', '=', scope.orgId)
      .where('owner_user_id', '=', me)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    if (!mine) {
      throw new HttpError(
        409,
        'no_machine',
        'You have no machine of your own yet. Add one on the Workers page.',
      );
    }

    let saved = false;
    if (run.status !== 'queued') {
      saved = await hub.stopAndSave(run.id);
      const after = await getTask(scope, task.id);
      if (after.status !== 'cancelled' && after.status !== 'failed') {
        throw new HttpError(
          409,
          'invalid_state',
          "It couldn't be stopped in time. Try again in a moment.",
        );
      }
    }
    const moved = await retryTask(scope, task.id, { onMyMachine: true });
    await audit(scope, 'task.moved_to_owner', { type: 'task', id: task.id }, { saved });
    bus.publish(scope.orgId, { type: 'task.updated', taskId: task.id });
    void hub.dispatch();
    return moved;
  });
}
