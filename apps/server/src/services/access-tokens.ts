import { createHash, randomBytes } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { AccessToken, CreatedAccessToken, Me } from '@worklyn/shared';
import { HttpError, notFound } from '../http/errors.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { loadMe } from './identity.js';

/**
 * Personal access tokens (D146): let a person's own AI tools (Claude Code, Codex…) use Worklyn
 * over MCP as that person. Only a hash is stored; the token is shown once.
 */
export const ACCESS_TOKEN_PREFIX = 'wk_';
const MAX_TOKENS = 20;

/** Tokens belong to a person. */
function personOf(scope: Scope): string {
  if (scope.actor.type !== 'user' || !scope.actor.id) {
    throw new HttpError(401, 'unauthenticated', 'Sign in to continue');
  }
  return scope.actor.id;
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

const toDto = (row: {
  id: string;
  name: string;
  prefix: string;
  created_at: string;
  last_used_at: string | null;
}): AccessToken => ({
  id: row.id,
  name: row.name,
  prefix: row.prefix,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
});

export async function listAccessTokens(scope: Scope): Promise<AccessToken[]> {
  const rows = await scope.db
    .selectFrom('access_tokens')
    .selectAll()
    .where('organization_id', '=', scope.orgId)
    .where('user_id', '=', personOf(scope))
    .orderBy('created_at', 'desc')
    .execute();
  return rows.map(toDto);
}

export async function createAccessToken(scope: Scope, name: string): Promise<CreatedAccessToken> {
  const count = await scope.db
    .selectFrom('access_tokens')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('user_id', '=', personOf(scope))
    .executeTakeFirstOrThrow();
  if (Number(count.n) >= MAX_TOKENS) {
    throw new HttpError(409, 'too_many', `At most ${MAX_TOKENS} tokens: remove an old one first`);
  }
  const token = `${ACCESS_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
  const row = {
    id: newId(),
    organization_id: scope.orgId,
    user_id: personOf(scope),
    name,
    token_hash: hash(token),
    prefix: token.slice(0, ACCESS_TOKEN_PREFIX.length + 6),
    created_at: nowIso(),
    last_used_at: null,
  };
  await scope.db.insertInto('access_tokens').values(row).execute();
  await audit(scope, 'access_token.created', { type: 'access_token', id: row.id }, { name });
  return { ...toDto(row), token };
}

export async function deleteAccessToken(scope: Scope, id: string): Promise<void> {
  const res = await scope.db
    .deleteFrom('access_tokens')
    .where('id', '=', id)
    .where('organization_id', '=', scope.orgId)
    .where('user_id', '=', personOf(scope))
    .executeTakeFirst();
  if (!res.numDeletedRows) throw notFound('Token');
  await audit(scope, 'access_token.deleted', { type: 'access_token', id });
}

/** The person a token signs in as, or null. Marks it used (at most once a minute). */
export async function resolveAccessToken(db: Kysely<Database>, token: string): Promise<Me | null> {
  if (!token.startsWith(ACCESS_TOKEN_PREFIX)) return null;
  const row = await db
    .selectFrom('access_tokens')
    .select(['id', 'user_id', 'last_used_at'])
    .where('token_hash', '=', hash(token))
    .executeTakeFirst();
  if (!row) return null;
  const me = await loadMe(db, row.user_id).catch(() => null);
  if (!me) return null;
  const now = nowIso();
  if (!row.last_used_at || Date.parse(now) - Date.parse(row.last_used_at) > 60_000) {
    await db
      .updateTable('access_tokens')
      .set({ last_used_at: now })
      .where('id', '=', row.id)
      .execute();
  }
  return me;
}
