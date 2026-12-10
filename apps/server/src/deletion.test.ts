import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Conversation, Goal, Task } from '@worklyn/shared';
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

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > 60_000) throw new Error(`Timed out: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('deleting goals and tasks (D74)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const request = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const res = await request(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };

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
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('deletes a task with its runs and task chat, even while it runs', async () => {
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Oops',
      description: 'Made by mistake',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    const chat = await api<Conversation>('POST', '/api/conversations', {
      projectId,
      taskId: task.id,
    });

    expect((await request('DELETE', `/api/tasks/${task.id}`)).statusCode).toBe(204);
    expect((await request('GET', `/api/tasks/${task.id}`)).statusCode).toBe(404);
    expect((await request('GET', `/api/conversations/${chat.id}`)).statusCode).toBe(404);
    expect((await request('DELETE', `/api/tasks/${task.id}`)).statusCode).toBe(404);

    // A task that was just queued is cancelled and removed too.
    const queued = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Again',
      description: 'Also a mistake',
    });
    expect((await request('DELETE', `/api/tasks/${queued.id}`)).statusCode).toBe(204);
    expect((await api<Task[]>('GET', '/api/tasks')).map((t) => t.id)).not.toContain(queued.id);
  });

  it('deletes a goal with its plan and tasks; goal tasks go only with their goal', async () => {
    const goal = await api<Goal>('POST', '/api/goals', {
      projectId,
      title: 'Wrong goal',
      prompt: 'Not what I meant',
    });
    const proposed = await waitFor(
      () => api<Goal>('GET', `/api/goals/${goal.id}`),
      (g) => g.status === 'awaiting_approval',
    );
    const running = await api<Goal>('POST', `/api/goals/${goal.id}/approve`, {
      plan: proposed.plan!.plan!,
    });
    const first = running.tasks[0]!;
    const refused = await request('DELETE', `/api/tasks/${first.id}`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ message: expect.stringContaining('Delete the goal') });

    expect((await request('DELETE', `/api/goals/${goal.id}`)).statusCode).toBe(204);
    expect((await request('GET', `/api/goals/${goal.id}`)).statusCode).toBe(404);
    const left = await api<Task[]>('GET', '/api/tasks');
    expect(left.filter((t) => t.goalId === goal.id)).toEqual([]);
    expect((await request('GET', `/api/tasks/${proposed.planTaskId}`)).statusCode).toBe(404);
  });
});
