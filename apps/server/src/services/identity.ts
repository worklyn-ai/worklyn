import { createHash, randomBytes } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database, User } from '@worklyn/db';
import type { Me } from '@worklyn/shared';
import { getDummyHash, hashPassword, verifyPassword } from '../auth/password.js';
import { HttpError } from '../http/errors.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { DEFAULT_AGENTS } from './default-agents.js';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function needsSetup(db: Kysely<Database>): Promise<boolean> {
  const row = await db
    .selectFrom('users')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .executeTakeFirstOrThrow();
  return Number(row.n) === 0;
}

/** First-run setup: creates the organization, the owner, and the default agents (D28, D22). */
export async function setupOwner(
  db: Kysely<Database>,
  input: { organizationName: string; name: string; email: string; password: string },
): Promise<User> {
  const passwordHash = await hashPassword(input.password);
  return db.transaction().execute(async (trx) => {
    // Checked inside the transaction so two concurrent setups cannot both succeed.
    if (!(await needsSetup(trx))) {
      throw new HttpError(409, 'already_setup', 'Worklyn is already set up');
    }
    const now = nowIso();
    const orgId = newId();
    await trx
      .insertInto('organizations')
      .values({ id: orgId, name: input.organizationName, created_at: now })
      .execute();

    const user: User = {
      id: newId(),
      organization_id: orgId,
      email: input.email,
      name: input.name,
      password_hash: passwordHash,
      role: 'owner',
      avatar_id: null,
      all_projects: 1,
      can_decide: 0,
      request_news: 'all',
      ai_language: null,
      client_id: null,
      created_at: now,
      updated_at: now,
    };
    await trx.insertInto('users').values(user).execute();

    await trx
      .insertInto('agent_definitions')
      .values(
        DEFAULT_AGENTS.map((a) => ({
          id: newId(),
          organization_id: orgId,
          role: a.role,
          name: a.name,
          description: a.description,
          instructions: a.instructions,
          allowed_tools: JSON.stringify(a.allowedTools),
          max_turns: a.maxTurns,
          runtime: 'claude-code' as const,
          created_at: now,
          updated_at: now,
        })),
      )
      .execute();

    const scope: Scope = { db: trx, orgId, actor: { type: 'user', id: user.id }, projects: null };
    await audit(
      scope,
      'setup.completed',
      { type: 'organization', id: orgId },
      { email: user.email },
    );
    return user;
  });
}

/** Returns the user on valid credentials, otherwise null. Constant-ish time for unknown emails. */
export async function authenticate(
  db: Kysely<Database>,
  email: string,
  password: string,
): Promise<User | null> {
  const user = await db
    .selectFrom('users')
    .selectAll()
    .where('email', '=', email)
    .executeTakeFirst();
  if (!user) {
    await verifyPassword(password, await getDummyHash());
    return null;
  }
  return (await verifyPassword(password, user.password_hash)) ? user : null;
}

export async function createSession(db: Kysely<Database>, userId: string) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = new Date(now + SESSION_TTL_MS);
  await db
    .insertInto('sessions')
    .values({
      id: hashToken(token),
      user_id: userId,
      created_at: new Date(now).toISOString(),
      expires_at: expiresAt.toISOString(),
    })
    .execute();
  return { token, expiresAt };
}

export async function deleteSession(db: Kysely<Database>, token: string) {
  await db.deleteFrom('sessions').where('id', '=', hashToken(token)).execute();
}

/** Resolves a session token to the signed-in user and organization, or null. */
export async function resolveSession(db: Kysely<Database>, token: string): Promise<Me | null> {
  const row = await db
    .selectFrom('sessions')
    .innerJoin('users', 'users.id', 'sessions.user_id')
    .innerJoin('organizations', 'organizations.id', 'users.organization_id')
    .leftJoin('clients', 'clients.id', 'users.client_id')
    .select([
      'clients.name as client',
      'sessions.expires_at',
      'users.id as userId',
      'users.name as userName',
      'users.email',
      'users.role',
      'users.avatar_id',
      'users.can_decide',
      'organizations.id as orgId',
      'organizations.name as orgName',
    ])
    .where('sessions.id', '=', hashToken(token))
    .executeTakeFirst();
  if (!row || row.expires_at <= new Date().toISOString()) return null;
  return toMe(row);
}

/** The signed-in person as the API shows them, read fresh (after a profile change). */
export async function loadMe(db: Kysely<Database>, userId: string): Promise<Me> {
  const row = await db
    .selectFrom('users')
    .innerJoin('organizations', 'organizations.id', 'users.organization_id')
    .leftJoin('clients', 'clients.id', 'users.client_id')
    .select([
      'clients.name as client',
      'users.id as userId',
      'users.name as userName',
      'users.email',
      'users.role',
      'users.avatar_id',
      'users.can_decide',
      'organizations.id as orgId',
      'organizations.name as orgName',
    ])
    .where('users.id', '=', userId)
    .executeTakeFirstOrThrow();
  return toMe(row);
}

/** Where a profile photo is served; the id changes with every new photo, so it caches forever. */
export const avatarUrl = (avatarId: string | null) =>
  avatarId ? `/api/avatars/${avatarId}` : null;

function toMe(row: {
  userId: string;
  userName: string;
  email: string;
  role: Me['user']['role'];
  avatar_id: string | null;
  can_decide: number;
  client: string | null;
  orgId: string;
  orgName: string;
}): Me {
  return {
    user: {
      id: row.userId,
      name: row.userName,
      email: row.email,
      role: row.role,
      canDecide: row.role === 'owner' || Number(row.can_decide) === 1,
      avatarUrl: avatarUrl(row.avatar_id),
      client: row.client,
    },
    organization: { id: row.orgId, name: row.orgName },
  };
}
