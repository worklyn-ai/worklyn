import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION,
  type CreatedInvite,
  type EnrolledWorker,
  type Goal,
  type Me,
  type Project,
  type Task,
  type Team,
} from '@worklyn/shared';
import { LiveBus } from './live/bus.js';
import { isGated, scopeOf } from './services/access.js';
import { notify } from './services/notifications.js';
import { listShareLinks } from './services/share-links.js';
import { createTestApp, sessionCookie, setupOwnerSession, type TestApp } from './test-utils.js';

/** Members invited to some projects (D217): the others don't exist for them. */
describe('project access', () => {
  let t: TestApp;
  let owner: string;
  let ownerId: string;
  let open: Project;
  let hidden: Project;
  let hiddenTask: Task;
  let hiddenGoal: Goal;

  const call = (method: string, url: string, cookie: string, payload?: object) =>
    t.app.inject({
      method: method as 'GET',
      url,
      headers: { cookie },
      ...(payload && { payload }),
    });
  const get = async <T>(url: string, cookie: string) => {
    const res = await call('GET', url, cookie);
    expect(res.statusCode, `${url} ${res.body}`).toBe(200);
    return res.json() as T;
  };
  const project = async (name: string) =>
    (
      await call('POST', '/api/projects', owner, {
        name,
        repoUrl: `https://example.com/${name.toLowerCase()}.git`,
      })
    ).json() as Project;
  const task = async (cookie: string, projectId: string, title: string, more: object = {}) =>
    call('POST', '/api/tasks', cookie, {
      projectId,
      role: 'backend',
      title,
      description: 'Do it',
      ...more,
    });

  async function join(projectIds: string[] | null, name = 'Dara') {
    const made = await call('POST', '/api/team/invites', owner, { role: 'member', projectIds });
    expect(made.statusCode, made.body).toBe(201);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/invites/${(made.json() as CreatedInvite).token}/accept`,
      payload: {
        name,
        email: `${name.toLowerCase()}@example.com`,
        password: 'correct horse battery',
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    const cookie = sessionCookie(res);
    return { cookie, id: (await get<Me>('/api/auth/me', cookie)).user.id };
  }
  const setProjects = (id: string, projectIds: string[] | null) =>
    call('PUT', `/api/team/members/${id}/projects`, owner, { projectIds });

  beforeEach(async () => {
    t = await createTestApp();
    owner = await setupOwnerSession(t.app);
    ownerId = (await get<Me>('/api/auth/me', owner)).user.id;
    open = await project('Shop');
    hidden = await project('Secretplans');
    hiddenTask = (await task(owner, hidden.id, 'Secretplans task')).json() as Task;
    hiddenGoal = (
      await call('POST', '/api/goals', owner, {
        projectId: hidden.id,
        title: 'Secretplans goal',
        prompt: 'Something nobody else should read',
      })
    ).json() as Goal;
    expect(hiddenGoal.id).toBeTruthy();
  });
  afterEach(async () => t.close());

  it('shows only the chosen projects, in every list', async () => {
    const { cookie } = await join([open.id]);
    const mine = (await task(cookie, open.id, 'Fix the cart')).json() as Task;

    expect((await get<Project[]>('/api/projects', cookie)).map((p) => p.id)).toEqual([open.id]);
    for (const url of [
      '/api/projects',
      '/api/tasks',
      '/api/goals',
      '/api/approvals',
      '/api/conversations',
      '/api/automations',
      '/api/inbox',
      `/api/usage?since=${new Date(Date.now() - 86_400_000).toISOString()}`,
      '/api/workers',
      '/api/team',
      '/api/me/project-folders',
      '/api/me/clone',
      '/api/agents',
    ]) {
      const res = await call('GET', url, cookie);
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).not.toContain('Secretplans');
      expect(res.body, url).not.toContain(hidden.id);
      expect(res.body, url).not.toContain(hiddenTask.id);
      expect(res.body, url).not.toContain(hiddenGoal.id);
    }
    expect((await call('GET', '/api/tasks', cookie)).body).toContain(mine.id);
    // The owner still sees both.
    expect(await get<Project[]>('/api/projects', owner)).toHaveLength(2);
  });

  it('answers "not found" for anything of a hidden project, and changes nothing', async () => {
    const { cookie } = await join([open.id]);
    const link = (
      await call('POST', `/api/tasks/${hiddenTask.id}/share`, owner, { days: 7 })
    ).json() as { id?: string };
    const calls: [string, string, object?][] = [
      ['GET', `/api/tasks/${hiddenTask.id}`],
      ['GET', `/api/tasks/${hiddenTask.id}/diff`],
      ['GET', `/api/tasks/${hiddenTask.id}/people`],
      ['POST', `/api/tasks/${hiddenTask.id}/cancel`, {}],
      ['POST', `/api/tasks/${hiddenTask.id}/notes`, { text: 'hi' }],
      ['DELETE', `/api/tasks/${hiddenTask.id}`],
      ['GET', `/api/goals/${hiddenGoal.id}`],
      ['DELETE', `/api/goals/${hiddenGoal.id}`],
      ['GET', `/api/projects/${hidden.id}/map`],
      ['GET', `/api/projects/${hidden.id}/memories`],
      ['GET', `/api/tasks?projectId=${hidden.id}`],
      [
        'POST',
        '/api/tasks',
        { projectId: hidden.id, role: 'backend', title: 'x', description: 'y' },
      ],
      ['POST', '/api/goals', { projectId: hidden.id, title: 'xxxx', prompt: 'yyyy' }],
      ['POST', '/api/conversations', { projectId: hidden.id }],
      ...(link.id ? ([['DELETE', `/api/share-links/${link.id}`]] as [string, string][]) : []),
    ];
    for (const [method, url, body] of calls) {
      const res = await call(method, url, cookie, body);
      expect(res.statusCode, `${method} ${url} ${res.body}`).toBe(404);
    }
    expect((await call('GET', `/api/tasks/${hiddenTask.id}`, owner)).statusCode).toBe(200);
  });

  /**
   * A new route must say how a hidden project stays hidden: its `:id` is gated in
   * services/access.ts, or it is listed here because it never carries one project's data (or
   * its query follows the scope, as the first test checks).
   */
  it('knows every route that takes an id', () => {
    const free = [
      /^\/api\/agents\/:id/,
      /^\/api\/attachments\/:id$/,
      /^\/api\/avatars\/:id$/,
      // Checked against the person's own projects, tested below.
      /^\/api\/project-logos\/:id$/,
      /^\/api\/connectors\/:id/,
      /^\/api\/invites\/:token/,
      /^\/api\/me\//,
      /^\/api\/team\//,
      /^\/api\/workers\/:id$/,
      // Its own credentials: a guest link, a webhook secret, a worker's token.
      /^\/api\/public\/share\/:token$/,
      /^\/hooks\/automations\/:id$/,
      // Tools for a run, with that run's own token.
      /^\/mcp\/connectors\/:id$/,
      /^\/git\//,
      /^\/\*$/,
      /^\*$/,
    ];
    const routes = [...new Set(t.routes ?? [])].filter((r) => /[:*]/.test(r));
    expect(routes.length).toBeGreaterThan(40);
    const unknown = routes.filter((r) => !isGated(r) && !free.some((f) => f.test(r)));
    expect(unknown).toEqual([]);
  });

  it('shows a logo and a request only to people of its project (D249)', async () => {
    const { cookie, id } = await join(null);
    const image =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const put = await call('PUT', `/api/projects/${hidden.id}/logo`, owner, { image });
    expect(put.statusCode).toBe(204);
    // Only owners change it.
    expect(
      (await call('PUT', `/api/projects/${hidden.id}/logo`, cookie, { image })).statusCode,
    ).toBe(403);
    const url = (await call('GET', '/api/project-logos', cookie)).json<Record<string, string>>()[
      hidden.id
    ]!;
    expect((await call('GET', url, cookie)).statusCode).toBe(200);
    await setProjects(id, [open.id]);
    expect((await call('GET', '/api/project-logos', cookie)).json()).toEqual({});
    expect((await call('GET', url, cookie)).statusCode).toBe(404);

    const now = new Date().toISOString();
    const task = (
      await call('POST', '/api/tasks', owner, {
        projectId: hidden.id,
        title: 'Secretplans',
        description: 'x',
        role: 'backend',
      })
    ).json<{ id: string }>();
    const { orgId } = await t.handle.db
      .selectFrom('projects')
      .select('organization_id as orgId')
      .where('id', '=', hidden.id)
      .executeTakeFirstOrThrow();
    await t.handle.db
      .insertInto('requests')
      .values({
        id: 'r-hidden',
        organization_id: orgId,
        project_id: hidden.id,
        number: 1,
        kind: 'change',
        title: 'Secretplans page',
        why: 'x',
        done_when: '[]',
        dev_notes: '{}',
        size: 's',
        status: 'building',
        task_id: task.id,
        created_at: now,
        updated_at: now,
      } as never)
      .execute();
    const of = async (who: string) =>
      (await call('GET', `/api/work-request?taskId=${task.id}`, who)).json<{ request: unknown }>();
    expect((await of(owner)).request).toMatchObject({ id: 'r-hidden', number: 1, draft: null });
    expect((await of(cookie)).request).toBeNull();
  });

  it('gates chats, automations and memories by their project', async () => {
    const { cookie, id } = await join(null);
    const chat = (
      await call('POST', '/api/conversations', cookie, { projectId: hidden.id })
    ).json() as { id: string };
    expect((await call('GET', `/api/conversations/${chat.id}`, cookie)).statusCode).toBe(200);
    const memory = (
      await call('POST', `/api/projects/${hidden.id}/memories`, cookie, {
        kind: 'fact',
        text: 'Secretplans uses tabs',
      })
    ).json() as { id: string };
    expect((await setProjects(id, [open.id])).statusCode).toBe(200);
    expect((await call('GET', `/api/conversations/${chat.id}`, cookie)).statusCode).toBe(404);
    expect((await call('GET', '/api/conversations', cookie)).body).not.toContain(chat.id);
    expect((await call('DELETE', `/api/memories/${memory.id}`, cookie)).statusCode).toBe(404);
  });

  it('gives work back when someone loses a project, at once and everywhere', async () => {
    const { cookie, id } = await join(null);
    await t.handle.db
      .updateTable('tasks')
      .set({ assignee_id: id })
      .where('id', '=', hiddenTask.id)
      .execute();
    const automation = (
      await call('POST', '/api/automations', cookie, {
        projectId: hidden.id,
        name: 'Nightly',
        enabled: true,
        schedule: { frequency: 'daily', time: '02:00', timezone: 'UTC' },
        action: { kind: 'task', role: 'backend', title: 'Tidy', prompt: 'Tidy it up' },
      })
    ).json() as { id: string };
    await notify(t.handle.db, new LiveBus(), {
      orgId: (await get<Me>('/api/auth/me', owner)).organization.id,
      userId: id,
      tone: 'info',
      title: 'Secretplans is ready',
      body: '',
      link: `/tasks/${hiddenTask.id}`,
    });
    expect((await call('GET', '/api/inbox', cookie)).body).toContain('Secretplans');

    expect((await setProjects(id, [open.id])).statusCode).toBe(200);
    expect((await call('GET', '/api/projects', cookie)).body).not.toContain('Secretplans');
    expect((await call('GET', '/api/inbox', cookie)).body).not.toContain('Secretplans');
    const row = await t.handle.db
      .selectFrom('tasks')
      .select('assignee_id')
      .where('id', '=', hiddenTask.id)
      .executeTakeFirstOrThrow();
    expect(row.assignee_id).toBeNull();
    expect(automation.id).toBeTruthy();
    const paused = await t.handle.db
      .selectFrom('automations')
      .select(['enabled', 'created_by', 'paused_reason'])
      .where('id', '=', automation.id)
      .executeTakeFirstOrThrow();
    expect(paused).toMatchObject({ enabled: 0, created_by: ownerId });
    expect(paused.paused_reason).toContain('Dara');
    // Nothing new about it reaches them.
    await notify(t.handle.db, new LiveBus(), {
      orgId: (await get<Me>('/api/auth/me', owner)).organization.id,
      userId: id,
      tone: 'info',
      title: 'Secretplans again',
      body: '',
      link: `/goals/${hiddenGoal.id}`,
    });
    expect((await call('GET', '/api/inbox', cookie)).body).not.toContain('Secretplans');

    // And back again.
    expect((await setProjects(id, null)).statusCode).toBe(200);
    expect(await get<Project[]>('/api/projects', cookie)).toHaveLength(2);
  });

  it('refuses to assign work to someone who can’t open the project', async () => {
    const { id } = await join([open.id]);
    const machine = await call('POST', '/api/workers', owner, { name: 'Laptop', ownerUserId: id });
    expect(machine.statusCode).toBe(201);
    const refused = await call('PUT', `/api/tasks/${hiddenTask.id}/assignee`, owner, {
      assigneeId: id,
    });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json()).toMatchObject({ error: 'no_access' });
  });

  it('is changed by owners only, who always open everything', async () => {
    const { cookie, id } = await join([open.id]);
    expect(
      (await call('PUT', `/api/team/members/${id}/projects`, cookie, { projectIds: null }))
        .statusCode,
    ).toBe(403);
    expect((await setProjects(ownerId, [open.id])).statusCode).toBe(400);
    expect((await setProjects(id, ['nope'])).statusCode).toBe(404);

    // Colleagues learn only about projects they can open too.
    await join([hidden.id], 'Sok');
    const seen = await get<Team>('/api/team', cookie);
    expect(seen.members.find((m) => m.name === 'Sok')?.projectIds).toEqual([]);
    const all = await get<Team>('/api/team', owner);
    expect(all.members.find((m) => m.name === 'Sok')?.projectIds).toEqual([hidden.id]);

    // As an owner they open everything; as a member again, their own projects.
    await call('PATCH', `/api/team/members/${id}`, owner, { role: 'owner' });
    expect(await get<Project[]>('/api/projects', cookie)).toHaveLength(2);
    await call('PATCH', `/api/team/members/${id}`, owner, { role: 'member' });
    expect(await get<Project[]>('/api/projects', cookie)).toHaveLength(1);
  });

  it('opens nothing when nothing is chosen, and forgets a deleted project', async () => {
    const { cookie } = await join([]);
    expect(await get<Project[]>('/api/projects', cookie)).toEqual([]);
    expect(await call('GET', '/api/tasks', cookie)).toMatchObject({ statusCode: 200 });
    const other = await join([open.id], 'Sok');
    const res = await call('DELETE', `/api/projects/${open.id}`, owner);
    expect(res.statusCode, res.body).toBeLessThan(300);
    expect(await get<Project[]>('/api/projects', other.cookie)).toEqual([]);
  });

  /** The live events a browser signed in as this person gets. */
  async function listen(cookie: string) {
    const address = t.app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const stop = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, {
      headers: { cookie },
      signal: stop.signal,
    });
    const got = { text: '', stop: () => stop.abort() };
    void (async () => {
      const reader = res.body!.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        got.text += new TextDecoder().decode(value);
      }
    })().catch(() => undefined);
    return got;
  }

  it('tells nothing live about a hidden project, also right after a change', async () => {
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const { cookie, id } = await join([open.id]);
    const mine = await listen(cookie);
    const owners = await listen(owner);
    try {
      const first = (await task(owner, hidden.id, 'Quiet')).json() as Task;
      const seen = (await task(owner, open.id, 'Loud')).json() as Task;
      await call('POST', `/api/tasks/${first.id}/cancel`, owner, {});
      await call('POST', `/api/tasks/${seen.id}/cancel`, owner, {});
      await vi.waitFor(() => expect(mine.text).toContain(seen.id));
      await vi.waitFor(() => expect(owners.text).toContain(first.id));
      expect(mine.text).not.toContain(first.id);

      // The same open connection follows the change.
      await setProjects(id, [hidden.id]);
      await vi.waitFor(() => expect(mine.text).toContain('team.updated'));
      const later = (await task(owner, open.id, 'Later')).json() as Task;
      await call('POST', `/api/tasks/${later.id}/cancel`, owner, {});
      const now = (await task(owner, hidden.id, 'Now')).json() as Task;
      await call('POST', `/api/tasks/${now.id}/cancel`, owner, {});
      await vi.waitFor(() => expect(mine.text).toContain(now.id));
      expect(mine.text).not.toContain(later.id);
    } finally {
      mine.stop();
      owners.stop();
    }
  });

  it('never sends a hidden project’s work to that person’s computer', async () => {
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const { id } = await join([open.id]);
    const { token } = (
      await call('POST', '/api/workers', owner, { name: 'Laptop', ownerUserId: id })
    ).json() as EnrolledWorker;
    const address = t.app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/worker/ws`);
    await new Promise((r) => ws.addEventListener('open', r));
    ws.send(
      JSON.stringify({
        type: 'hello',
        protocolVersion: PROTOCOL_VERSION,
        token,
        caps: { os: 'test', claudeVersion: '1.0.0', maxConcurrency: 1, plugins: [] },
        running: [],
      }),
    );
    const waiting = async () =>
      (await get<Task>(`/api/tasks/${hiddenTask.id}`, owner)).latestExecution;
    try {
      await vi.waitFor(
        async () => expect((await waiting())?.waitReason).toContain('project'),
        5_000,
      );
      // Opened to them, it goes to their computer: nothing else was in the way.
      await setProjects(id, null);
      await vi.waitFor(async () => {
        const e = await waiting();
        expect(e?.status !== 'queued' || e.waitReason === null).toBe(true);
      }, 5_000);
    } finally {
      ws.close();
    }
  });

  it('keeps a hidden project’s files closed, also when sent on by id', async () => {
    const { cookie } = await join([open.id]);
    const upload = async (as: string, name: string) =>
      (
        await call('POST', '/api/attachments', as, {
          name,
          mime: 'text/plain',
          data: Buffer.from('secret').toString('base64'),
        })
      ).json() as { id: string };
    const secret = await upload(owner, 'plans.txt');
    const mine = await upload(cookie, 'mine.txt');
    const own = (await task(cookie, open.id, 'Mine')).json() as Task;
    await t.handle.db
      .updateTable('tasks')
      .set({ attachments: JSON.stringify([secret.id]) })
      .where('id', '=', hiddenTask.id)
      .execute();
    const note = (id: string) =>
      call('POST', `/api/tasks/${own.id}/notes`, cookie, { text: 'See', attachmentIds: [id] });

    expect((await call('GET', `/api/attachments/${secret.id}`, cookie)).statusCode).toBe(404);
    expect((await note(secret.id)).statusCode).toBe(404);
    expect((await call('GET', `/api/attachments/${secret.id}`, cookie)).statusCode).toBe(404);
    expect((await call('GET', `/api/attachments/${mine.id}`, cookie)).statusCode).toBe(200);
    expect((await note(mine.id)).body).not.toContain('Attachment not found');
    expect((await call('GET', `/api/attachments/${secret.id}`, owner)).statusCode).toBe(200);
  });

  it('keeps a file its owner has not sent yet closed to everyone else (D258)', async () => {
    const { cookie } = await join(null);
    const file = (
      await call('POST', '/api/attachments', owner, {
        name: 'draft.txt',
        mime: 'text/plain',
        data: Buffer.from('not sent').toString('base64'),
      })
    ).json() as { id: string };
    const read = async (as: string) =>
      (await call('GET', `/api/attachments/${file.id}`, as)).statusCode;
    expect(await read(owner)).toBe(200);
    // Also to a member who opens every project, by reading it or by sending it on.
    expect(await read(cookie)).toBe(404);
    const own = (await task(cookie, open.id, 'Mine')).json() as Task;
    const note = await call('POST', `/api/tasks/${own.id}/notes`, cookie, {
      text: 'See',
      attachmentIds: [file.id],
    });
    expect(note.statusCode).toBe(404);
    // Sent with a task, the team sees it.
    await t.handle.db
      .updateTable('tasks')
      .set({ attachments: JSON.stringify([file.id]) })
      .where('id', '=', own.id)
      .execute();
    expect(await read(cookie)).toBe(200);
  });

  it('holds for access tokens (the person’s own AI tools) and odd addresses', async () => {
    const { cookie } = await join([open.id]);
    const made = await call('POST', '/api/me/tokens', cookie, { name: 'Laptop' });
    const { token } = made.json() as { token: string };
    expect(token, made.body).toBeTruthy();
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const address = t.app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp/worklyn`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }) as never,
    );
    try {
      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThan(5);
      let answered = 0;
      for (const tool of tools) {
        // Every tool that needs nothing, or only an id: ask it about the hidden project.
        const required = (tool.inputSchema.required ?? []) as string[];
        const ids: Record<string, string> = {
          project: hidden.id,
          projectId: hidden.id,
          task: hiddenTask.id,
          taskId: hiddenTask.id,
          goal: hiddenGoal.id,
          goalId: hiddenGoal.id,
          id: hiddenTask.id,
        };
        if (!required.every((k) => k in ids)) continue;
        const args = Object.fromEntries(required.map((k) => [k, ids[k]]));
        const res = await client.callTool({ name: tool.name, arguments: args });
        expect(JSON.stringify(res), tool.name).not.toContain('Secretplans');
        answered++;
      }
      expect(answered).toBeGreaterThan(3);
    } finally {
      await client.close();
    }

    const doubled = `projectId=${open.id}&projectId=${hidden.id}`;
    for (const url of ['/api/tasks', '/api/workflows', '/api/conversations']) {
      expect((await call('GET', `${url}?${doubled}`, cookie)).statusCode, url).toBe(404);
    }
  });

  it('keeps shared links listed only for those who can open the task', async () => {
    const { id } = await join([open.id]);
    const orgId = (await get<Me>('/api/auth/me', owner)).organization.id;
    const scope = await scopeOf(t.handle.db, orgId, id);
    await expect(listShareLinks(scope, 'task', hiddenTask.id)).rejects.toThrow();
  });
});
