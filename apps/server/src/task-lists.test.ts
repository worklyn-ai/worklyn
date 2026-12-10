import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project, Task, TaskPage } from '@worklyn/shared';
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
});
