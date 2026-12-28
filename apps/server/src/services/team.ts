import { createHash, randomBytes } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  isBuilder,
  requestAssignSchema,
  type ClientRequests,
  type CreatedInvite,
  type InviteAcceptInput,
  type InvitePreview,
  type PendingInvite,
  type RequestAssign,
  type Team,
  type UserRole,
} from '@worklyn/shared';
import { hashPassword } from '../auth/password.js';
import { HttpError, notFound } from '../http/errors.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { dropHiddenItems, idsIn, projectOf, projectsOf } from './access.js';
import { avatarUrl } from './identity.js';
import { ACTIVE_EXECUTION } from './tasks.js';
import { releaseWorkersOf } from './workers.js';

/** How long an invite link works. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const parseIds = (json: string | null): string[] | null =>
  json === null ? null : (JSON.parse(json) as string[]);

/** How much of the team's AI each Business person may use (D223). */
export async function setBusinessMessages(scope: Scope, limit: number | null): Promise<void> {
  await scope.db
    .updateTable('organizations')
    .set({ business_messages: limit })
    .where('id', '=', scope.orgId)
    .execute();
  await audit(
    scope,
    'team.business_messages',
    { type: 'organization', id: scope.orgId },
    { limit },
  );
}

/**
 * Who gets clients' requests first (D230). Business only while someone is there to look at them;
 * where nobody can open the project, they go to the developers anyway.
 */
export async function setClientRequests(scope: Scope, first: ClientRequests): Promise<void> {
  if (first === 'business') {
    const someone = await scope.db
      .selectFrom('users')
      .select('id')
      .where('organization_id', '=', scope.orgId)
      .where('role', '=', 'business')
      .executeTakeFirst();
    if (!someone) throw new HttpError(400, 'no_business', 'Invite a business person first');
  }
  await scope.db
    .updateTable('organizations')
    .set({ client_requests: first })
    .where('id', '=', scope.orgId)
    .execute();
  await audit(scope, 'team.client_requests', { type: 'organization', id: scope.orgId }, { first });
}

/** How a new request finds who handles it (D253). */
export async function setRequestAssign(scope: Scope, assign: RequestAssign): Promise<void> {
  await scope.db
    .updateTable('organizations')
    .set({ request_assign: assign })
    .where('id', '=', scope.orgId)
    .execute();
  await audit(scope, 'team.request_assign', { type: 'organization', id: scope.orgId }, { assign });
}

export async function getTeam(scope: Scope): Promise<Team> {
  // Which projects someone opens is told about those the asker can open too (D217).
  const seen = (ids: string[] | null) =>
    ids && scope.projects ? ids.filter((id) => scope.projects!.includes(id)) : ids;
  const members = await scope.db
    .selectFrom('users')
    .leftJoin('clients', 'clients.id', 'users.client_id')
    .select([
      'users.id',
      'users.name',
      'users.email',
      'users.role',
      'users.avatar_id',
      'users.all_projects',
      'users.can_decide',
      'users.created_at',
      'clients.name as client',
    ])
    .where('users.organization_id', '=', scope.orgId)
    .orderBy('users.created_at')
    .execute();
  const access = await scope.db
    .selectFrom('project_members')
    .innerJoin('users', 'users.id', 'project_members.user_id')
    .select(['project_members.user_id', 'project_members.project_id'])
    .where('users.organization_id', '=', scope.orgId)
    .execute();
  const invites = await scope.db
    .selectFrom('invites')
    // Only an owner's invites work (see findUsableInvite).
    .innerJoin('users', 'users.id', 'invites.created_by')
    .leftJoin('clients', 'clients.id', 'invites.client_id')
    .select([
      'invites.id',
      'invites.role',
      'clients.name as client',
      'invites.project_ids',
      'invites.created_at',
      'invites.expires_at',
      'users.name as creator',
    ])
    .where('invites.organization_id', '=', scope.orgId)
    .where('invites.used_at', 'is', null)
    .where('users.role', '=', 'owner')
    .where('invites.expires_at', '>', nowIso())
    .orderBy('invites.created_at', 'desc')
    .execute();
  const org = await scope.db
    .selectFrom('organizations')
    .select(['business_messages', 'client_requests', 'request_assign'])
    .where('id', '=', scope.orgId)
    .executeTakeFirstOrThrow();
  return {
    businessMessages: org.business_messages,
    clientRequests: org.client_requests === 'business' ? 'business' : 'developers',
    requestAssign: requestAssignSchema.catch('suggest').parse(org.request_assign),
    members: members.map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      role: m.role,
      canDecide: m.role === 'owner' || Number(m.can_decide) === 1,
      avatarUrl: avatarUrl(m.avatar_id),
      client: m.client,
      projectIds:
        m.role === 'owner' || (m.role !== 'client' && Number(m.all_projects) === 1)
          ? null
          : seen(access.filter((a) => a.user_id === m.id).map((a) => a.project_id)),
      createdAt: m.created_at,
    })),
    invites: invites.map((i): PendingInvite => ({
      id: i.id,
      role: i.role,
      client: i.client,
      projectIds: seen(parseIds(i.project_ids)),
      createdBy: i.creator,
      createdAt: i.created_at,
      expiresAt: i.expires_at,
    })),
  };
}

