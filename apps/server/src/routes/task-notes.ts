import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { taskNoteInputSchema, type TaskNote } from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import { addTaskNote, deleteTaskNote, listTaskNotes } from '../services/task-notes.js';

/** Notes for an agent while it runs (D148). */
export async function taskNoteRoutes(
  app: FastifyInstance,
  { db, bus }: { db: Kysely<Database>; bus: LiveBus },
) {
  app.get<{ Params: { id: string } }>(
    '/api/tasks/:id/notes',
    async (request): Promise<TaskNote[]> =>
      listTaskNotes(requireScope(request, db), request.params.id),
  );
  app.post<{ Params: { id: string } }>('/api/tasks/:id/notes', async (request, reply) => {
    const scope = requireScope(request, db);
    const { text, attachmentIds } = parse(taskNoteInputSchema, request.body);
    await addTaskNote(scope, request.params.id, text, attachmentIds);
    bus.publish(scope.orgId, { type: 'task.updated', taskId: request.params.id });
    reply.code(201);
    return listTaskNotes(scope, request.params.id);
  });
  app.delete<{ Params: { id: string; noteId: string } }>(
    '/api/tasks/:id/notes/:noteId',
    async (request, reply) => {
      const scope = requireScope(request, db);
      await deleteTaskNote(
        scope,
        request.params.id,
        request.params.noteId,
        request.me!.user.role === 'owner',
      );
      bus.publish(scope.orgId, { type: 'task.updated', taskId: request.params.id });
      reply.code(204);
    },
  );
}
