import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AVATAR_MAX_BYTES } from '@worklyn/shared';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { HttpError, notFound } from '../http/errors.js';
import { audit, nowIso, type Scope } from './context.js';

/**
 * Profile photos (D93). Files live at <dataDir>/avatars/<id>; the id is random and changes
 * with every upload, so a photo can be cached for good and old links simply stop working.
 */
const AVATAR_ID = /^[a-f0-9]{32}$/;
const fileOf = (dataDir: string, id: string) => join(dataDir, 'avatars', id);

/** The image type, read from the bytes themselves; anything else is refused. */
export function imageType(bytes: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP')
    return 'image/webp';
  return null;
}

const userId = (scope: Scope) => {
  if (!scope.actor.id) throw new HttpError(401, 'unauthenticated', 'Sign in to continue');
  return scope.actor.id;
};

async function currentAvatar(scope: Scope, id: string) {
  const row = await scope.db
    .selectFrom('users')
    .select('avatar_id')
    .where('id', '=', id)
    .where('organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!row) throw notFound('User');
  return row.avatar_id;
}

export async function updateProfile(scope: Scope, input: { name: string }) {
  const id = userId(scope);
  await scope.db
    .updateTable('users')
    .set({ name: input.name, updated_at: nowIso() })
    .where('id', '=', id)
    .where('organization_id', '=', scope.orgId)
    .execute();
  await audit(scope, 'user.profile_updated', { type: 'user', id });
}

export async function setAvatar(scope: Scope, dataDir: string, image: string) {
  const id = userId(scope);
  const base64 = image.replace(/^data:[^,]*,/, '');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > AVATAR_MAX_BYTES) {
    throw new HttpError(400, 'too_large', 'That photo is too large: use one under 512 KB');
  }
  if (!imageType(bytes)) {
    throw new HttpError(400, 'bad_image', 'Use a PNG, JPEG or WebP photo');
  }
  const previous = await currentAvatar(scope, id);
  const avatarId = randomBytes(16).toString('hex');
  await mkdir(join(dataDir, 'avatars'), { recursive: true });
  await writeFile(fileOf(dataDir, avatarId), bytes);
  await scope.db
    .updateTable('users')
    .set({ avatar_id: avatarId, updated_at: nowIso() })
    .where('id', '=', id)
    .execute();
  if (previous) await rm(fileOf(dataDir, previous), { force: true });
  await audit(scope, 'user.avatar_updated', { type: 'user', id });
}

export async function removeAvatar(scope: Scope, dataDir: string) {
  const id = userId(scope);
  const previous = await currentAvatar(scope, id);
  if (!previous) return;
  await scope.db
    .updateTable('users')
    .set({ avatar_id: null, updated_at: nowIso() })
    .where('id', '=', id)
    .execute();
  await rm(fileOf(dataDir, previous), { force: true });
  await audit(scope, 'user.avatar_removed', { type: 'user', id });
}

/** A teammate's photo: only people in the same workspace can see it. */
export async function readAvatar(scope: Scope, dataDir: string, avatarId: string) {
  if (!AVATAR_ID.test(avatarId)) throw notFound('Photo');
  const owner = await scope.db
    .selectFrom('users')
    .select('id')
    .where('avatar_id', '=', avatarId)
    .where('organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!owner) throw notFound('Photo');
  const bytes = await readFile(fileOf(dataDir, avatarId)).catch(() => null);
  const type = bytes && imageType(bytes);
  if (!bytes || !type) throw notFound('Photo');
  return { bytes, type };
}

/**
 * Change your password (D93). The current one must be right; every other place you are
 * signed in is signed out, so a stolen session stops working too. Returns false when the
 * current password is wrong.
 */
export async function changePassword(
  scope: Scope,
  input: { currentPassword: string; newPassword: string },
  keepSessionToken: string | null,
): Promise<boolean> {
  const id = userId(scope);
  const row = await scope.db
    .selectFrom('users')
    .select('password_hash')
    .where('id', '=', id)
    .where('organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!row) throw notFound('User');
  if (!(await verifyPassword(input.currentPassword, row.password_hash))) return false;
  const hash = await hashPassword(input.newPassword);
  const keep = keepSessionToken
    ? createHash('sha256').update(keepSessionToken).digest('hex')
    : null;
  await scope.db.transaction().execute(async (trx) => {
    await trx
      .updateTable('users')
      .set({ password_hash: hash, updated_at: nowIso() })
      .where('id', '=', id)
      .execute();
    let others = trx.deleteFrom('sessions').where('user_id', '=', id);
    if (keep) others = others.where('id', '!=', keep);
    await others.execute();
  });
  await audit(scope, 'user.password_changed', { type: 'user', id });
  return true;
}