/** The chosen projects, each once; refuses one that isn't here. */
async function checkProjects(scope: Scope, ids: string[]): Promise<string[]> {
  const wanted = [...new Set(ids)];
  const found = await scope.db
    .selectFrom('projects')
    .select('id')
    .where('organization_id', '=', scope.orgId)
    .where('id', 'in', idsIn(wanted))
    .execute();
  if (found.length !== wanted.length) throw notFound('Project');
  return wanted;
}

/** The company by its name (D224), however it is written; made when it is new. */
async function clientNamed(scope: Scope, name: string) {
  const all = await scope.db
    .selectFrom('clients')
    .select(['id', 'name'])
    .where('organization_id', '=', scope.orgId)
    .execute();
  const same = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const found = all.find((c) => same(c.name) === same(name));
  if (found) return found;
  const made = { id: newId(), name: name.trim().replace(/\s+/g, ' ') };
  await scope.db
    .insertInto('clients')
    .values({ ...made, organization_id: scope.orgId, created_at: nowIso() })
    .execute();
  await audit(scope, 'team.client_added', { type: 'client', id: made.id }, { name: made.name });
  return made;
}

export async function createInvite(
  scope: Scope,
  role: UserRole,
  projectIds: string[] | null = null,
  /** The company a client is from. */
  company = '',
): Promise<CreatedInvite> {
  if (role === 'client' && !(company.trim() && projectIds?.length)) {
    throw new HttpError(400, 'validation_error', 'A client needs a company and a project');
  }
  // An owner opens every project (D217).
  const chosen =
    role === 'owner' || projectIds === null ? null : await checkProjects(scope, projectIds);
  const client = role === 'client' ? await clientNamed(scope, company) : null;
  const token = `inv_${randomBytes(32).toString('base64url')}`;
  const now = new Date();
  const row = {
    id: newId(),
    organization_id: scope.orgId,
    token_hash: hashToken(token),
    role,
    created_by: scope.actor.id,
    expires_at: new Date(now.getTime() + INVITE_TTL_MS).toISOString(),
    used_at: null,
    used_by: null,
    project_ids: chosen && JSON.stringify(chosen),
    client_id: client?.id ?? null,
    created_at: now.toISOString(),
  };
  await scope.db.insertInto('invites').values(row).execute();
  await audit(scope, 'team.invite_created', { type: 'invite', id: row.id }, { role });
  const creator = scope.actor.id
    ? await scope.db
        .selectFrom('users')
        .select('name')
        .where('id', '=', scope.actor.id)
        .executeTakeFirst()
    : undefined;
  return {
    invite: {
      id: row.id,
      role,
      client: client?.name ?? null,
      projectIds: chosen,
      createdBy: creator?.name ?? null,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    },
    token,
  };
}

