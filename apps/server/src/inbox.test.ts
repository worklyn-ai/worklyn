import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { connect, migrateToLatest, type DbConfig, type DbHandle } from '@worklyn/db';
import { LiveBus } from './live/bus.js';
import { newId, type Scope } from './services/context.js';
import { getInbox, markRead, notify, settleItems, tellDeleted } from './services/notifications.js';

// SQLite always; PostgreSQL when WORKLYN_TEST_PG_URL is set (CI provides it).
const configs: [string, DbConfig][] = [['sqlite', { type: 'sqlite', file: ':memory:' }]];
const pgUrl = process.env.WORKLYN_TEST_PG_URL;
if (pgUrl) configs.push(['postgres', { type: 'postgres', url: pgUrl }]);

describe.each(configs)('the Inbox with many items (D204, %s)', (name, config) => {
  let handle: DbHandle;
  let scope: Scope;
  const bus = new LiveBus();
  const now = new Date().toISOString();

  beforeEach(async () => {
    handle = connect(config);
    await migrateToLatest(handle.db);
    await handle.db
      .insertInto('organizations')
      .values({ id: 'org', name: 'Acme', created_at: now })
      .execute();
    await handle.db
      .insertInto('users')
      .values({
        id: 'me',
        organization_id: 'org',
        email: 'me@example.com',
        name: 'Me',
        password_hash: 'x',
        role: 'owner',
        avatar_id: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
    await handle.db
      .insertInto('projects')
      .values({
        id: 'p',
        organization_id: 'org',
        name: 'Demo',
        description: '',
        repo_url: 'https://x/y.git',
        default_branch: 'main',
        push_policy: 'ask',
        flow_project_id: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
    scope = { db: handle.db, orgId: 'org', actor: { type: 'user', id: 'me' }, projects: null };
  });
  afterEach(async () => {
    // Each test starts from an empty database.
    if (name === 'postgres') {
      await sql`drop schema public cascade`.execute(handle.db);
      await sql`create schema public`.execute(handle.db);
    }
    await handle.destroy();
  });

  let clock = 0;
  /** An item, each one a second newer than the last. */
  const item = (
    tone: 'success' | 'info' | 'warning' | 'danger',
    title: string,
    link: string | null,
  ) =>
    handle.db
      .insertInto('notifications')
      .values({
        id: newId(),
        organization_id: 'org',
        user_id: 'me',
        tone,
        title,
        body: '',
        link,
        read_at: null,
        created_at: new Date(Date.now() - 3_600_000 + clock++ * 1000).toISOString(),
      })
      .execute();
  const task = (
    id: string,
    status: 'review' | 'failed' | 'accepted' | 'ready',
    kind: 'work' | 'check' = 'work',
  ) =>
    handle.db
      .insertInto('tasks')
      .values({
        id,
        organization_id: 'org',
        project_id: 'p',
        role: 'backend',
        title: id,
        description: '',
        status,
        branch: id,
        kind,
        created_by: 'me',
        created_at: now,
        updated_at: now,
      } as never)
      .execute();
  const titles = async (view: 'needs' | 'all') =>
    (await getInbox(scope, { view })).items.map((i) => i.title);

  it('reaches every item, a page at a time, without repeats', async () => {
    for (let i = 0; i < 75; i++) await item('info', `n${i}`, null);
    const seen: string[] = [];
    let before: string | undefined;
    for (let page = 0; page < 5; page++) {
      const inbox = await getInbox(scope, { before });
      seen.push(...inbox.items.map((i) => i.title));
      if (!inbox.next) break;
      before = inbox.next;
    }
    expect(seen).toEqual(Array.from({ length: 75 }, (_, i) => `n${74 - i}`));
  });

  it('shows one line per task, and counts it once', async () => {
    await task('t1', 'failed');
    for (let i = 1; i <= 5; i++) await item('danger', `Failed ${i}`, '/tasks/t1');
    await item('warning', 'Nightly is paused', '/automations');
    await item('warning', 'Weekly is paused', '/automations');
    const inbox = await getInbox(scope, { view: 'needs' });
    expect(inbox.items.map((i) => [i.title, i.updates])).toEqual([
      ['Weekly is paused', 1],
      ['Nightly is paused', 1],
      ['Failed 5', 5],
    ]);
    expect(inbox).toMatchObject({ unread: 3, needsYou: 3 });
    // Reading the line reads all of it.
    await markRead(scope, bus, [inbox.items[2]!.id]);
    expect(await getInbox(scope, { view: 'needs' })).toMatchObject({ unread: 2, needsYou: 2 });
  });

  it('keeps what needs you in sight when something else is said about it later', async () => {
    await task('t1', 'review');
    await item('warning', 'Ready for review: t1', '/tasks/t1');
    await item('info', 'Your clone would accept: t1', '/tasks/t1');
    expect(await titles('needs')).toEqual(['Ready for review: t1']);
    expect(await titles('all')).toEqual(['Your clone would accept: t1']);
  });

  it('is read once the work moved on, and not before', async () => {
    await task('waiting', 'review');
    await task('accepted', 'accepted');
    await task('retried', 'ready');
    await task('check', 'accepted', 'check');
    for (const id of ['waiting', 'accepted', 'retried', 'deleted', 'check'])
      await item('warning', id, `/tasks/${id}`);
    await item('info', 'news', '/tasks/accepted');
    const inbox = await getInbox(scope, { view: 'needs' });
    expect(inbox.items.map((i) => i.title)).toEqual(['check', 'waiting']);
    // News is not a request: it stays unread until it's read.
    expect(inbox).toMatchObject({ needsYou: 2, unread: 3 });
  });

  it('forgets what was deleted, whatever deleted it (D243)', async () => {
    await task('kept', 'review');
    await item('warning', 'kept', '/tasks/kept');
    for (const kind of ['chat', 'tasks', 'goals', 'requests'])
      for (const tone of ['success', 'warning'] as const) await item(tone, kind, `/${kind}/gone`);
    await item('info', 'elsewhere', '/automations?run=r1');
    await item('info', 'no link', null);
    const inbox = await getInbox(scope);
    expect(inbox.items.map((i) => i.title)).toEqual(['no link', 'elsewhere', 'kept']);
    expect(inbox).toMatchObject({ unread: 3, needsYou: 1 });
    expect(await titles('needs')).toEqual(['kept']);
  });

  it('tells the open pages of whoever had an item about it', async () => {
    await item('info', 'a', '/chat/c1');
    await item('info', 'b', '/chat/c1');
    await item('info', 'other', '/chat/c2');
    const told: unknown[] = [];
    const stop = bus.subscribe('org', (e) => told.push(e));
    await tellDeleted(handle.db, bus, 'org', '/chat/c1');
    stop();
    expect(told).toEqual([{ type: 'inbox.updated', userId: 'me' }]);
    const left = await handle.db.selectFrom('notifications').select('title').execute();
    expect(left.map((n) => n.title)).toEqual(['other']);
  });

  it('settles a decided flow approval for everyone, and leaves its other news', async () => {
    const link = '/automations?run=r1';
    await notify(handle.db, bus, {
      orgId: 'org',
      userId: 'me',
      tone: 'warning',
      title: 'Approve?',
      body: '',
      link,
    });
    await notify(handle.db, bus, {
      orgId: 'org',
      userId: 'me',
      tone: 'info',
      title: 'News',
      body: '',
      link,
    });
    await settleItems(handle.db, bus, 'org', link);
    expect(await getInbox(scope)).toMatchObject({ needsYou: 0, unread: 1 });
  });

  it('marks everything read at once', async () => {
    for (let i = 0; i < 40; i++) await item('warning', `n${i}`, null);
    await markRead(scope, bus);
    expect(await getInbox(scope, { view: 'needs' })).toEqual({
      items: [],
      unread: 0,
      needsYou: 0,
      next: null,
    });
  });
});
