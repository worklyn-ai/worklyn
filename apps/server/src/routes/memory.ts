import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  memoryBulkSchema,
  memoryInputSchema,
  memoryUpdateSchema,
  type Memory,
  type ProjectMap,
} from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import type { WorkerHub } from '../live/worker-hub.js';
import {
  addMemory,
  bulkMemories,
  deleteMemory,
  listMemories,
  projectMap,
  updateMemory,
} from '../services/memory.js';
import { listWorkers } from '../services/workers.js';

type IdParams = { Params: { id: string } };

/** Project memory and the project map (D70). Everyone on the team can curate memory. */
export async function memoryRoutes(
  app: FastifyInstance,
  { db, repos, hub }: { db: Kysely<Database>; repos: ServerRepos; hub: WorkerHub },
) {
  app.get<IdParams>('/api/projects/:id/memories', async (request): Promise<Memory[]> =>
    listMemories(requireScope(request, db), request.params.id),
  );

  app.post<IdParams>('/api/projects/:id/memories', async (request, reply): Promise<Memory> => {
    const scope = requireScope(request, db);
    const input = parse(memoryInputSchema, request.body);
    reply.code(201);
    return addMemory(scope, request.params.id, input);
  });

  app.patch<IdParams>('/api/memories/:id', async (request): Promise<Memory> =>
    updateMemory(
      requireScope(request, db),
      request.params.id,
      parse(memoryUpdateSchema, request.body),
    ),
  );

  /** Keep or remove many memories at once (D142). */
  app.post<IdParams>('/api/projects/:id/memories/bulk', async (request) =>
    bulkMemories(
      requireScope(request, db),
      request.params.id,
      parse(memoryBulkSchema, request.body),
    ),
  );

  app.delete<IdParams>('/api/memories/:id', async (request, reply) => {
    await deleteMemory(requireScope(request, db), request.params.id);
    return reply.code(204).send();
  });

  app.get<IdParams>('/api/projects/:id/map', async (request): Promise<ProjectMap> => {
    const scope = requireScope(request, db);
    const online = (await listWorkers(scope, hub))
      .filter((w) => w.online)
      .map((w) => ({ id: w.id, name: w.name }));
    return projectMap(scope, repos, online, request.params.id);
  });
}
