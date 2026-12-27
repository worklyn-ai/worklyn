import type { ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  isBuilder,
  workerInputSchema,
  workerUpdateSchema,
  type EnrolledWorker,
  type LiveEvent,
  type Worker,
} from '@worklyn/shared';
import { onlyAsks, requireOwner, requireScope } from '../http/auth-plugin.js';
import type { LiveBus } from '../live/bus.js';
import type { HubSocket, WorkerHub } from '../live/worker-hub.js';
import {
  opens,
  projectOf,
  projectsOf,
  requestProjectsOf,
  seesRequest,
} from '../services/access.js';
import { audit } from '../services/context.js';
import { resolveSession } from '../services/identity.js';
import { withoutBlock } from '../services/request-chat.js';
import { taskAudience } from '../services/tasks.js';
import {
  createRemoteWorker,
  listWorkers,
  revokeWorker,
  updateWorker,
} from '../services/workers.js';
import { HttpError, notFound, parse } from '../http/errors.js';

export async function liveRoutes(
  app: FastifyInstance,
  { db, hub, bus }: { db: Kysely<Database>; hub: WorkerHub; bus: LiveBus },
) {
  // Who may see each task's live activity; settled answers are kept (they never change).
  const audiences = new Map<string, Awaited<ReturnType<typeof taskAudience>>>();
  const audienceOf = async (taskId: string) => {
    const known = audiences.get(taskId);
    if (known) return known;
    const audience = await taskAudience(db, taskId);
    if (audience.kind !== 'unknown') {
      if (audiences.size > 5_000) audiences.clear();
      audiences.set(taskId, audience);
    }
    return audience;
  };

  // Which project each task, goal and chat belongs to (D217): that never changes.
  const projectOfEvent = new Map<string, string>();
  const hiddenFrom = async (projects: string[], event: LiveEvent): Promise<boolean> => {
    const [subject, id] =
      'taskId' in event
        ? (['task', event.taskId] as const)
        : 'goalId' in event
          ? (['goal', event.goalId] as const)
          : 'conversationId' in event
            ? (['conversation', event.conversationId] as const)
            : 'requestId' in event
              ? (['request', event.requestId] as const)
              : [null, ''];
    if (!subject) return false;
    let project = projectOfEvent.get(id) ?? null;
    if (!project) {
      project = await projectOf(db, subject, id);
      // Deleted by now: only its id is told, so lists refresh.
      if (!project) return event.type.startsWith('execution.');
      if (projectOfEvent.size > 5_000) projectOfEvent.clear();
      projectOfEvent.set(id, project);
    }
    return !projects.includes(project);
  };

  /**
   * What the page of a Business person (D218) or a client (D224) hears: their Inbox and answers,
   * and the requests they can open. Never what agents do, nor the developers' notes at the end of an answer.
   */
  const forAsker = async (
    event: LiveEvent,
    me: string | null,
    asks: string[] | null,
  ): Promise<LiveEvent | null> => {
    switch (event.type) {
      case 'team.updated':
        return event;
      case 'inbox.updated':
        return event.userId === me ? event : null;
      case 'request.updated': {
        const project = await projectOf(db, 'request', event.requestId);
        // Deleted by now: only its id is told, so lists refresh.
        if (!project) return event;
        return opens(asks, project) && (await seesRequest(db, me, event.requestId)) ? event : null;
      }
      case 'chat.updated': {
        const chat = await db
          .selectFrom('conversations')
          .select('created_by')
          .where('id', '=', event.conversationId)
          .executeTakeFirst();
        return chat?.created_by === me ? event : null;
      }
      case 'execution.partial': {
        const audience = await audienceOf(event.taskId);
        return audience.kind === 'only' && audience.userId === me
          ? { ...event, text: withoutBlock(event.text) }
          : null;
      }
      default:
        return null;
    }
  };
  /** Someone removed meanwhile counts as well: they hear the least. */
  const onlyAsksNow = async (userId: string | null) =>
    !isBuilder(
      (
        await db
          .selectFrom('users')
          .select('role')
          .where('id', '=', userId ?? '')
          .executeTakeFirst()
      )?.role,
    );

  // An open page keeps its stream for good: without this, stopping waits for every tab to close.
  const streams = new Set<ServerResponse>();
  app.addHook('preClose', async () => {
    for (const res of streams) res.end(() => res.destroy());
  });

  /** Server-sent events for the UI (one-way, cookie-authenticated, auto-reconnecting). */
  app.get('/api/events', async (request, reply) => {
    const scope = requireScope(request, db);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    streams.add(res);
    // A private chat's answer and activity only go to the person who asked (D76, D95).
    // Events are written in order, each after its visibility check.
    const me = scope.actor.id;
    let projects = scope.projects;
    let asker = onlyAsks(request);
    let queue = Promise.resolve();
    const session = request.sessionToken;
    // It may be closed while an event was being checked.
    const send = (text: string) => !res.writableEnded && res.write(text);
    const stillIn = async () => !session || !!(await resolveSession(db, session));
    const unsubscribe = bus.subscribe(scope.orgId, (event) => {
      // A browser that reads slowly: skip live text (the next one carries all of it) rather
      // than buffer it without limit.
      if (event.type === 'execution.partial' && res.writableLength > 256 * 1024) return;
      queue = queue
        .then(async () => {
          // Someone's access changed: maybe this person's, from here on.
          if (event.type === 'team.updated') {
            if (!(await stillIn())) return stop();
            asker = await onlyAsksNow(me);
            projects = asker && me ? await requestProjectsOf(db, me) : await projectsOf(db, me);
          }
          if (asker) {
            const told = await forAsker(event, me, projects);
            if (told) send(`data: ${JSON.stringify(told)}\n\n`);
            return;
          }
          if (projects && (await hiddenFrom(projects, event))) return;
          if (event.type === 'execution.event' || event.type === 'execution.partial') {
            const audience = await audienceOf(event.taskId);
            if (audience.kind === 'unknown') return;
            if (audience.kind === 'only' && audience.userId !== me) return;
          }
          send(`data: ${JSON.stringify(event)}\n\n`);
        })
        .catch(() => undefined);
    });
    // Signed out elsewhere, or a new password (D250): the open page stops hearing too.
    const ping = setInterval(() => {
      void stillIn().then(
        (yes) => {
          if (!yes) stop();
          else send(': ping\n\n');
        },
        () => undefined,
      );
    }, 25_000);
    const stop = () => {
      clearInterval(ping);
      unsubscribe();
      streams.delete(res);
      if (!res.writableEnded) res.end();
    };
    request.raw.on('close', stop);
  });

  app.get('/api/workers', async (request): Promise<Worker[]> =>
    listWorkers(requireScope(request, db), hub),
  );

  /** Add a remote worker; the response carries its credential (shown once). */
  app.post('/api/workers', async (request, reply): Promise<EnrolledWorker> => {
    const scope = requireOwner(request, db);
    const input = parse(workerInputSchema, request.body);
    const { workerId, token } = await createRemoteWorker(scope, input);
    await audit(scope, 'worker.created', { type: 'worker', id: workerId }, { name: input.name });
    const worker = (await listWorkers(scope, hub)).find((w) => w.id === workerId);
    if (!worker) throw new HttpError(500, 'internal_error', 'Worker not found after creation');
    bus.publish(scope.orgId, { type: 'workers.updated' });
    reply.code(201);
    return { worker, token };
  });

  /**
   * Rename a worker or change how many agents it runs at once (owners). People may also set
   * how their own machine works (D82): its name (D99), capacity and "only my tasks".
   */
  app.patch<{ Params: { id: string } }>('/api/workers/:id', async (request): Promise<Worker> => {
    const scope = requireScope(request, db);
    const input = parse(workerUpdateSchema, request.body);
    if (request.me!.user.role !== 'owner') {
      const mine = (await listWorkers(scope, hub)).find((w) => w.id === request.params.id);
      const ownFields = input.ownerUserId === undefined;
      if (!mine || mine.owner?.id !== scope.actor.id || !ownFields) {
        throw new HttpError(403, 'forbidden', 'Only owners can change this worker');
      }
    }
    if (!(await updateWorker(scope, request.params.id, input))) throw notFound('Worker');
    if (input.maxConcurrency !== undefined) {
      hub.setCapacity(request.params.id, input.maxConcurrency);
    }
    if (input.ownerUserId !== undefined) hub.setOwner(request.params.id, input.ownerUserId);
    if (input.name !== undefined) hub.setName(request.params.id, input.name);
    if (input.onlyOwnerTasks !== undefined) {
      hub.setOnlyOwner(request.params.id, input.onlyOwnerTasks);
    }
    await audit(scope, 'worker.updated', { type: 'worker', id: request.params.id }, input);
    bus.publish(scope.orgId, { type: 'workers.updated' });
    const worker = (await listWorkers(scope, hub)).find((w) => w.id === request.params.id);
    if (!worker) throw notFound('Worker');
    return worker;
  });

  /** Revoke a remote worker: its credential stops working and it is disconnected. */
  app.delete<{ Params: { id: string } }>('/api/workers/:id', async (request, reply) => {
    const scope = requireOwner(request, db);
    if (!(await revokeWorker(scope, request.params.id))) throw notFound('Remote worker');
    hub.disconnect(request.params.id);
    await audit(scope, 'worker.revoked', { type: 'worker', id: request.params.id });
    bus.publish(scope.orgId, { type: 'workers.updated' });
    return reply.code(204).send();
  });

  /** Workers connect outbound and authenticate with their first "hello" message. */
  app.get('/api/worker/ws', { websocket: true }, (socket) => {
    hub.handleSocket(socket as unknown as HubSocket);
  });
}
