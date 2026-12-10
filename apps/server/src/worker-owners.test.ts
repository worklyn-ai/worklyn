import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CreatedInvite, EnrolledWorker, Me, Worker } from '@worklyn/shared';
import { createTestApp, setupOwnerSession, type TestApp } from './test-utils.js';

describe('workers belong to people (D68)', () => {
  let t: TestApp;
  let owner: string;
  let ownerId: string;
  let memberId: string;
  const call = (method: string, url: string, payload?: object) =>
    t.app.inject({
      method: method as 'GET',
      url,
      headers: { cookie: owner },
      ...(payload && { payload }),
    });

  beforeEach(async () => {
    t = await createTestApp();
    owner = await setupOwnerSession(t.app);
    ownerId = ((await call('GET', '/api/auth/me')).json() as Me).user.id;
    const invite = (
      await call('POST', '/api/team/invites', { role: 'member' })
    ).json() as CreatedInvite;
    const joined = await t.app.inject({
      method: 'POST',
      url: `/api/invites/${invite.token}/accept`,
      payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
    });
    memberId = (joined.json() as Me).user.id;
  });
  afterEach(async () => t.close());

  it('records whose machine a worker is, and lets the owner change it', async () => {
    const mine = (await call('POST', '/api/workers', { name: 'Lead PC' })).json() as EnrolledWorker;
    expect(mine.worker.owner).toMatchObject({ id: ownerId });

    const theirs = (
      await call('POST', '/api/workers', {
        name: 'Dara PC',
        maxConcurrency: 5,
        ownerUserId: memberId,
      })
    ).json() as EnrolledWorker;
    expect(theirs.worker.owner).toEqual({ id: memberId, name: 'Dara' });

    const shared = (
      await call('PATCH', `/api/workers/${theirs.worker.id}`, { ownerUserId: null })
    ).json() as Worker;
    expect(shared.owner).toBeNull();

    const bad = await call('POST', '/api/workers', { name: 'X', ownerUserId: 'not-a-user' });
    expect(bad.statusCode).toBe(400);
  });
});
