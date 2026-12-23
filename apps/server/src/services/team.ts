import { createHash, randomBytes } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type {
  CreatedInvite,
  InviteAcceptInput,
  InvitePreview,
  PendingInvite,
  Team,
  UserRole,
} from '@worklyn/shared';
import { hashPassword } from '../auth/password.js';
import { HttpError, notFound } from '../http/errors.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { avatarUrl } from './identity.js';
import { releaseWorkersOf } from './workers.js';

/** How long an invite link works. */
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function getTeam(scope: Scope): Promise<Team> {
  const members = await scope.db
    .selectFrom('users')
    .select(['id', 'name', 'email', 'role', 'avatar_id', 'created_at'])
    .where('organization_id', '=', scope.orgId)
    .orderBy('created_at')
    .execute();
  const invites = await scope.db
    .selectFrom('invites')
    // Only an owner's invites work (see findUsableInvite).
    .innerJoin('users', 'users.id', 'invites.created_by')
    .select([
      'invites.id',
      'invites.role',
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
  return {
    members: members.map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      role: m.role,
      avatarUrl: avatarUrl(m.avatar_id),
      createdAt: m.created_at,
    })),
    invites: invites.map((i): PendingInvite => ({
      id: i.id,
      role: i.role,
      createdBy: i.creator,
      createdAt: i.created_at,
      expiresAt: i.expires_at,
    })),
  };
}

export async function createInvite(scope: Scope, role: UserRole): Promise<CreatedInvite> {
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
    .select([
      'invites.id',
      'invites.organization_id',
      'invites.role',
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
  return { organizationName: invite.orgName, role: invite.role, invitedBy: invite.creator ?? null };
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
        created_at: now,
        updated_at: now,
      })
      .execute();
  });
  await audit(
    { db, orgId: invite.organization_id, actor: { type: 'user', id: userId } },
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

export async function setMemberRole(scope: Scope, userId: string, role: UserRole) {
  const user = await getMember(scope, userId);
  if (user.role === 'owner' && role !== 'owner' && (await ownerCount(scope)) <= 1) {
    throw new HttpError(400, 'last_owner', 'The workspace needs at least one owner');
  }
  await scope.db.transaction().execute(async (trx) => {
    await trx
      .updateTable('users')
      .set({ role, updated_at: nowIso() })
      .where('id', '=', userId)
      .execute();
    if (role !== 'owner') await cancelInvitesOf(trx, scope.orgId, userId);
  });
  await audit(scope, 'team.role_changed', { type: 'user', id: userId }, { role });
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
