import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { requestAssignSchema, type RequestAssign, type RequestCandidate } from '@worklyn/shared';
import { silentLogger, type Logger } from '@worklyn/shared/log';
import type { LiveBus } from '../live/bus.js';
import { nowIso } from './context.js';
import { avatarUrl } from './identity.js';
import { notify } from './notifications.js';

/*
 * Who handles a request (D253). Simple rules, not an AI: everyone can see why someone was chosen.
 */

/** Developers who can open the project. */
export async function matesOf(db: Kysely<Database>, orgId: string, projectId: string) {
  const rows = await db
    .selectFrom('users')
    .leftJoin('project_members', (j) =>
      j
        .onRef('project_members.user_id', '=', 'users.id')
        .on('project_members.project_id', '=', projectId),
    )
    .select(['users.id', 'users.name', 'users.avatar_id', 'users.role'])
    .where('users.organization_id', '=', orgId)
    .where('users.role', 'in', ['owner', 'member'])
    .where((eb) =>
      eb.or([
        eb('users.role', '=', 'owner'),
        eb('users.all_projects', '=', 1),
        eb('project_members.project_id', 'is not', null),
      ]),
    )
    .orderBy('users.name')
    .execute();
  return rows.map((u) => ({
    id: u.id,
    name: u.name,
    avatarUrl: avatarUrl(u.avatar_id),
    owner: u.role === 'owner',
  }));
}

/** It takes their time now. */
const BUSY = ['review', 'question', 'approval', 'accepted', 'building', 'try'];

/**
 * Who could handle it, the best first: who built what it follows, then who has the fewest open
 * requests, then who finished one in this project. Between equals, a member before an owner.
 */
export async function candidatesFor(
  db: Kysely<Database>,
  orgId: string,
  r: { id: string; project_id: string; follows_id: string | null },
): Promise<RequestCandidate[]> {
  const [mates, handled] = await Promise.all([
    matesOf(db, orgId, r.project_id),
    db
      .selectFrom('requests')
      .select(['id', 'number', 'project_id', 'status', 'accepted_by'])
      .where('organization_id', '=', orgId)
      .where('accepted_by', 'is not', null)
      .where('id', '!=', r.id)
      .where('status', 'in', [...BUSY, 'done'])
      .execute(),
  ]);
  return mates
    .map(({ owner, ...person }) => {
      const theirs = handled.filter((h) => h.accepted_by === person.id);
      const done = theirs.filter((h) => h.status === 'done' && h.project_id === r.project_id);
      const before = theirs.find((h) => h.id === r.follows_id);
      return {
        owner,
        person,
        open: theirs.filter((h) => BUSY.includes(h.status)).length,
        before: before ? Number(before.number) : null,
        last: done.length ? Math.max(...done.map((h) => Number(h.number))) : null,
      };
    })
    .sort(
      (a, b) =>
        Number(b.before !== null) - Number(a.before !== null) ||
        a.open - b.open ||
        (b.last ?? 0) - (a.last ?? 0) ||
        Number(a.owner) - Number(b.owner),
    )
    .map(({ owner: _, ...c }) => c);
}

export async function assignMode(db: Kysely<Database>, orgId: string): Promise<RequestAssign> {
  const org = await db
    .selectFrom('organizations')
    .select('request_assign')
    .where('id', '=', orgId)
    .executeTakeFirst();
  return requestAssignSchema.catch('suggest').parse(org?.request_assign);
}

/** Give a new request to someone, when the team wants that; null: it waits for whoever takes it. */
export async function assignNew(db: Kysely<Database>, orgId: string, requestId: string) {
  if ((await assignMode(db, orgId)) !== 'auto') return null;
  const r = await db
    .selectFrom('requests')
    .select(['id', 'project_id', 'follows_id'])
    .where('id', '=', requestId)
    .executeTakeFirst();
  const best = r && (await candidatesFor(db, orgId, r))[0]?.person;
  if (!best) return null;
  const res = await db
    .updateTable('requests')
    .set({ accepted_by: best.id })
    .where('id', '=', requestId)
    .where('status', '=', 'review')
    .where('accepted_by', 'is', null)
    .executeTakeFirst();
  return Number(res.numUpdatedRows) === 1 ? best : null;
}

/** The same time one working day earlier: Saturday and Sunday don't count. */
export function workingDayBefore(now: Date): Date {
  const at = new Date(now);
  for (let left = 24; left > 0;) {
    at.setTime(at.getTime() - 60 * 60_000);
    if (at.getDay() !== 0 && at.getDay() !== 6) left -= 1;
  }
  return at;
}

/** Owners hear about a request nobody answered for a working day; once each time it waits. */
export async function remindWaiting(
  db: Kysely<Database>,
  bus: LiveBus,
  now = new Date(),
): Promise<number> {
  const waiting = await db
    .selectFrom('requests')
    .leftJoin('users', 'users.id', 'requests.accepted_by')
    .select([
      'requests.id',
      'requests.organization_id',
      'requests.title',
      'requests.with_business',
      'users.name as handler',
    ])
    .where('requests.status', '=', 'review')
    .where('requests.reminded_at', 'is', null)
    .where('requests.updated_at', '<', workingDayBefore(now).toISOString())
    .execute();
  let sent = 0;
  for (const r of waiting) {
    const res = await db
      .updateTable('requests')
      .set({ reminded_at: nowIso() })
      .where('id', '=', r.id)
      .where('status', '=', 'review')
      .where('reminded_at', 'is', null)
      .executeTakeFirst();
    if (Number(res.numUpdatedRows) !== 1) continue;
    sent += 1;
    const owners = await db
      .selectFrom('users')
      .select('id')
      .where('organization_id', '=', r.organization_id)
      .where('role', '=', 'owner')
      .execute();
    const who = Number(r.with_business) === 1 ? 'Business' : r.handler;
    for (const { id: userId } of owners) {
      await notify(db, bus, {
        orgId: r.organization_id,
        userId,
        tone: 'warning',
        title: `Nobody answered yet: ${r.title}`,
        body: who
          ? `It has waited for ${who} for a working day.`
          : 'It has waited for a working day. Accept it, or give it to someone.',
        link: `/requests/${r.id}`,
      });
    }
  }
  return sent;
}

export class RequestReminders {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly bus: LiveBus,
    private readonly log: Logger = silentLogger,
  ) {}

  start() {
    this.timer = setInterval(() => void this.run(), 15 * 60_000);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
  }

  private async run() {
    try {
      await remindWaiting(this.db, this.bus);
    } catch (err) {
      this.log.warn('Could not look for requests that wait', { err });
    }
  }
}
