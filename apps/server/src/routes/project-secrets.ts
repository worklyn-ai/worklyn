import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { secretInputSchema, secretNameSchema, type ProjectSecret } from '@worklyn/shared';
import { requireOwner, requireScope } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import {
  deleteProjectSecret,
  listProjectSecrets,
  setProjectSecret,
} from '../services/project-secrets.js';
import type { SecretBox } from '../services/secrets.js';

type Params = { Params: { id: string; name: string } };

/** A project's secrets (D147): everyone sees names; owners set and remove values. */
export async function projectSecretRoutes(
  app: FastifyInstance,
  opts: { db: Kysely<Database>; secrets: SecretBox },
) {
  const { db, secrets } = opts;
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/secrets',
    async (request): Promise<ProjectSecret[]> =>
      listProjectSecrets(requireScope(request, db), request.params.id),
  );
  app.put<Params>('/api/projects/:id/secrets/:name', async (request, reply) => {
    const scope = requireOwner(request, db);
    const name = parse(secretNameSchema, request.params.name);
    const { value } = parse(secretInputSchema, request.body);
    await setProjectSecret(scope, secrets, request.params.id, name, value);
    reply.code(204);
  });
  app.delete<Params>('/api/projects/:id/secrets/:name', async (request, reply) => {
    await deleteProjectSecret(requireOwner(request, db), request.params.id, request.params.name);
    reply.code(204);
  });
}
