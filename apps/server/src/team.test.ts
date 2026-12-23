import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CreatedInvite, InvitePreview, Me, Project, Team } from '@worklyn/shared';
import { createTestApp, sessionCookie, setupOwnerSession, type TestApp } from './test-utils.js';

const MEMBER = { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' };

describe('team: invites, roles and owner-only actions', () => {
  let t: TestApp;
  let owner: string;

  const call = (method: string, url: string, cookie?: string, payload?: object) =>
    t.app.inject({
      method: method as 'GET',
      url,
      ...(cookie && { headers: { cookie } }),
      ...(payload && { payload }),
    });

  async function invite(role: 'member' | 'owner' = 'member') {
    const res = await call('POST', '/api/team/invites', owner, { role });
    expect(res.statusCode).toBe(201);
    return res.json() as CreatedInvite;
  }

  async function join(token: string, person = MEMBER) {
    const res = await call('POST', `/api/invites/${token}/accept`, undefined, person);
    return { res, cookie: res.statusCode === 201 ? sessionCookie(res) : '' };
  }

  beforeEach(async () => {
    t = await createTestApp();
    owner = await setupOwnerSession(t.app);
  });
  afterEach(async () => t.close());

  it('invites a teammate by link who then has their own member account', async () => {
    const { token, invite: pending } = await invite();
    expect(token).toMatch(/^inv_/);
    expect(pending.role).toBe('member');

    const preview = (await call('GET', `/api/invites/${token}`)).json() as InvitePreview;
    expect(preview).toMatchObject({ role: 'member' });
    expect(preview.organizationName).toBeTruthy();

    const { res, cookie } = await join(token);
    expect(res.statusCode).toBe(201);
    const me = (await call('GET', '/api/auth/me', cookie)).json() as Me;
    expect(me.user).toMatchObject({ name: 'Dara', email: 'dara@example.com', role: 'member' });

    // Both people see the team; the invite is no longer pending.
    const team = (await call('GET', '/api/team', cookie)).json() as Team;
    expect(team.members.map((m) => m.role)).toEqual(['owner', 'member']);
    expect(team.invites).toEqual([]);

    // A link works once.
    expect((await join(token, { ...MEMBER, email: 'other@example.com' })).res.statusCode).toBe(410);
  });

  it('lets members do the daily work but keeps workspace settings and shipping for owners', async () => {
    const project = (
      await call('POST', '/api/projects', owner, {
        name: 'Shop',
        repoUrl: 'https://example.com/shop.git',
      })
    ).json() as Project;
    const { cookie: member } = await join((await invite()).token);

    // Daily work: allowed.
    expect((await call('GET', '/api/projects', member)).statusCode).toBe(200);
    expect((await call('GET', '/api/workers', member)).statusCode).toBe(200);
    expect(
      (
        await call('POST', '/api/tasks', member, {
          projectId: project.id,
          role: 'backend',
          title: 'Fix it',
          description: 'Do the thing',
        })
      ).statusCode,
    ).toBe(201);

    // Owner-only: projects, workers, integrations, agents, team, shipping.
    const forbidden: [string, string, object?][] = [
      ['POST', '/api/projects', { name: 'X', repoUrl: 'https://example.com/x.git' }],
      ['PATCH', `/api/projects/${project.id}`, { name: 'Renamed' }],
      ['DELETE', `/api/projects/${project.id}`],
      ['POST', '/api/workers', { name: 'Laptop' }],
      ['PUT', '/api/integrations/flow', { url: 'https://flow.example/mcp', token: '12345678' }],
      ['POST', '/api/team/invites', { role: 'member' }],
      ['POST', '/api/goals/any/ship', {}],
      ['POST', '/api/goals/any/push', {}],
    ];
    for (const [method, url, body] of forbidden) {
      const res = await call(method, url, member, body);
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json()).toMatchObject({ error: 'owner_only' });
    }
  });

  it('rejects expired, revoked and duplicate-email invites', async () => {
    const revoked = await invite();
    expect((await call('DELETE', `/api/team/invites/${revoked.invite.id}`, owner)).statusCode).toBe(
      204,
    );
    expect((await call('GET', `/api/invites/${revoked.token}`)).statusCode).toBe(410);

    const expired = await invite();
    await t.handle.db
      .updateTable('invites')
      .set({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .where('id', '=', expired.invite.id)
      .execute();
    expect((await join(expired.token)).res.statusCode).toBe(410);

    const ownerEmail = ((await call('GET', '/api/auth/me', owner)).json() as Me).user.email;
    const dup = await join((await invite()).token, { ...MEMBER, email: ownerEmail });
    expect(dup.res.statusCode).toBe(409);
  });

  it('changes roles, keeps at least one owner, and signs removed members out', async () => {
    const { cookie: member } = await join((await invite()).token);
    const team = (await call('GET', '/api/team', owner)).json() as Team;
    const [me, dara] = team.members;

    // The only owner can't step down or remove themselves.
    expect(
      (await call('PATCH', `/api/team/members/${me!.id}`, owner, { role: 'member' })).statusCode,
    ).toBe(400);
    expect((await call('DELETE', `/api/team/members/${me!.id}`, owner)).statusCode).toBe(400);

    // Promote, then the new owner can act as one.
    await call('PATCH', `/api/team/members/${dara!.id}`, owner, { role: 'owner' });
    expect((await call('POST', '/api/team/invites', member, { role: 'member' })).statusCode).toBe(
      201,
    );

    // Removing someone ends their sessions.
    expect((await call('DELETE', `/api/team/members/${dara!.id}`, owner)).statusCode).toBe(204);
    expect((await call('GET', '/api/auth/me', member)).statusCode).toBe(401);
  });

  it('stops the invite links of an owner who is removed or made a member (D208)', async () => {
    const team = async () => (await call('GET', '/api/team', owner)).json() as Team;
    const second = { ...MEMBER, email: 'second@example.com' };
    const third = { ...MEMBER, email: 'third@example.com' };
    const mine = await invite();
    const makeInvite = async (cookie: string) =>
      (await call('POST', '/api/team/invites', cookie, { role: 'owner' })).json() as CreatedInvite;

    // Made a member: the link stops, and stays stopped when they are an owner again.
    const dara = await join((await invite('owner')).token);
    const daraId = (await team()).members.find((m) => m.email === MEMBER.email)!.id;
    const kept = await makeInvite(dara.cookie);
    expect((await team()).invites).toHaveLength(2);
    await call('PATCH', `/api/team/members/${daraId}`, owner, { role: 'member' });
    expect((await call('GET', `/api/invites/${kept.token}`)).statusCode).toBe(410);
    await call('PATCH', `/api/team/members/${daraId}`, owner, { role: 'owner' });
    expect((await join(kept.token, second)).res.statusCode).toBe(410);

    // Removed: the same.
    const again = await makeInvite(dara.cookie);
    await call('DELETE', `/api/team/members/${daraId}`, owner);
    expect((await join(again.token, second)).res.statusCode).toBe(410);

    // Left over from someone removed before this fix.
    const old = await invite('owner');
    await t.handle.db
      .updateTable('invites')
      .set({ created_by: daraId })
      .where('id', '=', old.invite.id)
      .execute();
    expect((await join(old.token, second)).res.statusCode).toBe(410);

    // Other people's links still work.
    expect((await team()).invites.map((i) => i.id)).toEqual([mine.invite.id]);
    expect((await join(mine.token, third)).res.statusCode).toBe(201);
  });
});
