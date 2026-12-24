import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Agent, Project, Task, TaskPage } from '@worklyn/shared';
import { createTestApp, setupOwnerSession, type TestApp } from './test-utils.js';

describe('paged task lists and counts (D84)', () => {
  let t: TestApp;
  let cookie: string;

  beforeEach(async () => {
    t = await createTestApp();
    cookie = await setupOwnerSession(t.app);
  });
  afterEach(() => t.close());

  const get = async <T>(url: string) =>
    (await t.app.inject({ method: 'GET', url, headers: { cookie } })).json() as T;

  it('pages, filters and searches tasks, and counts them by status', async () => {
    const project = (
      await t.app.inject({
        method: 'POST',
        url: '/api/projects',
        headers: { cookie },
        payload: { name: 'Shop', repoUrl: 'https://github.com/your-org/shop.git' },
      })
    ).json() as Project;
    const ids: string[] = [];
    for (let i = 1; i <= 25; i++) {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/tasks',
        headers: { cookie },
        payload: {
          projectId: project.id,
          role: 'backend',
          title: i % 5 === 0 ? `Checkout step ${i}` : `Task ${i}`,
          description: 'x',
        },
      });
      ids.push((res.json() as Task).id);
    }
    // A few finished, a few in review.
    await t.handle.db
      .updateTable('tasks')
      .set({ status: 'review' })
      .where('id', 'in', ids.slice(0, 3))
      .execute();
    await t.handle.db
      .updateTable('tasks')
      .set({ status: 'merged' })
      .where('id', 'in', ids.slice(3, 5))
      .execute();

    const last = await get<TaskPage>('/api/tasks/page?limit=10&offset=20');
    expect(last.total).toBe(25);
    expect(last.items).toHaveLength(5);

    const review = await get<TaskPage>('/api/tasks/page?status=review');
    expect(review.total).toBe(3);
    expect(review.items.every((x) => x.status === 'review')).toBe(true);

    const found = await get<TaskPage>('/api/tasks/page?q=CHECKOUT');
    expect(found.total).toBe(5);
    expect(found.items.every((x) => x.title.startsWith('Checkout'))).toBe(true);
    // Wildcards in a search are plain text, not "match everything".
    expect((await get<TaskPage>('/api/tasks/page?q=%25')).total).toBe(25);

    expect(await get<Record<string, number>>('/api/tasks/counts')).toEqual({
      ready: 20,
      review: 3,
      merged: 2,
    });
  });

  it("lists one agent's own tasks for its profile (D212)", async () => {
    const post = async <T>(url: string, payload: object) =>
      (await t.app.inject({ method: 'POST', url, headers: { cookie }, payload })).json() as T;
    const project = await post<Project>('/api/projects', {
      name: 'Shop',
      repoUrl: 'https://github.com/your-org/shop.git',
    });
    const custom = await post<Agent>('/api/agents', {
      name: 'API Specialist',
      role: 'backend',
      description: 'APIs',
      instructions: 'You build APIs.',
      allowedTools: ['Read'],
      maxTurns: 20,
    });
    const builtIn = (await get<Agent[]>('/api/agents')).find(
      (a) => a.role === 'backend' && !a.custom,
    )!;
    const task = { projectId: project.id, role: 'backend', description: 'x' };
    await post('/api/tasks', { ...task, title: 'Plain work' });
    await post('/api/tasks', { ...task, title: 'Special work', agentId: custom.id });

    const titles = async (id: string) =>
      (await get<TaskPage>(`/api/tasks/page?agent=${id}`)).items.map((x) => x.title);
    expect(await titles(custom.id)).toEqual(['Special work']);
    expect(await titles(builtIn.id)).toEqual(['Plain work']);
    expect(await get(`/api/tasks/counts?agent=${custom.id}`)).toEqual({ ready: 1 });

    // An agent that is not in this workspace shows nothing, rather than everyone's tasks.
    const other = await t.app.inject({
      method: 'GET',
      url: '/api/tasks/page?agent=nobody',
      headers: { cookie },
    });
    expect(other.statusCode).toBe(404);
  });
});
