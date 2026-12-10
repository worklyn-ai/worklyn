import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  checkMyFolderInputSchema,
  cloneMyFolderInputSchema,
  myFolderInputSchema,
  type MyProjectFolders,
  type MyFolder,
  type ProjectSource,
} from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import type { WorkerHub } from '../live/worker-hub.js';
import { audit } from '../services/context.js';
import {
  checkMyFolder,
  cloneMyFolder,
  myFolders,
  projectSource,
  saveMyFolder,
} from '../services/my-folder.js';

type IdParams = { Params: { id: string } };

/** Set a project up on your own computer (D132), through your own worker. */
export async function myFolderRoutes(
  app: FastifyInstance,
  {
    db,
    repos,
    hub,
  }: { db: Kysely<Database>; repos: ServerRepos; hub: Pick<WorkerHub, 'setupProjectOn'> },
) {
  /** Your project folders on your computer (D134): project id → folder. */
  app.get('/api/me/project-folders', async (request): Promise<MyProjectFolders> =>
    myFolders(requireScope(request, db)),
  );

  /** Set or forget where a project is on your computer (D134). */
  app.put<IdParams>('/api/projects/:id/my-folder', async (request, reply) => {
    const { folder } = parse(myFolderInputSchema, request.body);
    await saveMyFolder(requireScope(request, db), request.params.id, folder);
    return reply.code(204).send();
  });

  app.get<IdParams>('/api/projects/:id/source', async (request): Promise<ProjectSource> =>
    projectSource(requireScope(request, db), request.params.id),
  );

  app.post<IdParams>('/api/projects/:id/my-folder/check', async (request): Promise<MyFolder> => {
    const { folder } = parse(checkMyFolderInputSchema, request.body);
    return checkMyFolder(requireScope(request, db), repos, hub, request.params.id, folder);
  });

  app.post<IdParams>('/api/projects/:id/my-folder/clone', async (request): Promise<MyFolder> => {
    const scope = requireScope(request, db);
    const { parent, name } = parse(cloneMyFolderInputSchema, request.body);
    const made = await cloneMyFolder(scope, repos, hub, request.params.id, parent, name);
    await audit(
      scope,
      'project.cloned_to_computer',
      { type: 'project', id: request.params.id },
      {},
    );
    return made;
  });
}
