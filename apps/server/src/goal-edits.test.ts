import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { AiOverview, CreatedInvite, Goal, Person, Task, Team } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

function createRemoteRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-remote-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

async function waitFor<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  timeoutMs = 60_000,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > timeoutMs)
      throw new Error(`Timed out; last: ${JSON.stringify(value).slice(0, 800)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('changing a running goal (D102)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  const request = (method: Method, url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(method: Method, url: string, payload?: object) => {
    const res = await request(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const getGoal = (id: string) => api<Goal>('GET', `/api/goals/${id}`);
  const byKey = (g: Goal, key: string) => g.tasks.find((t) => t.key === key)!;
  const task = (key: string, dependsOn: string[] = []) => ({
    key,
    title: `Task ${key}`,
    role: 'backend',
    description: 'Do it.',
    dependsOn,
  });

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    worker = new LocalWorker(handle.db, {
      enabled: true,
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-data-')),
      claudeCommand: FAKE_CLAUDE,
    });
    app = await buildApp({ db: handle.db, localWorker: worker });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    await worker.ensureStarted(
      `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`,
    );
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    projectId = (
      await api<{ id: string }>('POST', '/api/projects', {
        name: 'Demo',
        repoUrl: createRemoteRepo(),
      })
    ).id;
  });

  afterEach(async () => {
    delete process.env.FAKE_PLAN_QUICK;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('adds and changes tasks that have not started, and removes any whose code is not merged', async () => {
    const created = await api<Goal>('POST', '/api/goals', {
      projectId,
      title: 'Customer search',
      prompt: 'Add search',
    });
    const proposed = await waitFor(
      () => getGoal(created.id),
      (g) => g.status === 'awaiting_approval',
    );
    // The Manager never picks the AI; a person can, per task.
    expect(proposed.plan!.plan!.tasks.every((t) => t.ai === undefined)).toBe(true);
    const plan = structuredClone(proposed.plan!.plan!);
    plan.tasks[1]!.ai = { engine: 'claude', model: null };
    const running = await api<Goal>('POST', `/api/goals/${created.id}/approve`, {
      plan,
      autoMerge: false,
    });
    expect(running.autoMerge).toBe(false);
    expect(byKey(running, 'ui').ai).toEqual({ engine: 'claude', model: null });

    await waitFor(
      () => getGoal(created.id),
      (x) => byKey(x, 'api').status === 'review',
    );
    const goalUrl = `/api/goals/${created.id}`;

    // Add: one that waits for the UI, one that can start at once.
    let g = await api<Goal>('POST', `${goalUrl}/tasks`, task('tests', ['ui']));
    expect(byKey(g, 'tests')).toMatchObject({ status: 'pending', latestExecution: null });
    expect((await request('POST', `${goalUrl}/tasks`, task('tests'))).statusCode).toBe(409);
    expect((await request('POST', `${goalUrl}/tasks`, task('x', ['nope']))).statusCode).toBe(400);

    // Change a waiting task; a loop is refused.
    g = await api<Goal>('PATCH', `${goalUrl}/tasks/${byKey(g, 'ui').id}`, {
      title: 'Build the search UI',
      acceptanceCriteria: ['Shows results'],
      ai: null,
    });
    expect(byKey(g, 'ui')).toMatchObject({
      title: 'Build the search UI',
      acceptanceCriteria: ['Shows results'],
      ai: { engine: null, model: null },
      status: 'pending',
    });
    const loop = await request('PATCH', `${goalUrl}/tasks/${byKey(g, 'ui').id}`, {
      dependsOn: ['api', 'tests'],
    });
    expect(loop.statusCode).toBe(400);
    expect(loop.body).toContain('loop');

    // Started work stays as it is.
    const started = await request('PATCH', `${goalUrl}/tasks/${byKey(g, 'api').id}`, {
      title: 'Changed',
    });
    expect(started.statusCode).toBe(409);

    // Remove a waiting task.
    g = await api<Goal>('DELETE', `${goalUrl}/tasks/${byKey(g, 'tests').id}`);
    expect(g.tasks.map((t) => t.key).sort()).toEqual(['api', 'ui']);

    // Dropping the UI's dependency lets it start now.
    g = await api<Goal>('PATCH', `${goalUrl}/tasks/${byKey(g, 'ui').id}`, { dependsOn: [] });
    expect(byKey(g, 'ui').status).toBe('ready');
    expect(byKey(g, 'ui').latestExecution).toMatchObject({ attempt: 1 });

    // A finished task that isn't merged can be removed (D129).
    g = await api<Goal>('POST', `${goalUrl}/tasks`, task('extra'));
    await waitFor(
      () => getGoal(created.id),
      (x) => byKey(x, 'extra').status === 'review',
    );
    g = await api<Goal>('DELETE', `${goalUrl}/tasks/${byKey(g, 'extra').id}`);
    expect(g.tasks.some((t) => t.key === 'extra')).toBe(false);

    // One whose code is merged stays: removing it would not undo the code.
    await api('POST', `/api/tasks/${byKey(g, 'api').id}/accept`);
    g = await waitFor(
      () => getGoal(created.id),
      (x) => byKey(x, 'api').status === 'merged',
    );
    const merged = await request('DELETE', `${goalUrl}/tasks/${byKey(g, 'api').id}`);
    expect(merged.statusCode).toBe(409);
    expect(merged.body).toContain('already merged');

    g = await api<Goal>('PATCH', goalUrl, { autoMerge: true });
    expect(g.autoMerge).toBe(true);
  });

  it('only changes goals whose plan is approved and not shipped', async () => {
    const created = await api<Goal>('POST', '/api/goals', {
      projectId,
      title: 'Customer search',
      prompt: 'Add search',
    });
    await waitFor(
      () => getGoal(created.id),
      (g) => g.status === 'awaiting_approval',
    );
    const res = await request('POST', `/api/goals/${created.id}/tasks`, task('more'));
    expect(res.statusCode).toBe(409);
  });

  it('starts each task with the project map, and a goal task with what earlier tasks did (D106)', async () => {
    const created = await api<Goal>('POST', '/api/goals', {
      projectId,
      title: 'Customer search',
      prompt: 'Add search',
    });
    const proposed = await waitFor(
      () => getGoal(created.id),
      (g) => g.status === 'awaiting_approval',
    );
    await api<Goal>('POST', `/api/goals/${created.id}/approve`, {
      plan: proposed.plan!.plan!,
      autoMerge: true,
    });
    // The API task merges by itself, then the UI task (which waits for it) runs.
    const done = await waitFor(
      () => getGoal(created.id),
      (g) => ['review', 'merged'].includes(byKey(g, 'ui').status),
    );
    const said = async (taskId: string) =>
      (
        await api<{ events: { event: { type: string; text?: string } }[] }>(
          'GET',
          `/api/tasks/${taskId}/events`,
        )
      ).events
        .filter((e) => e.event.type === 'message')
        .map((e) => e.event.text);
    const first = await said(byKey(done, 'api').id);
    const second = await said(byKey(done, 'ui').id);
    expect(first).toContain('Project map: yes');
    expect(first.some((t) => t?.startsWith('Builds on'))).toBe(false);
    expect(second).toContain('Project map: yes');
    expect(second).toContain('Builds on: Build the API');
  });

  it("runs a quick task's first attempt on the fastest model, rework on the normal one (D107)", async () => {
    process.env.FAKE_PLAN_QUICK = '1';
    const created = await api<Goal>('POST', '/api/goals', {
      projectId,
      title: 'Fix a label',
      prompt: 'Rename the button',
    });
    const proposed = await waitFor(
      () => getGoal(created.id),
      (g) => g.status === 'awaiting_approval',
    );
    expect(proposed.plan!.plan!.tasks.map((t) => t.quick)).toEqual([true, undefined]);
    const running = await api<Goal>('POST', `/api/goals/${created.id}/approve`, {
      plan: proposed.plan!.plan!,
      autoMerge: false,
    });
    expect(byKey(running, 'api').quick).toBe(true);
    expect(byKey(running, 'ui').quick).toBe(false);

    const first = await waitFor(
      () => getGoal(created.id),
      (g) => byKey(g, 'api').status === 'review',
    );
    const apiTask = byKey(first, 'api');
    expect(apiTask.latestExecution).toMatchObject({ engine: 'claude', model: 'haiku' });

    // Sent back for rework: the normal model.
    await api('POST', `/api/tasks/${apiTask.id}/rework`, { comment: 'Use the new wording' });
    const reworked = await waitFor(
      () => api<Task>('GET', `/api/tasks/${apiTask.id}`),
      (t) => t.status === 'review' && t.latestExecution?.attempt === 2,
    );
    expect(reworked.latestExecution!.model).toBeNull();

    // A person can mark a waiting task quick, and an owner can switch the fast model off.
    const marked = await api<Goal>(
      'PATCH',
      `/api/goals/${created.id}/tasks/${byKey(first, 'ui').id}`,
      {
        quick: true,
      },
    );
    expect(byKey(marked, 'ui').quick).toBe(true);
    const overview = await api<AiOverview>('PUT', '/api/ai/quick', { enabled: false });
    expect(overview.quickFast).toBe(false);
    const single = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Fix a typo',
      description: 'Fix it.',
      quick: true,
    });
    expect(single.quick).toBe(true);
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${single.id}`),
      (t) => t.status === 'review',
    );
    expect(done.latestExecution!.model).toBeNull();
  });

  it('shows who is on the work and filters tasks by project and by who asked (D108)', async () => {
    const invite = await api<CreatedInvite>('POST', '/api/team/invites', { role: 'member' });
    const dara = sessionCookie(
      await app.inject({
        method: 'POST',
        url: `/api/invites/${invite.token}/accept`,
        payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
      }),
    );
    const team = await api<Team>('GET', '/api/team');
    const ownerId = team.members.find((m) => m.name === 'Owner')!.id;
    const daraId = team.members.find((m) => m.name === 'Dara')!.id;

    // Dara starts the goal; the owner approves it, and it runs on the owner's machine.
    const created = await app.inject({
      method: 'POST',
      url: '/api/goals',
      headers: { cookie: dara },
      payload: { projectId, title: 'Customer search', prompt: 'Add search' },
    });
    const goalId = (created.json() as Goal).id;
    const proposed = await waitFor(
      () => getGoal(goalId),
      (g) => g.status === 'awaiting_approval',
    );
    await api<Goal>('POST', `/api/goals/${goalId}/approve`, {
      plan: proposed.plan!.plan!,
      autoMerge: false,
    });
    const ran = await waitFor(
      () => getGoal(goalId),
      (g) => byKey(g, 'api').status === 'review',
    );
    const apiTask = byKey(ran, 'api');
    expect(ran.createdBy).toBe(daraId);
    expect(apiTask.askedBy).toBe(daraId);
    expect(apiTask.latestExecution!.workerOwnerId).toBe(ownerId);
    await api('POST', `/api/tasks/${apiTask.id}/rework`, { comment: 'Search by email too' });

    const goal = await getGoal(goalId);
    expect(goal.people[0]).toEqual({ userId: daraId, roles: ['asked'] });
    expect(goal.people[1]!.userId).toBe(ownerId);
    expect(goal.people[1]!.roles).toEqual(expect.arrayContaining(['approved', 'ran', 'reviewed']));
    const people = await api<Person[]>('GET', `/api/tasks/${apiTask.id}/people`);
    expect(people.map((p) => p.userId)).toEqual([daraId, ownerId]);

    // An owner's own single task, in another project.
    const other = (
      await api<{ id: string }>('POST', '/api/projects', {
        name: 'Other',
        repoUrl: createRemoteRepo(),
      })
    ).id;
    await api<Task>('POST', '/api/tasks', {
      projectId: other,
      role: 'backend',
      title: 'Fix a typo',
      description: 'Fix it.',
    });
    type Page = { items: Task[]; total: number };
    const page = (query: string) => api<Page>('GET', `/api/tasks/page?${query}`);
    // Dara's goal: its plan and both tasks; nothing of the owner's.
    const daras = (await page(`askedBy=${daraId}`)).items.map((t) => t.title);
    expect(daras).toEqual(expect.arrayContaining(['Build the API', 'Build the UI']));
    expect(daras).not.toContain('Fix a typo');
    expect((await page(`askedBy=${ownerId}`)).items.map((t) => t.title)).toEqual(['Fix a typo']);
    expect((await page(`projectId=${other}`)).total).toBe(1);
    expect((await page(`projectId=${other}&askedBy=${daraId}`)).total).toBe(0);
    const counts = await api<Record<string, number>>('GET', `/api/tasks/counts?askedBy=${daraId}`);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(2);
  });
});
