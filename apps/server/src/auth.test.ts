import { afterEach, describe, expect, it } from 'vitest';
import { meSchema } from '@worklyn/shared';
import { connect, migrateToLatest } from '@worklyn/db';
import { buildApp } from './app.js';
import { hashPassword, verifyPassword } from './auth/password.js';
import {
  createTestApp,
  OWNER,
  sessionCookie,
  setupOwnerSession,
  type TestApp,
} from './test-utils.js';

let t: TestApp;
afterEach(async () => t?.close());

describe('password hashing', () => {
  it('verifies the right password only', async () => {
    const hash = await hashPassword('correct-horse');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('correct-horse', hash)).toBe(true);
    expect(await verifyPassword('wrong-horse', hash)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });
});

describe('first-run setup', () => {
  it('reports setup needed, then creates owner, org, session and default agents', async () => {
    t = await createTestApp();
    expect((await t.app.inject({ url: '/api/setup' })).json()).toEqual({ needsSetup: true });

    const res = await t.app.inject({ method: 'POST', url: '/api/setup', payload: OWNER });
    expect(res.statusCode).toBe(201);
    const me = meSchema.parse(res.json());
    expect(me.user.email).toBe(OWNER.email);
    expect(me.organization.name).toBe('Acme');

    const cookie = res.cookies.find((c) => c.name === 'worklyn_session');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax' });

    expect((await t.app.inject({ url: '/api/setup' })).json()).toEqual({ needsSetup: false });
    const agents = await t.app.inject({
      url: '/api/agents',
      headers: { cookie: sessionCookie(res) },
    });
    expect(agents.json()).toHaveLength(5);
  });

  it('needs the one-time setup token when the server has one', async () => {
    const handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    const app = await buildApp({ db: handle.db, setupToken: 'one-time-token' });
    t = { app, handle, close: async () => (await app.close(), await handle.destroy()) };
    const post = (headers: Record<string, string>) =>
      app.inject({ method: 'POST', url: '/api/setup', payload: OWNER, headers });

    for (const headers of [{}, { 'x-setup-token': 'guess' }] as Record<string, string>[]) {
      const refused = await post(headers);
      expect(refused.statusCode).toBe(403);
      expect(refused.json()).toMatchObject({ error: 'setup_token_required' });
    }
    expect((await post({ 'x-setup-token': 'one-time-token' })).statusCode).toBe(201);
  });

  it('can only run once', async () => {
    t = await createTestApp();
    await setupOwnerSession(t.app);
    const again = await t.app.inject({ method: 'POST', url: '/api/setup', payload: OWNER });
    expect(again.statusCode).toBe(409);
  });

  it('validates input', async () => {
    t = await createTestApp();
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/setup',
      payload: { ...OWNER, password: 'short', email: 'nope' },
    });
    expect(res.statusCode).toBe(400);
    const paths = (res.json().issues as { path: string }[]).map((i) => i.path).sort();
    expect(paths).toEqual(['email', 'password']);
  });
});

describe('login / logout', () => {
  it('logs in with correct credentials (email case-insensitive) and out again', async () => {
    t = await createTestApp();
    await setupOwnerSession(t.app);

    const login = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'OWNER@example.com', password: OWNER.password },
    });
    expect(login.statusCode).toBe(200);
    const cookie = sessionCookie(login);
    expect((await t.app.inject({ url: '/api/auth/me', headers: { cookie } })).statusCode).toBe(200);

    const logout = await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie },
    });
    expect(logout.statusCode).toBe(204);
    expect((await t.app.inject({ url: '/api/auth/me', headers: { cookie } })).statusCode).toBe(401);
  });

  it('rejects wrong passwords and unknown emails with the same error', async () => {
    t = await createTestApp();
    await setupOwnerSession(t.app);
    for (const payload of [
      { email: OWNER.email, password: 'wrong-password' },
      { email: 'nobody@example.com', password: 'whatever-pass' },
    ]) {
      const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload });
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toBe('invalid_credentials');
    }
  });

  const signIn = (email: string, password: string) =>
    t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });

  it('rate-limits repeated failures', async () => {
    t = await createTestApp();
    await setupOwnerSession(t.app);
    const attempt = () =>
      t.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: OWNER.email, password: 'wrong-password' },
      });
    for (let i = 0; i < 10; i++) expect((await attempt()).statusCode).toBe(401);
    expect((await attempt()).statusCode).toBe(429);
  });

  it('tries no more than the limit when many guesses come at once', async () => {
    t = await createTestApp();
    await setupOwnerSession(t.app);
    const answers = await Promise.all(
      Array.from({ length: 40 }, (_, i) => signIn(OWNER.email, `wrong-password-${i}`)),
    );
    expect(answers.filter((r) => r.statusCode === 401)).toHaveLength(10);
  });

  it("does not lock out a colleague behind the same address, and can't be reset by signing in", async () => {
    t = await createTestApp();
    await setupOwnerSession(t.app);
    for (let i = 0; i < 12; i++) await signIn('sam@example.com', 'wrong-password');
    expect((await signIn(OWNER.email, OWNER.password)).statusCode).toBe(200);
    // One address trying many accounts still stops, whatever else it signs in to.
    const codes: number[] = [];
    for (let i = 0; i < 60; i++) {
      codes.push((await signIn(`user${i}@example.com`, 'wrong-password')).statusCode);
      if (i === 20) await signIn(OWNER.email, OWNER.password);
    }
    expect(codes.at(-1)).toBe(429);
  });
});

describe('protection', () => {
  it('requires auth for protected routes', async () => {
    t = await createTestApp();
    for (const url of ['/api/auth/me', '/api/projects', '/api/agents']) {
      const res = await t.app.inject({ url });
      expect(res.statusCode).toBe(401);
    }
  });

  it('rejects cross-origin writes', async () => {
    t = await createTestApp();
    const cookie = await setupOwnerSession(t.app);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie, origin: 'https://evil.example', host: 'localhost:5690' },
      payload: { name: 'X', repoUrl: 'https://github.com/a/b.git' },
    });
    expect(res.statusCode).toBe(403);
  });
});
