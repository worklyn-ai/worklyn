import { projectOfLink, projectsOf, requestProjectsOf, seesRequest } from './access.js';
import { sql, type Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { Inbox, InboxView, Notification } from '@worklyn/shared';
import type { LiveBus } from '../live/bus.js';
import { newId, nowIso, type Scope } from './context.js';

/** How long Inbox items are kept. */
const KEEP_DAYS = 30;
/** Lines on a page, newest first. */
const PAGE = 30;

/** Items made in the same millisecond still have an order. */
let latest = 0;
const nextMoment = () => new Date((latest = Math.max(Date.now(), latest + 1))).toISOString();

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
  // Nothing about a project they can't open (D217), also not in their Telegram.
  const request = /^\/requests\/([\w-]+)$/.exec(n.link ?? '')?.[1];
  // Nor about another company's request (D224).
  if (request && !(await seesRequest(db, n.userId, request))) return;
  const projects = request ? await requestProjectsOf(db, n.userId) : await projectsOf(db, n.userId);
  if (projects) {
    const project = await projectOfLink(db, n.link);
    if (project && !projects.includes(project)) return;
  }
  const now = nextMoment();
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

/** Tones that need a person: approvals, warnings and failures (as for Telegram, D119). */
const NEEDS = ['warning', 'danger'] as const;

/**
 * What an item is about: everything about one task, goal or chat is one line in the Inbox (D204).
 * A flow's run is not combined: its messages are written by people, and each says its own thing.
 */
const isSubject = (link: string | null): link is string =>
  !!link && /^\/(tasks|goals|chat|requests)\/./.test(link);
const SUBJECT = sql<string>`case when link like '/tasks/%' or link like '/goals/%' or link like '/chat/%' or link like '/requests/%' then link else id end`;

/** Someone decided what these items asked for: they no longer wait. */
export async function settleItems(
  db: Kysely<Database>,
  bus: LiveBus,
  orgId: string,
  link: string,
): Promise<void> {
  const rows = await db
    .updateTable('notifications')
    .set({ read_at: nowIso() })
    .where('organization_id', '=', orgId)
    .where('link', '=', link)
    .where('tone', 'in', NEEDS)
    .where('read_at', 'is', null)
    .returning('user_id')
    .execute();
  for (const userId of new Set(rows.map((r) => r.user_id))) {
    bus.publish(orgId, { type: 'inbox.updated', userId });
  }
}

/** What an item can be about, and where that is kept. */
const KEPT_IN = [
  ['/chat/', 'conversations'],
  ['/tasks/', 'tasks'],
  ['/goals/', 'goals'],
  ['/requests/', 'requests'],
] as const;

/**
 * Items about something that was deleted go with it (D243): their link would open nothing. Looked
 * at when the Inbox is, so it holds however it was deleted, also with its project.
 */
async function dropDeleted(scope: Scope, userId: string): Promise<void> {
  await scope.db
    .deleteFrom('notifications')
    .where('user_id', '=', userId)
    .where('organization_id', '=', scope.orgId)
    .where((eb) =>
      eb.or(
        KEPT_IN.map(([path, table]) =>
          eb.and([
            eb('link', 'like', `${path}%`),
            eb.not(
              eb.exists(
                // The id is cut from the link, not the link made from every id: that read them all.
                sql`(select 1 from ${sql.table(table)} as kept where kept.id = substr(notifications.link, ${sql.lit(path.length + 1)}))`,
              ),
            ),
          ]),
        ),
      ),
    )
    .execute();
}

/** Something was deleted: the open pages of whoever has items about it look again. */
export async function tellDeleted(
  db: Kysely<Database>,
  bus: LiveBus,
  orgId: string,
  link: string,
): Promise<void> {
  const rows = await db
    .deleteFrom('notifications')
    .where('organization_id', '=', orgId)
    .where('link', '=', link)
    .returning('user_id')
    .execute();
  for (const userId of new Set(rows.map((r) => r.user_id))) {
    bus.publish(orgId, { type: 'inbox.updated', userId });
  }
}

/**
 * Items about work that moved on are read: a result accepted, sent back or merged, a failed task
 * retried or a plan approved. Looked at when the Inbox is, so it holds
 * however the work moved on (the app, Telegram, MCP, a clone).
 */
async function settleMovedOn(scope: Scope, userId: string): Promise<void> {
  await scope.db
    .updateTable('notifications')
    .set({ read_at: nowIso() })
    .where('user_id', '=', userId)
    .where('organization_id', '=', scope.orgId)
    .where('read_at', 'is', null)
    .where('tone', 'in', NEEDS)
    .where((eb) =>
      eb.or([
        eb.and([
          eb('link', 'like', '/tasks/%'),
          eb.not(
            eb.exists(
              eb
                .selectFrom('tasks')
                .select('tasks.id')
                .where('tasks.id', '=', sql<string>`substr(notifications.link, 8)`)
                // Checks and answers don't wait for anyone: only reading settles those.
                .where((t) =>
                  t.or([
                    t('tasks.kind', '!=', 'work'),
                    t('tasks.status', 'in', ['review', 'failed', 'merge_conflict']),
                  ]),
                ),
            ),
          ),
        ]),
        eb.and([
          eb('link', 'like', '/goals/%'),
          eb.not(
            eb.exists(
              eb
                .selectFrom('goals')
                .select('goals.id')
                .where('goals.id', '=', sql<string>`substr(notifications.link, 8)`)
                .where('goals.status', 'in', ['awaiting_approval', 'planning_failed']),
            ),
          ),
        ]),
      ]),
    )
    .execute();
}

/** Your Inbox: one line per subject, newest first, a page at a time. */
export async function getInbox(
  scope: Scope,
  opts: { view?: InboxView | undefined; before?: string | undefined } = {},
): Promise<Inbox> {
  const userId = scope.actor.id;
  if (!userId) return { items: [], unread: 0, needsYou: 0, next: null };
  await dropDeleted(scope, userId);
  await settleMovedOn(scope, userId);

  const mine = scope.db
    .selectFrom('notifications')
    .where('user_id', '=', userId)
    .where('organization_id', '=', scope.orgId);
  const needs = sql<number>`case when read_at is null and tone in ('warning', 'danger') then 1 else 0 end`;
  const view = opts.view ?? 'all';
  const newest = sql`order by created_at desc, id desc`;
  // Within the view: the newest thing that needs you, not the newest thing said about it.
  const within =
    view === 'needs' ? sql`partition by ${SUBJECT}, ${needs}` : sql`partition by ${SUBJECT}`;
  const lines = mine.select([
    'id',
    'tone',
    'title',
    'body',
    'link',
    'read_at',
    'created_at',
    needs.as('needs'),
    sql<number>`row_number() over (${within} ${newest})`.as('place'),
    sql<number>`count(*) over (partition by ${SUBJECT})`.as('updates'),
    sql<number>`sum(case when read_at is null then 1 else 0 end) over (partition by ${SUBJECT})`.as(
      'open',
    ),
  ]);
  const [at, id] = opts.before?.split('|') ?? [];
  const [rows, counts] = await Promise.all([
    scope.db
      .selectFrom(lines.as('n'))
      .selectAll()
      .where('place', '=', 1)
      .$if(view === 'needs', (q) => q.where('needs', '=', 1))
      .$if(!!at && !!id, (q) =>
        q.where((eb) =>
          eb.or([
            eb('created_at', '<', at!),
            eb.and([eb('created_at', '=', at!), eb('id', '<', id!)]),
          ]),
        ),
      )
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(PAGE + 1)
      .execute(),
    mine
      .where('read_at', 'is', null)
      .select([
        sql<number>`count(distinct ${SUBJECT})`.as('unread'),
        sql<number>`count(distinct case when tone in ('warning', 'danger') then ${SUBJECT} end)`.as(
          'needs_you',
        ),
      ])
      .executeTakeFirst(),
  ]);
  const page = rows.slice(0, PAGE);
  const last = page.at(-1);
  return {
    items: page.map((r) => ({
      id: r.id,
      tone: r.tone as Notification['tone'],
      title: r.title,
      body: r.body,
      link: r.link,
      readAt: Number(r.open) > 0 ? null : r.read_at,
      createdAt: r.created_at,
      updates: Number(r.updates),
    })),
    unread: Number(counts?.unread ?? 0),
    needsYou: Number(counts?.needs_you ?? 0),
    next: rows.length > PAGE && last ? `${last.created_at}|${last.id}` : null,
  };
}

/** Mark some (or all) of your Inbox read; an item brings the others about its subject along. */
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
    const items = await scope.db
      .selectFrom('notifications')
      .select('link')
      .where('user_id', '=', scope.actor.id)
      .where('id', 'in', ids)
      .execute();
    const links = [...new Set(items.map((i) => i.link).filter(isSubject))];
    q = q.where((eb) =>
      eb.or([eb('id', 'in', ids), ...(links.length ? [eb('link', 'in', links)] : [])]),
    );
  }
  await q.execute();
  bus.publish(scope.orgId, { type: 'inbox.updated', userId: scope.actor.id });
}
