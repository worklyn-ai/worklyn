import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  shareInputSchema,
  type CreatedShareLink,
  type ShareLink,
  type SharedView,
} from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import {
  createShareLink,
  deleteShareLink,
  listShareLinks,
  openShareLink,
  type ShareKind,
} from '../services/share-links.js';

const kindOf = (k: string): ShareKind => {
  if (k === 'tasks') return 'task';
  if (k === 'goals') return 'goal';
  throw new HttpError(404, 'not_found', 'Not found');
};

/** Read-only guest links (D150). */
export async function shareLinkRoutes(
  app: FastifyInstance,
  { db, repos }: { db: Kysely<Database>; repos: ServerRepos },
) {
  for (const plural of ['tasks', 'goals'] as const) {
    const kind = kindOf(plural);
    type P = { Params: { id: string } };
    app.get<P>(`/api/${plural}/:id/share`, async (request): Promise<ShareLink[]> =>
      listShareLinks(requireScope(request, db), kind, request.params.id),
    );
    app.post<P>(`/api/${plural}/:id/share`, async (request, reply): Promise<CreatedShareLink> => {
      const { days } = parse(shareInputSchema, request.body);
      reply.code(201);
      return createShareLink(requireScope(request, db), kind, request.params.id, days);
    });
  }
  app.delete<{ Params: { linkId: string } }>('/api/share-links/:linkId', async (request, reply) => {
    await deleteShareLink(requireScope(request, db), request.params.linkId);
    reply.code(204);
  });

  // Public: no account. The link itself is the key.
  app.get<{ Params: { token: string } }>(
    '/api/public/share/:token',
    async (request, reply): Promise<SharedView> => {
      reply.header('cache-control', 'no-store');
      reply.header('x-robots-tag', 'noindex');
      return openShareLink(db, repos, request.params.token);
    },
  );
}