export async function revokeInvite(scope: Scope, inviteId: string): Promise<void> {
  const res = await scope.db
    .deleteFrom('invites')
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', inviteId)
    .where('used_at', 'is', null)
    .executeTakeFirst();
  if (Number(res.numDeletedRows) !== 1) throw notFound('Invite');
  await audit(scope, 'team.invite_revoked', { type: 'invite', id: inviteId });
}

/**
 * An invite works only while the person who made it is an owner here: someone removed, or made
 * a member, must not get back in with a link they kept (D208).
 */
async function findUsableInvite(db: Kysely<Database>, token: string) {
  const invite = await db
    .selectFrom('invites')
    .innerJoin('organizations', 'organizations.id', 'invites.organization_id')
    .leftJoin('users', 'users.id', 'invites.created_by')
    .leftJoin('clients', 'clients.id', 'invites.client_id')
    .select([
      'invites.client_id',
      'clients.name as client',
      'invites.id',
      'invites.organization_id',
      'invites.role',
      'invites.project_ids',
      'invites.expires_at',
      'invites.used_at',
      'organizations.name as orgName',
      'users.name as creator',
      'users.role as creatorRole',
    ])
    .where('invites.token_hash', '=', hashToken(token))
    .executeTakeFirst();
  if (
    !invite ||
    invite.used_at ||
    invite.expires_at <= nowIso() ||
    invite.creatorRole !== 'owner'
  ) {
    throw new HttpError(
      410,
      'invite_invalid',
      'This invite link is no longer valid. Ask for a new one.',
    );
  }
  return invite;
}

export async function previewInvite(db: Kysely<Database>, token: string): Promise<InvitePreview> {
  const invite = await findUsableInvite(db, token);
  return {
    organizationName: invite.orgName,
    role: invite.role,
    client: invite.client,
    invitedBy: invite.creator ?? null,
  };
}

async function giveProjects(
  db: Kysely<Database>,
  orgId: string,
  userId: string,
  projectIds: string[],
) {
  const rows = await db
    .selectFrom('projects')
    .select('id')
    .where('organization_id', '=', orgId)
    .where('id', 'in', idsIn(projectIds))
    .execute();
  if (!rows.length) return;
  await db
    .insertInto('project_members')
    .values(rows.map((p) => ({ user_id: userId, project_id: p.id })))
    .execute();
}

/** Create the teammate's account from an invite. Returns the new user's id. */
export async function acceptInvite(
  db: Kysely<Database>,
  token: string,
  input: Required<InviteAcceptInput>,
): Promise<string> {
  const invite = await findUsableInvite(db, token);
  const taken = await db
    .selectFrom('users')
    .select('id')
    .where('email', '=', input.email)
    .executeTakeFirst();
  if (taken) {
    throw new HttpError(409, 'conflict', 'An account with this email already exists', [
      { path: 'email', message: 'Already in use — sign in instead' },
    ]);
  }
  const passwordHash = await hashPassword(input.password);
  const now = nowIso();
  const userId = newId();
  await db.transaction().execute(async (trx) => {
    // Claim the invite first so two people can't use the same link at once.
    const claimed = await trx
      .updateTable('invites')
      .set({ used_at: now, used_by: userId })
      .where('id', '=', invite.id)
      .where('used_at', 'is', null)
      .executeTakeFirst();
    if (Number(claimed.numUpdatedRows) !== 1) {
      throw new HttpError(410, 'invite_invalid', 'This invite link has already been used.');
    }
    await trx
      .insertInto('users')
      .values({
        id: userId,
        organization_id: invite.organization_id,
        email: input.email,
        name: input.name,
        password_hash: passwordHash,
        role: invite.role,
        client_id: invite.client_id,
        all_projects: invite.project_ids === null && invite.role !== 'client' ? 1 : 0,
        created_at: now,
        updated_at: now,
      })
      .execute();
    // Only the projects still here: one may have been deleted since the invite.
    await giveProjects(trx, invite.organization_id, userId, parseIds(invite.project_ids) ?? []);
  });
  await audit(
    { db, orgId: invite.organization_id, actor: { type: 'user', id: userId }, projects: null },
    'team.member_joined',
    { type: 'user', id: userId },
    { role: invite.role, via: invite.id },
  );
  return userId;
}

