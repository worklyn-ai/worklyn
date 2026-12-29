import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  businessMessagesSchema,
  clientRequestsInputSchema,
  inviteAcceptSchema,
  inviteInputSchema,
  memberProjectsSchema,
  memberUpdateSchema,
  passwordResetInputSchema,
  requestAssignInputSchema,
  type CreatedInvite,
  type CreatedPasswordReset,
  type InvitePreview,
  type Me,
  type Team,
} from '@worklyn/shared';
import type { LiveBus } from '../live/bus.js';
import type { WorkerHub } from '../live/worker-hub.js';
import { LoginLimiter, requireOwner, requireScope, setSessionCookie } from '../http/auth-plugin.js';
import { HttpError, parse } from '../http/errors.js';
import type { Scope } from '../services/context.js';
import { createSession, resolveSession } from '../services/identity.js';
import { createReset } from '../services/password-resets.js';
import { passUnchecked } from '../services/requests.js';
import {
  acceptInvite,
  createInvite,
  getTeam,
  previewInvite,
  removeMember,
  revokeInvite,
  setBusinessMessages,
  setClientRequests,
  setRequestAssign,
  setMemberDecides,
  setMemberProjects,
  setMemberRole,
  settleAccess,
} from '../services/team.js';

type IdParams = { Params: { id: string } };
type TokenParams = { Params: { token: string } };

/** Teammates (D63): owners invite by link; invitees create their own account. */
export async function teamRoutes(
  app: FastifyInstance,
  { db, hub, bus }: { db: Kysely<Database>; hub: WorkerHub; bus: LiveBus },
) {
  /** Someone's projects may have changed (D217): what they see, and what may run where. */
  const accessChanged = async (scope: Scope, userId: string) => {
    await settleAccess(scope, userId, (id) => hub.cancel(id));
    await passUnchecked(scope, bus);
    for (const type of ['team.updated', 'automations.updated'] as const) {
      bus.publish(scope.orgId, { type });
    }
    void hub.dispatch();
  };

  /** Their computers stop at once; what ran on them carries on elsewhere (D94, D209). */
  const computersLeft = (scope: Scope, c: { revoked: string[]; shared: string[] }) => {
    for (const id of c.revoked) hub.disconnect(id);
    for (const id of c.shared) {
      hub.setOwner(id, null);
      hub.setOnlyOwner(id, false);
    }
    bus.publish(scope.orgId, { type: 'workers.updated' });
  };

  // Everyone in the workspace can see who is on the team.
  app.get('/api/team', async (request): Promise<Team> => getTeam(requireScope(request, db)));

  app.post('/api/team/invites', async (request, reply): Promise<CreatedInvite> => {
    const scope = requireOwner(request, db);
    const { role, projectIds, client } = parse(inviteInputSchema, request.body ?? {});
    reply.code(201);
    return createInvite(scope, role, projectIds, client);
  });

  app.delete<IdParams>('/api/team/invites/:id', async (request, reply) => {
    await revokeInvite(requireOwner(request, db), request.params.id);
    return reply.code(204).send();
  });

  app.patch<IdParams>('/api/team/members/:id', async (request): Promise<Team> => {
    const scope = requireOwner(request, db);
    const { role, canDecide } = parse(memberUpdateSchema, request.body);
    if (role) computersLeft(scope, await setMemberRole(scope, request.params.id, role));
    if (canDecide !== undefined) await setMemberDecides(scope, request.params.id, canDecide);
    await accessChanged(scope, request.params.id);
    return getTeam(scope);
  });

  app.put('/api/team/business-messages', async (request): Promise<Team> => {
    const scope = requireOwner(request, db);
    await setBusinessMessages(scope, parse(businessMessagesSchema, request.body).limit);
    bus.publish(scope.orgId, { type: 'team.updated' });
    return getTeam(scope);
  });

  /** Who gets clients' requests first (D230). */
  app.put('/api/team/client-requests', async (request): Promise<Team> => {
    const scope = requireOwner(request, db);
    await setClientRequests(scope, parse(clientRequestsInputSchema, request.body).first);
    await passUnchecked(scope, bus);
    bus.publish(scope.orgId, { type: 'team.updated' });
    return getTeam(scope);
  });

  /** Who handles a new request (D253). */
  app.put('/api/team/request-assign', async (request): Promise<Team> => {
    const scope = requireOwner(request, db);
    await setRequestAssign(scope, parse(requestAssignInputSchema, request.body).assign);
    bus.publish(scope.orgId, { type: 'team.updated' });
    return getTeam(scope);
  });

  /** Which projects a member can open (D217). */
  app.put<IdParams>('/api/team/members/:id/projects', async (request): Promise<Team> => {
    const scope = requireOwner(request, db);
    const { projectIds } = parse(memberProjectsSchema, request.body);
    await setMemberProjects(scope, request.params.id, projectIds);
    await accessChanged(scope, request.params.id);
    return getTeam(scope);
  });

  /** A link for someone who forgot their password (D250). The owner gives their own again. */
  const guesses = new LoginLimiter(5);
  app.post<IdParams>(
    '/api/team/members/:id/password-reset',
    async (request, reply): Promise<CreatedPasswordReset> => {
      const scope = requireOwner(request, db);
      const { password } = parse(passwordResetInputSchema, request.body);
      const me = scope.actor.id!;
      guesses.take(me);
      const made = await createReset(scope, request.params.id, password).catch((err: unknown) => {
        guesses.giveBack(me);
        throw err;
      });
      if (!made) {
        throw new HttpError(400, 'wrong_password', 'Your password is incorrect', [
          { path: 'password', message: 'Incorrect password' },
        ]);
      }
      guesses.succeed(me);
      reply.code(201).header('cache-control', 'no-store');
      return made;
    },
  );

  app.delete<IdParams>('/api/team/members/:id', async (request, reply) => {
    const scope = requireOwner(request, db);
    computersLeft(scope, await removeMember(scope, request.params.id));
    await passUnchecked(scope, bus);
    bus.publish(scope.orgId, { type: 'team.updated' });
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
