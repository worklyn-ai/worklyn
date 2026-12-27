/**
 * A forgotten password (D250). There is no mail server to rely on, so a person proves who they
 * are to someone, not to an inbox: an owner makes a link for a teammate, and an owner's own
 * password is only ever reset on the computer that runs Worklyn.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { Kysely } from 'kysely';
import { connect, type Database } from '@worklyn/db';
import type { CreatedPasswordReset, PasswordResetPreview } from '@worklyn/shared';
import { hashPassword, verifyPassword } from '../auth/password.js';
import type { ServerConfig } from '../config.js';
import { HttpError, notFound } from '../http/errors.js';
import type { LiveBus } from '../live/bus.js';
import { audit, nowIso, type Scope } from './context.js';
import { notify } from './notifications.js';

/** An owner has to send it to someone. */
const TEAM_TTL_MS = 60 * 60 * 1000;
/** Made and opened on the same computer. */
const HERE_TTL_MS = 15 * 60 * 1000;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** The newest link is the only one that works. */
async function makeLink(
  db: Kysely<Database>,
  userId: string,
  createdBy: string | null,
  ttlMs: number,
): Promise<CreatedPasswordReset> {
  const token = `rst_${randomBytes(32).toString('base64url')}`;
  const now = Date.now();
  const expiresAt = new Date(now + ttlMs).toISOString();
  await db.transaction().execute(async (trx) => {
    await trx
      .deleteFrom('password_resets')
      .where((eb) =>
        eb.or([eb('user_id', '=', userId), eb('expires_at', '<=', new Date(now).toISOString())]),
      )
      .execute();
    await trx
      .insertInto('password_resets')
      .values({
        token_hash: hashToken(token),
        user_id: userId,
        created_by: createdBy,
        created_at: new Date(now).toISOString(),
        expires_at: expiresAt,
      })
      .execute();
  });
  return { token, expiresAt };
}

/**
 * An owner makes a link for a teammate. They give their own password again, so an unlocked
 * screen or a stolen session is not enough to take over accounts. Returns null when it is wrong.
 */
export async function createReset(
  scope: Scope,
  userId: string,
  ownPassword: string,
): Promise<CreatedPasswordReset | null> {
  const people = await scope.db
    .selectFrom('users')
    .select(['id', 'role', 'password_hash'])
    .where('organization_id', '=', scope.orgId)
    .where('id', 'in', [userId, scope.actor.id ?? ''])
    .execute();
  const person = people.find((p) => p.id === userId);
  const self = people.find((p) => p.id === scope.actor.id);
  if (!person || !self) throw notFound('Team member');
  if (person.role === 'owner') {
    throw new HttpError(
      400,
      'owner_reset',
      'An owner’s password is reset on the computer that runs Worklyn',
    );
  }
  if (!(await verifyPassword(ownPassword, self.password_hash))) return null;
  const made = await makeLink(scope.db, userId, self.id, TEAM_TTL_MS);
  await audit(scope, 'user.password_reset_link', { type: 'user', id: userId }, { via: 'owner' });
  return made;
}

async function findUsable(db: Kysely<Database>, token: string) {
  const row = await db
    .selectFrom('password_resets as r')
    .innerJoin('users as u', 'u.id', 'r.user_id')
    .innerJoin('organizations as o', 'o.id', 'u.organization_id')
    .leftJoin('users as maker', 'maker.id', 'r.created_by')
    .select([
      'r.token_hash',
      'r.expires_at',
      'r.created_by',
      'u.id',
      'u.name',
      'u.email',
      'u.role',
      'u.organization_id',
      'o.name as orgName',
      'maker.role as makerRole',
    ])
    .where('r.token_hash', '=', hashToken(token))
    .executeTakeFirst();
  if (
    !row ||
    row.expires_at <= nowIso() ||
    // Things changed since: who made it is no longer an owner, or the person became one.
    (row.created_by !== null && (row.makerRole !== 'owner' || row.role === 'owner'))
  ) {
    throw new HttpError(
      410,
      'reset_invalid',
      'This link was already used, or it is too old. Ask for a new one.',
    );
  }
  return row;
}

export async function previewReset(
  db: Kysely<Database>,
  token: string,
): Promise<PasswordResetPreview> {
  const r = await findUsable(db, token);
  return { name: r.name, email: r.email, organizationName: r.orgName };
}

