import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { CreatedInvite, Me, Team } from '@worklyn/shared';
import { buildApp } from './app.js';
import { imageType } from './services/profile.js';
import { OWNER, setupOwnerSession, sessionCookie } from './test-utils.js';

// A 1×1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const WEBP = Buffer.concat([
  Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1'),
  Buffer.alloc(8),
]);

describe('profile and photo (D93)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let dataDir: string;
  let cookie: string;

  const call = (method: 'GET' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const avatars = () => {
    try {
      return readdirSync(join(dataDir, 'avatars'));
    } catch {
      return [];
    }
  };

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    dataDir = mkdtempSync(join(tmpdir(), 'worklyn-profile-'));
    app = await buildApp({ db: handle.db, dataDir });
    cookie = await setupOwnerSession(app);
  });

  afterEach(async () => {
    await app.close();
    await handle.destroy();
  });

  it('knows image types by their bytes, not their name', () => {
    expect(imageType(PNG)).toBe('image/png');
    expect(imageType(WEBP)).toBe('image/webp');
    expect(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(12).fill(0)]))).toBe(
      'image/jpeg',
    );
    expect(imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
  });

  it('changes your name', async () => {
    const me = (await call('PATCH', '/api/me/profile', { name: '  Sokha Chan ' })).json<Me>();
    expect(me.user).toMatchObject({ name: 'Sokha Chan', avatarUrl: null });
    expect((await call('GET', '/api/auth/me')).json<Me>().user.name).toBe('Sokha Chan');
    expect((await call('PATCH', '/api/me/profile', { name: ' ' })).statusCode).toBe(400);
  });

  it('changes your password and signs you out everywhere else', async () => {
    const login = (password: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: OWNER.email, password },
      });
    const laptop = sessionCookie(await login(OWNER.password));
    const next = 'a brand new passphrase';

    const wrong = await call('PUT', '/api/me/password', {
      currentPassword: 'not it',
      newPassword: next,
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({
      error: 'wrong_password',
      issues: [{ path: 'currentPassword' }],
    });
    // Too short, or the same as before.
    expect(
      (
        await call('PUT', '/api/me/password', {
          currentPassword: OWNER.password,
          newPassword: 'short',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await call('PUT', '/api/me/password', {
          currentPassword: OWNER.password,
          newPassword: OWNER.password,
        })
      ).statusCode,
    ).toBe(400);

    const ok = await call('PUT', '/api/me/password', {
      currentPassword: OWNER.password,
      newPassword: next,
    });
    expect(ok.statusCode).toBe(204);
    // This session stays; the other device is signed out; only the new password works.
    expect((await call('GET', '/api/auth/me')).statusCode).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: laptop } }))
        .statusCode,
    ).toBe(401);
    expect((await login(OWNER.password)).statusCode).toBe(401);
    expect((await login(next)).statusCode).toBe(200);
  });

  it('stops guessing the current password after a few tries', async () => {
    for (let i = 0; i < 5; i++) {
      await call('PUT', '/api/me/password', {
        currentPassword: `guess ${i}`,
        newPassword: 'x'.repeat(12),
      });
    }
    const blocked = await call('PUT', '/api/me/password', {
      currentPassword: OWNER.password,
      newPassword: 'x'.repeat(12),
    });
    expect(blocked.statusCode).toBe(429);
  });

  it('sets, replaces and removes a photo that only teammates can see', async () => {
    const set = await call('PUT', '/api/me/avatar', {
      image: `data:image/png;base64,${PNG.toString('base64')}`,
    });
    expect(set.statusCode).toBe(200);
    const first = set.json<Me>().user.avatarUrl!;
    expect(first).toMatch(/^\/api\/avatars\/[a-f0-9]{32}$/);

    const photo = await call('GET', first);
    expect(photo.statusCode).toBe(200);
    expect(photo.headers['content-type']).toBe('image/png');
    expect(photo.headers['x-content-type-options']).toBe('nosniff');
    expect(photo.headers['cache-control']).toContain('immutable');
    expect(photo.rawPayload.equals(PNG)).toBe(true);

    // Teammates see it in the team list and can load it; strangers can't.
    const team = (await call('GET', '/api/team')).json<Team>();
    expect(team.members[0]?.avatarUrl).toBe(first);
    expect((await app.inject({ method: 'GET', url: first })).statusCode).toBe(401);
    const replaced = (
      await call('PUT', '/api/me/avatar', { image: WEBP.toString('base64') })
    ).json<Me>();
    const second = replaced.user.avatarUrl!;
    expect(second).not.toBe(first);
    // The old photo is gone, its link stops working, and only one file is kept.
    expect((await call('GET', first)).statusCode).toBe(404);
    expect((await call('GET', second)).headers['content-type']).toBe('image/webp');
    expect(avatars()).toHaveLength(1);

    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/team/invites',
        headers: { cookie },
        payload: { role: 'member' },
      })
    ).json<CreatedInvite>();
    const member = sessionCookie(
      await app.inject({
        method: 'POST',
        url: `/api/invites/${created.token}/accept`,
        payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
      }),
    );
    expect(
      (await app.inject({ method: 'GET', url: second, headers: { cookie: member } })).statusCode,
    ).toBe(200);

    const removed = (await call('DELETE', '/api/me/avatar')).json<Me>();
    expect(removed.user.avatarUrl).toBeNull();
    expect((await call('GET', second)).statusCode).toBe(404);
    expect(avatars()).toHaveLength(0);
  });

  it('refuses anything that is not a small PNG, JPEG or WebP', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
    const bad = await call('PUT', '/api/me/avatar', { image: svg.toString('base64') });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ error: 'bad_image' });
    const big = Buffer.concat([PNG, Buffer.alloc(600 * 1024)]);
    expect(
      (await call('PUT', '/api/me/avatar', { image: big.toString('base64') })).statusCode,
    ).toBe(400);
    expect((await call('GET', '/api/avatars/not-a-photo')).statusCode).toBe(404);
    expect(avatars()).toHaveLength(0);
  });
});
