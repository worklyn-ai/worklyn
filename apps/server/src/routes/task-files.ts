import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { TaskDiff, TaskFile } from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { HttpError } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import { readTaskDiff, readTaskFile } from '../services/task-files.js';
import { listAttempts, restoreAttempt } from '../services/checkpoints.js';

/** Files as a task's agent left them, for the console's file viewer (D125). */
export async function taskFileRoutes(
  app: FastifyInstance,
  {
    db,
    repos,
    onChange,
  }: {
    db: Kysely<Database>;
    repos: ServerRepos;
    /** A task changed (D156): tell open pages. */
    onChange?: (orgId: string, taskId: string) => void;
  },
) {
  app.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    '/api/tasks/:id/file',
    async (request): Promise<TaskFile> =>
      readTaskFile(requireScope(request, db), repos, request.params.id, request.query.path ?? ''),
  );

  /** The task's changes as a diff, to review line by line (D145). */
  app.get<{ Params: { id: string } }>('/api/tasks/:id/diff', async (request): Promise<TaskDiff> =>
    readTaskDiff(requireScope(request, db), repos, request.params.id),
  );

  /** Checkpoints (D156): the task's attempts, and going back to one. */
  app.get<{ Params: { id: string } }>('/api/tasks/:id/attempts', async (request) =>
    listAttempts(requireScope(request, db), request.params.id),
  );
  app.post<{ Params: { id: string }; Body: { attempt?: number } }>(
    '/api/tasks/:id/restore',
    async (request, reply) => {
      const scope = requireScope(request, db);
      const attempt = Number(request.body?.attempt);
      if (!Number.isInteger(attempt) || attempt < 1) {
        throw new HttpError(400, 'invalid', 'Which attempt?');
      }
      await restoreAttempt(scope, repos, request.params.id, attempt);
      onChange?.(scope.orgId, request.params.id);
      reply.code(204);
    },
  );
}
