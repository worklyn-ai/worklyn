import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest } from '@worklyn/db';
import type { CreatedInvite, CreatedPasswordReset, Inbox, Me } from '@worklyn/shared';
import { resetHere } from './services/password-resets.js';
import { setupOwner } from './services/identity.js';
import {
  createTestApp,
  OWNER,
  sessionCookie,
  setupOwnerSession,
  type TestApp,
} from './test-utils.js';

const DARA = { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' };
const NEXT = 'a brand new passphrase';

describe('a forgotten password (D250)', () => {
  let t: TestApp;
  let owner: string;
  let dara: string;
  let daraId: string;

  const call = (method: string, url: string, cookie?: string, payload?: object) =>
    t.app.inject({
      method: method as 'GET',
      url,
      ...(cookie && { headers: { cookie } }),
      ...(payload && { payload }),
    });
  const join_ = async (person: typeof DARA, role = 'member') => {
    const { token } = (
      await call('POST', '/api/team/invites', owner, { role })
    ).json<CreatedInvite>();
    const cookie = sessionCookie(
      await call('POST', `/api/invites/${token}/accept`, undefined, person),
    );
    const id = (await call('GET', '/api/auth/me', cookie)).json<Me>().user.id;
    return { cookie, id };
  };
  const ask = (id = daraId, cookie = owner, password = OWNER.password) =>
    call('POST', `/api/team/members/${id}/password-reset`, cookie, { password });
  const link = async () => (await ask()).json<CreatedPasswordReset>().token;
  const use = (token: string, password = NEXT) =>
    call('POST', '/api/password-resets/use', undefined, { token, password });
  const login = async (email: string, password: string) =>
    (await call('POST', '/api/auth/login', undefined, { email, password })).statusCode;

  beforeEach(async () => {
    t = await createTestApp();
    owner = await setupOwnerSession(t.app);
    ({ cookie: dara, id: daraId } = await join_(DARA));
  });
  afterEach(async () => t.close());

  it('lets a teammate choose a new one, once, and ends everything the old one opened', async () => {
    const access = (await call('POST', '/api/me/tokens', dara, { name: 'editor' })).statusCode;
    expect(access).toBeLessThan(300);
    const token = await link();
    // Nothing changes until it is used.
    expect(await login(DARA.email, DARA.password)).toBe(200);
    expect(
      (await call('POST', '/api/password-resets/preview', undefined, { token })).json(),
    ).toEqual({ name: 'Dara', email: DARA.email, organizationName: OWNER.organizationName });

    expect((await use(token, 'short')).statusCode).toBe(400);
    const done = await use(token);
    expect(done.statusCode).toBe(200);
    // It signs nobody in.
    expect(done.headers['set-cookie']).toBeUndefined();
    expect((await call('GET', '/api/auth/me', dara)).statusCode).toBe(401);
    expect(await login(DARA.email, DARA.password)).toBe(401);
    expect(await login(DARA.email, NEXT)).toBe(200);
    expect(await t.handle.db.selectFrom('access_tokens').selectAll().execute()).toEqual([]);
    expect((await use(token)).statusCode).toBe(410);
    // The same account, and the owner hears of it.
    const inbox = (await call('GET', '/api/inbox', owner)).json<Inbox>();
    expect(JSON.stringify(inbox)).toContain('Dara has a new password');
  });

  it('keeps no secret, in the data or in the audit log', async () => {
    const token = await link();
    const kept = JSON.stringify([
      await t.handle.db.selectFrom('password_resets').selectAll().execute(),
      await t.handle.db.selectFrom('audit_logs').selectAll().execute(),
    ]);
    expect(kept).toContain('user.password_reset_link');
    expect(kept).not.toContain(token);
  });

  it('needs an owner, with their own password, and stops guessing', async () => {
    expect((await ask(daraId, dara, DARA.password)).statusCode).toBe(403);
    expect((await call('POST', `/api/team/members/${daraId}/password-reset`)).statusCode).toBe(401);
    for (let i = 0; i < 5; i++) {
      expect((await ask(daraId, owner, 'wrong')).statusCode).toBe(400);
    }
    expect((await ask()).statusCode).toBe(429);
  });

  it('never makes a link for an owner over the network', async () => {
    const sam = await join_({ ...DARA, name: 'Sam', email: 'sam@example.com' }, 'owner');
    const res = await ask(sam.id);
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: string }>().error).toBe('owner_reset');
  });

  it('stops a link that is old, replaced, or no longer wanted', async () => {
    const replaced = await link();
    const token = await link();
    expect((await use(replaced)).statusCode).toBe(410);
    // They remembered it after all, and changed it themselves.
    await call('PUT', '/api/me/password', dara, {
      currentPassword: DARA.password,
      newPassword: 'chosen by myself now',
    });
    expect((await use(token)).statusCode).toBe(410);

    const old = await link();
    await t.handle.db
      .updateTable('password_resets')
      .set({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .execute();
    expect((await use(old)).statusCode).toBe(410);

    // Dara became an owner: a link made for a member must not open an owner's account.
    const before = await link();
    await call('PATCH', `/api/team/members/${daraId}`, owner, { role: 'owner' });
    expect((await use(before)).statusCode).toBe(410);
  });

  it('stops the links of an owner who is removed or no longer one', async () => {
    const sam = await join_({ ...DARA, name: 'Sam', email: 'sam@example.com' }, 'owner');
    const make = async () =>
      (await ask(daraId, sam.cookie, DARA.password)).json<CreatedPasswordReset>().token;
    const demoted = await make();
    await call('PATCH', `/api/team/members/${sam.id}`, owner, { role: 'member' });
    expect((await use(demoted)).statusCode).toBe(410);
    await call('PATCH', `/api/team/members/${sam.id}`, owner, { role: 'owner' });
    const removed = await make();
    expect((await call('DELETE', `/api/team/members/${sam.id}`, owner)).statusCode).toBe(204);
    expect((await use(removed)).statusCode).toBe(410);
  });

  it('stops someone who tries many links', async () => {
    const guess = `rst_${'x'.repeat(43)}`;
    for (let i = 0; i < 20; i++) expect((await use(guess)).statusCode).toBe(410);
    expect((await use(guess)).statusCode).toBe(429);
  });

  it('closes the live stream of a page that was open', async () => {
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = t.app.server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, { headers: { cookie: dara } });
    const ended = res.text();
    expect((await use(await link())).statusCode).toBe(200);
    expect(await ended).toContain('retry');
  }, 10_000);
});

describe('resetting on the computer that runs Worklyn (D250)', () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'worklyn-reset-'))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('works on its own data while a server has it open, and makes none', async () => {
    const db = { type: 'sqlite' as const, file: join(dir, 'worklyn.db') };
    expect((await resetHere({ db }, null)).kind).toBe('no_data');
    const handle = connect(db);
    try {
      expect((await resetHere({ db }, null)).kind).toBe('no_data');
      await migrateToLatest(handle.db);
      await setupOwner(handle.db, OWNER);
      expect(await resetHere({ db }, 'nobody@example.com')).toEqual({
        kind: 'who',
        owners: [OWNER.email],
      });
      expect(await resetHere({ db }, null)).toMatchObject({ kind: 'made', email: OWNER.email });
      expect(await resetHere({ db }, ' Owner@Example.com ')).toMatchObject({ kind: 'made' });
      const rows = await handle.db.selectFrom('password_resets').selectAll().execute();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.created_by).toBeNull();
      await handle.db.schema.dropTable('password_resets').execute();
      expect((await resetHere({ db }, null)).kind).toBe('old_data');
    } finally {
      await handle.destroy();
    }
  });
});
