import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  inviteAcceptSchema,
  inviteInputSchema,
  memberUpdateSchema,
  type CreatedInvite,
  type InvitePreview,
  type Me,
  type Team,
} from '@worklyn/shared';
import type { LiveBus } from '../live/bus.js';
import type { WorkerHub } from '../live/worker-hub.js';
import { requireOwner, requireScope, setSessionCookie } from '../http/auth-plugin.js';
import { parse } from '../http/errors.js';
import { createSession, resolveSession } from '../services/identity.js';
import {
  acceptInvite,
  createInvite,
  getTeam,
  previewInvite,
  removeMember,
  revokeInvite,
  setMemberRole,
} from '../services/team.js';

type IdParams = { Params: { id: string } };
type TokenParams = { Params: { token: string } };

/** Teammates (D63): owners invite by link; invitees create their own account. */
export async function teamRoutes(
  app: FastifyInstance,
  { db, hub, bus }: { db: Kysely<Database>; hub: WorkerHub; bus: LiveBus },
) {
  // Everyone in the workspace can see who is on the team.
  app.get('/api/team', async (request): Promise<Team> => getTeam(requireScope(request, db)));

  app.post('/api/team/invites', async (request, reply): Promise<CreatedInvite> => {
    const scope = requireOwner(request, db);
    const { role } = parse(inviteInputSchema, request.body ?? {});
    reply.code(201);
    return createInvite(scope, role);
  });

  app.delete<IdParams>('/api/team/invites/:id', async (request, reply) => {
    await revokeInvite(requireOwner(request, db), request.params.id);
    return reply.code(204).send();
  });

  app.patch<IdParams>('/api/team/members/:id', async (request): Promise<Team> => {
    const scope = requireOwner(request, db);
    const { role } = parse(memberUpdateSchema, request.body);
    await setMemberRole(scope, request.params.id, role);
    return getTeam(scope);
  });

  app.delete<IdParams>('/api/team/members/:id', async (request, reply) => {
    const scope = requireOwner(request, db);
    const { revoked, shared } = await removeMember(scope, request.params.id);
    // Their computers stop at once; what ran on them carries on elsewhere (D94, D209).
    for (const id of revoked) hub.disconnect(id);
    for (const id of shared) {
      hub.setOwner(id, null);
      hub.setOnlyOwner(id, false);
    }
    bus.publish(scope.orgId, { type: 'workers.updated' });
    void hub.dispatch();
    return reply.code(204).send();
  });

  /* ---------- Public: opening an invite link ---------- */

  app.get<TokenParams>('/api/invites/:token', async (request): Promise<InvitePreview> =>
    previewInvite(db, request.params.token),
  );

  app.post<TokenParams>('/api/invites/:token/accept', async (request, reply): Promise<Me> => {
    const input = parse(inviteAcceptSchema, request.body);
    const userId = await acceptInvite(db, request.params.token, input);
    const { token } = await createSession(db, userId);
    setSessionCookie(request, reply, token);
    reply.code(201);
    return (await resolveSession(db, token))!;
  });
}
