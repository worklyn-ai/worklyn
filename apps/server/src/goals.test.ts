import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Goal, Task } from '@worklyn/shared';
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

describe('goals: plan → approve → dependency-ordered execution → merge', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const request = (method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(method: 'GET' | 'POST', url: string, payload?: object) => {
    const res = await request(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const getGoal = (id: string) => api<Goal>('GET', `/api/goals/${id}`);
  const newGoal = () =>
    api<Goal>('POST', '/api/goals', { projectId, title: 'Customer search', prompt: 'Add search' });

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
    delete process.env.FAKE_PLAN_MODE;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('runs a full goal: Manager plan, edited approval, tasks in dependency order, merges, completion', async () => {
    const created = await newGoal();
    expect(created).toMatchObject({
      status: 'planning',
      branch: expect.stringMatching(/^worklyn\/owner\/goal-/),
    });

    const proposed = await waitFor(
      () => getGoal(created.id),
      (g) => g.status === 'awaiting_approval',
    );
    expect(proposed.plan).toMatchObject({ version: 1, status: 'proposed' });
    expect(proposed.plan?.plan?.tasks.map((t) => t.key)).toEqual(['api', 'ui']);
    // The Manager ran read-only.
    const planTask = await api<Task>('GET', `/api/tasks/${proposed.planTaskId}`);
    expect(planTask).toMatchObject({ kind: 'plan', role: 'manager', status: 'accepted' });

    // Approve with a human edit.
    const edited = structuredClone(proposed.plan!.plan!);
    edited.tasks[0]!.title = 'Build the search API';
    const running = await api<Goal>('POST', `/api/goals/${created.id}/approve`, { plan: edited });
    expect(running.status).toBe('running');
    expect(running.plan).toMatchObject({ version: 2, status: 'approved' });
    const byKey = (g: Goal, key: string) => g.tasks.find((t) => t.key === key)!;
    expect(byKey(running, 'api')).toMatchObject({ title: 'Build the search API', status: 'ready' });
    expect(byKey(running, 'ui')).toMatchObject({
      status: 'pending',
      dependsOn: ['api'],
      latestExecution: null,
    });

    // API runs; UI waits until the API is merged.
    let g = await waitFor(
      () => getGoal(created.id),
      (x) => byKey(x, 'api').status === 'review',
    );
    expect(byKey(g, 'ui').status).toBe('pending');

    const merged = await api<Task>('POST', `/api/tasks/${byKey(g, 'api').id}/accept`);
    expect(merged.status).toBe('merged');

    g = await waitFor(
      () => getGoal(created.id),
      (x) => byKey(x, 'ui').status === 'review',
    );
    await api('POST', `/api/tasks/${byKey(g, 'ui').id}/accept`);

    g = await waitFor(
      () => getGoal(created.id),
      (x) => x.status === 'completed',
    );
    expect(g.progress).toEqual({ merged: 2, total: 2 });

    // Tried it and found a problem (D161): a merged task can't be reworked, it points to the goal.
    const back = await request('POST', `/api/tasks/${byKey(g, 'api').id}/rework`, {
      comment: 'Broken',
    });
    expect(back.statusCode).toBe(409);
    expect(back.body).toContain('Found a problem on the goal');
    // The goal's "Found a problem?" adds a fix task: it starts at once, from the goal branch.
    const fixing = await api<Goal>('POST', `/api/goals/${created.id}/tasks`, {
      key: 'fix-1',
      title: 'Fix: search ignores accents',
      role: 'backend',
      description: 'Searching "cafe" should find "café".',
      acceptanceCriteria: [],
      dependsOn: [],
    });
    expect(fixing.status).toBe('running');
    expect(byKey(fixing, 'fix-1').status).toBe('ready');
    g = await waitFor(
      () => getGoal(created.id),
      (x) => byKey(x, 'fix-1').status === 'review',
    );
    await api('POST', `/api/tasks/${byKey(g, 'fix-1').id}/accept`);
    g = await waitFor(
      () => getGoal(created.id),
      (x) => x.status === 'completed',
    );
    expect(g.progress).toEqual({ merged: 3, total: 3 });
  });

  it('runs an auto-merge goal with no task reviews: approve the plan, then ship (D85)', async () => {
    const created = await newGoal();
    const proposed = await waitFor(
      () => getGoal(created.id),
      (g) => g.status === 'awaiting_approval',
    );
    const running = await api<Goal>('POST', `/api/goals/${created.id}/approve`, {
      plan: proposed.plan!.plan!,
      autoMerge: true,
    });
    expect(running.autoMerge).toBe(true);
    // Each finished task merges by itself and unlocks the next; nobody clicks Accept.
    const done = await waitFor(
      () => getGoal(created.id),
      (g) => g.status === 'completed',
    );
    expect(done.progress).toEqual({ merged: 2, total: 2 });
    expect(done.tasks.every((t) => t.status === 'merged')).toBe(true);
  });

  it('auto-repairs one invalid plan', async () => {
    process.env.FAKE_PLAN_MODE = 'invalid-once';
    const created = await newGoal();
    const g = await waitFor(
      () => getGoal(created.id),
      (x) => x.status === 'awaiting_approval',
    );
    expect(g.plan).toMatchObject({ version: 2, status: 'proposed' });
  });

  it('fails planning after repeated invalid plans, then regenerates with feedback', async () => {
    process.env.FAKE_PLAN_MODE = 'invalid';
    const created = await newGoal();
    const failed = await waitFor(
      () => getGoal(created.id),
      (x) => x.status === 'planning_failed',
    );
    expect(failed.error).toMatch(/invalid/);

    process.env.FAKE_PLAN_MODE = 'valid';
    await api('POST', `/api/goals/${created.id}/regenerate`, { feedback: 'Keep it to two tasks' });
    const g = await waitFor(
      () => getGoal(created.id),
      (x) => x.status === 'awaiting_approval',
    );
    expect(g.plan?.status).toBe('proposed');
  });

  it('rejects an edited plan with a dependency cycle', async () => {
    const created = await newGoal();
    const g = await waitFor(
      () => getGoal(created.id),
      (x) => x.status === 'awaiting_approval',
    );
    const plan = structuredClone(g.plan!.plan!);
    plan.tasks[0]!.dependsOn = ['ui'];
    const res = await request('POST', `/api/goals/${created.id}/approve`, { plan });
    expect(res.statusCode).toBe(400);
    expect(res.json().issues[0].message).toMatch(/cycle/);
  });
});