async function ownerCount(scope: Scope): Promise<number> {
  const rows = await scope.db
    .selectFrom('users')
    .select('id')
    .where('organization_id', '=', scope.orgId)
    .where('role', '=', 'owner')
    .execute();
  return rows.length;
}

/** Cancel the links someone made that nobody has used yet. */
async function cancelInvitesOf(db: Kysely<Database>, orgId: string, userId: string) {
  await db
    .deleteFrom('invites')
    .where('organization_id', '=', orgId)
    .where('created_by', '=', userId)
    .where('used_at', 'is', null)
    .execute();
}

async function getMember(scope: Scope, userId: string) {
  const user = await scope.db
    .selectFrom('users')
    .select(['id', 'role'])
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', userId)
    .executeTakeFirst();
  if (!user) throw notFound('Team member');
  return user;
}

/** Changes someone's role. Returns their computers when they stop being a developer. */
export async function setMemberRole(
  scope: Scope,
  userId: string,
  role: UserRole,
): Promise<{ revoked: string[]; shared: string[] }> {
  const none = { revoked: [], shared: [] };
  const user = await getMember(scope, userId);
  if (user.role === role) return none;
  // In or out of the team is never one click (D224): what they could see before is another world.
  if (user.role === 'client' || role === 'client') {
    throw new HttpError(
      400,
      'client_role',
      'A client can’t change role. Remove them and send a new invite.',
    );
  }
  if (user.role === 'owner' && role !== 'owner' && (await ownerCount(scope)) <= 1) {
    throw new HttpError(400, 'last_owner', 'The workspace needs at least one owner');
  }
  // Now Business (D218): their computers stop getting code, and their own AI tools and Telegram
  // buttons stop working.
  const left = !isBuilder(role);
  const workers = await scope.db.transaction().execute(async (trx) => {
    await trx
      .updateTable('users')
      // Deciding means something else in each role: chosen again.
      .set({ role, can_decide: 0, updated_at: nowIso() })
      .where('id', '=', userId)
      .execute();
    if (role !== 'owner') await cancelInvitesOf(trx, scope.orgId, userId);
    if (!left) return none;
    await trx.deleteFrom('access_tokens').where('user_id', '=', userId).execute();
    await trx.deleteFrom('telegram_links').where('user_id', '=', userId).execute();
    return releaseWorkersOf(trx, scope.orgId, userId);
  });
  await audit(scope, 'team.role_changed', { type: 'user', id: userId }, { role });
  for (const id of workers.revoked) {
    await audit(scope, 'worker.revoked', { type: 'worker', id });
  }
  return workers;
}

/** Who may review requests, or approve large ones (D218). An owner always may. */
export async function setMemberDecides(scope: Scope, userId: string, canDecide: boolean) {
  const user = await getMember(scope, userId);
  if (user.role === 'client') {
    throw new HttpError(400, 'client_role', 'Only people on the team decide');
  }
  await scope.db
    .updateTable('users')
    .set({ can_decide: canDecide ? 1 : 0, updated_at: nowIso() })
    .where('id', '=', userId)
    .execute();
  await audit(scope, 'team.decides_changed', { type: 'user', id: userId }, { canDecide });
}

/** Choose which projects a member can open (D217); null: all of them, also new ones. */
export async function setMemberProjects(scope: Scope, userId: string, projectIds: string[] | null) {
  const user = await getMember(scope, userId);
  if (user.role === 'owner') {
    throw new HttpError(400, 'owner_opens_all', 'An owner opens every project');
  }
  if (user.role === 'client' && projectIds === null) {
    throw new HttpError(400, 'client_role', 'Pick the projects a client can ask about');
  }
  const chosen = projectIds && (await checkProjects(scope, projectIds));
  await scope.db.transaction().execute(async (trx) => {
    await trx
      .updateTable('users')
      .set({ all_projects: chosen ? 0 : 1, updated_at: nowIso() })
      .where('id', '=', userId)
      .execute();
    await trx.deleteFrom('project_members').where('user_id', '=', userId).execute();
    if (chosen) await giveProjects(trx, scope.orgId, userId, chosen);
  });
  await audit(
    scope,
    'team.projects_changed',
    { type: 'user', id: userId },
    { projects: chosen ?? 'all' },
  );
}

