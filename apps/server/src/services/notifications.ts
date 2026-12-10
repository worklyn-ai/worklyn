import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { Inbox, Notification } from '@worklyn/shared';
import type { LiveBus } from '../live/bus.js';
import { newId, nowIso, type Scope } from './context.js';

/** How long Inbox items are kept. */
const KEEP_DAYS = 30;
/** Items listed at once, newest first. */
const LIST = 40;

/** Put an item in someone's Inbox (D110) and tell their open pages. */
export async function notify(
  db: Kysely<Database>,
  bus: LiveBus,
  n: {
    orgId: string;
    userId: string;
    tone: Notification['tone'];
    title: string;
    body: string;
    link: string | null;
  },
): Promise<void> {
  const now = nowIso();
  const id = newId();
  await db
    .insertInto('notifications')
    .values({
      id,
      organization_id: n.orgId,
      user_id: n.userId,
      tone: n.tone,
      title: n.title.slice(0, 200),
      body: n.body.slice(0, 1000),
      link: n.link,
      read_at: null,
      created_at: now,
    })
    .execute();
  // Old items go as new ones arrive: no background job needed.
  await db
    .deleteFrom('notifications')
    .where('user_id', '=', n.userId)
    .where('created_at', '<', new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString())
    .execute();
  bus.publish(n.orgId, { type: 'inbox.updated', userId: n.userId, itemId: id });
}

export async function getInbox(scope: Scope): Promise<Inbox> {
  if (!scope.actor.id) return { items: [], unread: 0 };
  const [rows, unread] = await Promise.all([
    scope.db
      .selectFrom('notifications')
      .selectAll()
      .where('user_id', '=', scope.actor.id)
      .where('organization_id', '=', scope.orgId)
      .orderBy('created_at', 'desc')
      .limit(LIST)
      .execute(),
    scope.db
      .selectFrom('notifications')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('user_id', '=', scope.actor.id)
      .where('organization_id', '=', scope.orgId)
      .where('read_at', 'is', null)
      .executeTakeFirst(),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      tone: r.tone as Notification['tone'],
      title: r.title,
      body: r.body,
      link: r.link,
      readAt: r.read_at,
      createdAt: r.created_at,
    })),
    unread: Number(unread?.n ?? 0),
  };
}

/** Mark some (or all) of your Inbox items read. */
export async function markRead(scope: Scope, bus: LiveBus, ids?: string[]): Promise<void> {
  if (!scope.actor.id) return;
  let q = scope.db
    .updateTable('notifications')
    .set({ read_at: nowIso() })
    .where('user_id', '=', scope.actor.id)
    .where('organization_id', '=', scope.orgId)
    .where('read_at', 'is', null);
  if (ids) {
    if (ids.length === 0) return;
    q = q.where('id', 'in', ids);
  }
  await q.execute();
  bus.publish(scope.orgId, { type: 'inbox.updated', userId: scope.actor.id });
}
