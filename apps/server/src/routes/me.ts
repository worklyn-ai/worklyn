import { publicOrigin } from '../http/security.js';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  flowOAuthStartSchema,
  gitConnectionInputSchema,
  type FolderListing,
  type MyConnections,
} from '@worklyn/shared';
import { requireScope } from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import { getMyConnections, removeConnection, saveGitConnection } from '../services/connections.js';
import type { FlowOAuth } from '../services/flow-oauth.js';
import type { FlowSync } from '../services/flow-sync.js';
import type { GithubFetch } from '../services/github.js';
import type { SecretBox } from '../services/secrets.js';
import type { WorkerHub } from '../live/worker-hub.js';
import { noOwnWorker } from '../services/workers.js';

type KindParams = { Params: { kind: string } };
// "git" is the person's git account (D80); "github" is its older name.
const kindOf = (k: string): 'flow' | 'github' => {
  if (k === 'flow') return 'flow';
  if (k === 'git' || k === 'github') return 'github';
  throw new HttpError(404, 'not_found', 'Unknown account');
};

/** Your accounts (D66): each person's own Flow and GitHub connections. */
export async function meRoutes(
  app: FastifyInstance,
  {
    db,
    secrets,
    oauth,
    sync,
    githubFetch,
    publicUrl,
    hub,
  }: {
    hub: Pick<WorkerHub, 'signInsOf' | 'listFoldersOn'>;
    db: Kysely<Database>;
    secrets: SecretBox;
    oauth: FlowOAuth;
    sync: FlowSync;
    githubFetch?: GithubFetch;
    publicUrl?: string;
  },
) {
  // Your computers online now and who they are signed in as come first (D113).
  const mine = (scope: ReturnType<typeof requireScope>) =>
    getMyConnections(scope, scope.actor.id ? hub.signInsOf(scope.actor.id) : []);

  app.get('/api/me/connections', async (request): Promise<MyConnections> =>
    mine(requireScope(request, db)),
  );

  /**
   * Browse for your project folder (D128): the folders on YOUR computer, listed by your own
   * worker, so each person picks their own clone. Names only, never file contents.
   */
  app.get<{ Querystring: { path?: string } }>(
    '/api/me/folders',
    async (request): Promise<FolderListing> => {
      const scope = requireScope(request, db);
      const path = request.query.path?.trim().slice(0, 1000) || null;
      const result = scope.actor.id ? await hub.listFoldersOn(scope.actor.id, path) : null;
      if (!result) {
        throw await noOwnWorker(scope, 'to browse its folders');
      }
      if (!result.listing) {
        throw new HttpError(400, 'invalid', result.error ?? 'That folder cannot be listed');
      }
      return result.listing;
    },
  );

  /** Sign in to Flow as yourself; Flow returns to the shared callback (integrations). */
  app.post('/api/me/connections/flow/start', async (request) => {
    const scope = requireScope(request, db);
    const { url } = parse(flowOAuthStartSchema, request.body ?? {});
    // Flow sends the browser back to the address people use Worklyn on.
    const origin = publicOrigin(request, publicUrl);
    try {
      const authorizationUrl = await oauth.start({
        url,
        redirectUri: `${origin}/api/integrations/flow/oauth/callback`,
        orgId: scope.orgId,
        userId: scope.actor.id ?? '',
        target: 'personal',
      });
      return { authorizationUrl };
    } catch (err) {
      throw new HttpError(
        400,
        'connection_failed',
        `Could not start Flow sign-in: ${err instanceof Error ? err.message : String(err)}`,
        [{ path: 'url', message: 'Check the Flow MCP server URL' }],
      );
    }
  });

  // Your git account (D80): a token for GitHub / GitLab / Gitea, or your own computer's git.
  app.put('/api/me/connections/git', async (request): Promise<MyConnections> => {
    const scope = requireScope(request, db);
    await saveGitConnection(
      scope,
      secrets,
      parse(gitConnectionInputSchema, request.body),
      githubFetch,
    );
    return mine(scope);
  });

  app.delete<KindParams>('/api/me/connections/:kind', async (request, reply) => {
    const scope = requireScope(request, db);
    await removeConnection(scope, kindOf(request.params.kind));
    if (request.params.kind === 'flow') sync.poke();
    return reply.code(204).send();
  });
}