/**
 * After someone lost projects (D217): what was theirs there goes back to the team, so nothing
 * waits on a person who can't see it. Assigned work is free again, their waiting questions
 * stop, their guest links end, and their automations pause until an owner turns them on.
 */
export async function settleAccess(
  scope: Scope,
  userId: string,
  cancel: (executionId: string) => Promise<void>,
): Promise<void> {
  const { db } = scope;
  const projects = await projectsOf(db, userId);
  if (projects === null) return;
  const open = idsIn(projects);
  const now = nowIso();
  await db
    .updateTable('tasks')
    .set({ assignee_id: null, updated_at: now })
    .where('organization_id', '=', scope.orgId)
    .where('assignee_id', '=', userId)
    .where('project_id', 'not in', open)
    .execute();
  await db
    .updateTable('goals')
    .set({ assignee_id: null, updated_at: now })
    .where('organization_id', '=', scope.orgId)
    .where('assignee_id', '=', userId)
    .where('project_id', 'not in', open)
    .execute();
  const active = await db
    .selectFrom('executions')
    .innerJoin('tasks', 'tasks.id', 'executions.task_id')
    .select(['executions.id', 'executions.status', 'tasks.kind'])
    .where('tasks.organization_id', '=', scope.orgId)
    .where('tasks.project_id', 'not in', open)
    .where('executions.status', 'in', [...ACTIVE_EXECUTION])
    .where((eb) =>
      eb.or([
        eb('executions.pinned_user_id', '=', userId),
        eb.and([eb('tasks.kind', '=', 'chat'), eb('tasks.created_by', '=', userId)]),
      ]),
    )
    .execute();
  for (const e of active) {
    if (e.kind === 'chat') await cancel(e.id);
    else if (e.status === 'queued') {
      await db
        .updateTable('executions')
        .set({ pinned_user_id: null })
        .where('id', '=', e.id)
        .execute();
    }
  }
  const person = await db
    .selectFrom('users')
    .select('name')
    .where('id', '=', userId)
    .executeTakeFirst();
  await db
    .updateTable('automations')
    .set({
      enabled: 0,
      next_run_at: null,
      created_by: scope.actor.id,
      paused_reason: `${person?.name ?? 'Its owner'} can no longer open this project. Turn it on to run it as you.`,
      updated_at: now,
    })
    .where('organization_id', '=', scope.orgId)
    .where('created_by', '=', userId)
    .where('project_id', 'not in', open)
    .execute();
  const links = await db
    .selectFrom('share_links')
    .select('id')
    .where('organization_id', '=', scope.orgId)
    .where('created_by', '=', userId)
    .execute();
  for (const { id } of links) {
    const project = await projectOf(db, 'share', id);
    if (project && !projects.includes(project)) {
      await db.deleteFrom('share_links').where('id', '=', id).execute();
    }
  }
  await dropHiddenItems(db, userId);
}

/** Remove someone. Returns their computers: those to disconnect, and those now Shared. */
export async function removeMember(scope: Scope, userId: string) {
  if (userId === scope.actor.id) {
    throw new HttpError(400, 'cannot_remove_self', 'You cannot remove yourself');
  }
  const user = await getMember(scope, userId);
  if (user.role === 'owner' && (await ownerCount(scope)) <= 1) {
    throw new HttpError(400, 'last_owner', 'The workspace needs at least one owner');
  }
  // Sessions are deleted with the user, so they are signed out everywhere at once.
  const workers = await scope.db.transaction().execute(async (trx) => {
    await trx.deleteFrom('users').where('id', '=', userId).execute();
    await cancelInvitesOf(trx, scope.orgId, userId);
    return releaseWorkersOf(trx, scope.orgId, userId);
  });
  await audit(scope, 'team.member_removed', { type: 'user', id: userId });
  for (const id of workers.revoked) {
    await audit(scope, 'worker.revoked', { type: 'worker', id });
  }
  return workers;
}