/**
 * Choose the new password. Whoever knew the old one is out: every session and every token of
 * their own AI tools stops. Nobody is signed in by this; they sign in with the new password.
 */
export async function applyReset(
  db: Kysely<Database>,
  bus: LiveBus,
  token: string,
  password: string,
): Promise<{ email: string }> {
  // Looked up first, so a made-up token doesn't cost a slow hash.
  const r = await findUsable(db, token);
  const hash = await hashPassword(password);
  await db.transaction().execute(async (trx) => {
    // Claimed first, so two people can't use the same link at once.
    const claimed = await trx
      .deleteFrom('password_resets')
      .where('token_hash', '=', r.token_hash)
      .executeTakeFirst();
    if (Number(claimed.numDeletedRows) !== 1) {
      throw new HttpError(410, 'reset_invalid', 'This link has already been used.');
    }
    await trx
      .updateTable('users')
      .set({ password_hash: hash, updated_at: nowIso() })
      .where('id', '=', r.id)
      .execute();
    await trx.deleteFrom('sessions').where('user_id', '=', r.id).execute();
    await trx.deleteFrom('access_tokens').where('user_id', '=', r.id).execute();
  });
  await audit(
    { db, orgId: r.organization_id, actor: { type: 'user', id: r.id }, projects: null },
    'user.password_reset',
    { type: 'user', id: r.id },
    { via: r.created_by ? 'owner' : 'computer', by: r.created_by },
  );
  // Closes their open pages' streams.
  bus.publish(r.organization_id, { type: 'team.updated' });
  // Nobody's password changes quietly: they hear it, and so does every owner.
  const owners = await db
    .selectFrom('users')
    .select('id')
    .where('organization_id', '=', r.organization_id)
    .where('role', '=', 'owner')
    .where('id', '!=', r.id)
    .execute();
  const how = r.created_by ? 'with a link from an owner' : 'on the computer that runs Worklyn';
  for (const userId of [r.id, ...owners.map((o) => o.id)]) {
    const own = userId === r.id;
    await notify(db, bus, {
      orgId: r.organization_id,
      userId,
      tone: 'info',
      title: own ? 'Your password was reset' : `${r.name} has a new password`,
      body: own
        ? `It was chosen ${how}. If that wasn’t you, tell an owner. Connect your own AI tools again with a new token.`
        : `It was chosen ${how}.`,
      link: null,
    });
  }
  return { email: r.email };
}

export type ResetHere =
  | { kind: 'made'; name: string; email: string; reset: CreatedPasswordReset }
  /** Nobody has that email, or no email was given and there are several owners. */
  | { kind: 'who'; owners: string[] }
  | { kind: 'no_data' }
  /** This Worklyn's data is from an older one that doesn't know resets. */
  | { kind: 'old_data' };

/**
 * For `worklyn reset-password` and the desktop app: straight into this computer's own data, also
 * while the server runs. Never through the server, so nothing on the network can ask for it.
 * Whoever can run it could already read and change that data.
 */
export async function resetHere(
  config: Pick<ServerConfig, 'db'>,
  email: string | null,
): Promise<ResetHere> {
  if (config.db.type === 'sqlite' && !existsSync(config.db.file)) return { kind: 'no_data' };
  const { db, destroy } = connect(config.db);
  try {
    const tables = (await db.introspection.getTables()).map((t) => t.name);
    if (!tables.includes('users')) return { kind: 'no_data' };
    if (!tables.includes('password_resets')) return { kind: 'old_data' };
    const people = await db
      .selectFrom('users')
      .select(['id', 'name', 'email', 'role', 'organization_id'])
      .orderBy('created_at')
      .execute();
    if (!people.length) return { kind: 'no_data' };
    const owners = people.filter((p) => p.role === 'owner');
    const wanted = email?.trim().toLowerCase();
    const person = wanted
      ? people.find((p) => p.email.toLowerCase() === wanted)
      : owners.length === 1
        ? owners[0]
        : undefined;
    if (!person) return { kind: 'who', owners: owners.map((o) => o.email) };
    const reset = await makeLink(db, person.id, null, HERE_TTL_MS);
    await audit(
      { db, orgId: person.organization_id, actor: { type: 'system', id: null }, projects: null },
      'user.password_reset_link',
      { type: 'user', id: person.id },
      { via: 'computer' },
    );
    return { kind: 'made', name: person.name, email: person.email, reset };
  } finally {
    await destroy();
  }
}
