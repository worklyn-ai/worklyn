import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { ExecutionEvent, Task, Worker } from '@worklyn/shared';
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
      throw new Error(`Timed out; last value: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('core loop: task → local worker → Claude Code → review', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const api = async <T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const res = await app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const getTask = (id: string) => api<Task>('GET', `/api/tasks/${id}`);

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
    const port = typeof address === 'object' && address ? address.port : 0;
    // No organization yet: the worker starts only once setup completes (like a fresh install).
    await worker.ensureStarted(`http://127.0.0.1:${port}`);

    const setup = await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER });
    cookie = sessionCookie(setup);
    projectId = (
      await api<{ id: string }>('POST', '/api/projects', {
        name: 'Demo',
        repoUrl: createRemoteRepo(),
      })
    ).id;
  });

  afterEach(async () => {
    delete process.env.FAKE_CLAUDE_MODE;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('runs a task to review with live events, usage and changes', async () => {
    const workers = await waitFor(
      () => api<Worker[]>('GET', '/api/workers'),
      (w) => w[0]?.online === true,
    );
    expect(workers[0]).toMatchObject({
      kind: 'local',
      name: 'This machine',
      claudeVersion: '9.9.9',
    });

    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello file',
      description: 'Create hello.txt',
    });
    expect(task.branch).toMatch(/^worklyn\/owner\/task-/);

    const done = await waitFor(
      () => getTask(task.id),
      (t) => t.status === 'review',
    );
    expect(done.latestExecution).toMatchObject({
      status: 'succeeded',
      agentState: 'waiting_review',
      summary: 'Created hello.txt',
      costUsd: 0.0123,
      tokensIn: 100,
      tokensOut: 42,
      workerName: 'This machine',
      changes: [{ path: 'hello.txt', additions: 2, deletions: 0 }],
    });
    expect(done.latestExecution?.headSha).toMatch(/^[0-9a-f]{40}$/);

    const { events } = await api<{ events: ExecutionEvent[] }>(
      'GET',
      `/api/tasks/${task.id}/events`,
    );
    const types = events.map((e) => e.event.type);
    expect(types).toEqual(expect.arrayContaining(['started', 'tool_use', 'tool_result', 'done']));
    expect(events.map((e) => e.seq)).toEqual([...events.keys()]); // ordered, no gaps or dupes
    expect(events.find((e) => e.event.type === 'tool_use')?.event).toMatchObject({
      tool: 'Write',
      summary: 'hello.txt',
    });
  });

  it('cancels a running task, then retries it as a new attempt', async () => {
    process.env.FAKE_CLAUDE_MODE = 'slow';
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'frontend',
      title: 'Slow task',
      description: 'Takes a while',
    });
    await waitFor(
      () => getTask(task.id),
      (t) => t.status === 'running',
    );
    // Wait until the agent itself is running (it has printed something).
    await waitFor(
      () => api<{ events: ExecutionEvent[] }>('GET', `/api/tasks/${task.id}/events`),
      (r) => r.events.some((e) => e.event.type === 'message'),
    );

    await api('POST', `/api/tasks/${task.id}/cancel`);
    const cancelled = await waitFor(
      () => getTask(task.id),
      (t) => t.status === 'cancelled',
    );
    expect(cancelled.latestExecution?.status).toBe('cancelled');

    process.env.FAKE_CLAUDE_MODE = 'ok';
    const retried = await api<Task>('POST', `/api/tasks/${task.id}/retry`);
    expect(retried.latestExecution?.attempt).toBe(2);
    const reviewed = await waitFor(
      () => getTask(task.id),
      (t) => t.status === 'review',
    );
    expect(reviewed.latestExecution?.attempt).toBe(2);
  });

  it('runs as many agents at once as the owner sets for the machine', async () => {
    const [local] = await waitFor(
      () => api<Worker[]>('GET', '/api/workers'),
      (w) => w[0]?.online === true,
    );
    const one = await api<Worker>('PATCH', `/api/workers/${local!.id}`, { maxConcurrency: 1 });
    expect(one.maxConcurrency).toBe(1);

    process.env.FAKE_CLAUDE_MODE = 'slow';
    const tasks = await Promise.all(
      ['A', 'B'].map((n) =>
        api<Task>('POST', '/api/tasks', {
          projectId,
          role: 'backend',
          title: `Slow ${n}`,
          description: 'Takes a while',
        }),
      ),
    );
    const statuses = () => Promise.all(tasks.map((t) => getTask(t.id)));
    await waitFor(statuses, (ts) => ts.filter((t) => t.status === 'running').length === 1);
    // Give the dispatcher a moment: the second task must stay queued at capacity 1.
    await new Promise((r) => setTimeout(r, 500));
    expect((await statuses()).filter((t) => t.status === 'running')).toHaveLength(1);

    // Raising the limit starts the waiting task right away, without reconnecting.
    await api<Worker>('PATCH', `/api/workers/${local!.id}`, { maxConcurrency: 3, name: 'Lead PC' });
    await waitFor(statuses, (ts) => ts.every((t) => t.status === 'running'));
    const [renamed] = await api<Worker[]>('GET', '/api/workers');
    expect(renamed).toMatchObject({ name: 'Lead PC', maxConcurrency: 3, running: 2 });

    for (const t of tasks) await api('POST', `/api/tasks/${t.id}/cancel`);
    await waitFor(statuses, (ts) => ts.every((t) => t.status === 'cancelled'));
  });

  it('marks agent failures as failed with the reason', async () => {
    process.env.FAKE_CLAUDE_MODE = 'fail';
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'qa',
      title: 'Failing task',
      description: 'Will fail',
    });
    const failed = await waitFor(
      () => getTask(task.id),
      (t) => t.status === 'failed',
    );
    expect(failed.latestExecution).toMatchObject({
      status: 'failed',
      exitReason: 'Boom',
      agentState: 'failed',
    });
  });

  it('rejects tasks for the manager role and unknown projects', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { cookie },
      payload: { projectId, role: 'manager', title: 'x', description: 'y' },
    });
    expect(bad.statusCode).toBe(400);
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { cookie },
      payload: { projectId: 'nope', role: 'backend', title: 'x', description: 'y' },
    });
    expect(unknown.statusCode).toBe(400);
  });
});
