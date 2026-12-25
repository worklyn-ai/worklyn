import { HttpError } from '../http/errors.js';
import type { Scope } from './context.js';

/**
 * What one client may do in 24 hours (D224). Far above real use, so nobody meets it by working:
 * it only stops someone outside from filling the disk or everyone's Inbox.
 */
export const CLIENT_DAY = { requests: 50, files: 100, actions: 500 } as const;

export async function assertClientMay(scope: Scope, what: keyof typeof CLIENT_DAY): Promise<void> {
  const { db, actor } = scope;
  if (!actor.id) return;
  const me = await db
    .selectFrom('users')
    .select('role')
    .where('id', '=', actor.id)
    .executeTakeFirst();
  if (me?.role !== 'client') return;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { n } =
    what === 'files'
      ? await db
          .selectFrom('attachments')
          .select((eb) => eb.fn.countAll().as('n'))
          .where('created_by', '=', actor.id)
          .where('created_at', '>=', since)
          .executeTakeFirstOrThrow()
      : await db
          .selectFrom('audit_logs')
          .select((eb) => eb.fn.countAll().as('n'))
          .where('organization_id', '=', scope.orgId)
          .where('actor_id', '=', actor.id)
          .where(
            'action',
            what === 'requests' ? '=' : 'like',
            what === 'requests' ? 'request.sent' : 'request.%',
          )
          .where('created_at', '>=', since)
          .executeTakeFirstOrThrow();
  if (Number(n) >= CLIENT_DAY[what]) {
    throw new HttpError(429, 'daily_limit', 'That is a lot for one day. Please go on tomorrow.');
  }
}
