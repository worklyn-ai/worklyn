import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Goal, ProjectBranches, Request, Task, TaskDiff } from '@worklyn/shared';
import { buildApp } from './app.js';
import { baseOfRun } from './services/base-branch.js';
import { LocalWorker } from './live/local-worker.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
function commit(dir: string, file: string) {
  writeFileSync(join(dir, file), `${file}\n`);
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', file);
}

/** Work that starts from another branch than the project's default (D226), with real git. */
describe('start from another branch', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;
  let bare: string;
  let mirror: string;

  const request = (method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(method: 'GET' | 'POST', url: string, payload?: object) => {
    const res = await request(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
    const start = Date.now();
    for (;;) {
      const value = await fn();
      if (ok(value)) return value;
      if (Date.now() - start > 40_000) throw new Error(JSON.stringify(value).slice(0, 800));
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const task = (id: string) => api<Task>('GET', `/api/tasks/${id}`);
  const files = (ref: string) => git(mirror, 'ls-tree', '-r', '--name-only', ref).split('\n');
  const TASK = { role: 'backend', title: 'Fix it', description: 'Fix the bug' };

  beforeEach(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'worklyn-remote-'));
    git(dir, 'init', '--quiet', '-b', 'main');
    commit(dir, 'README.md');
    git(dir, 'checkout', '--quiet', '-b', 'release/1.2');
    commit(dir, 'only-release.txt');
    git(dir, 'checkout', '--quiet', 'main');
    commit(dir, 'only-main.txt');
    git(dir, 'branch', 'worklyn/owner/task-old');
    bare = mkdtempSync(join(tmpdir(), 'worklyn-bare-'));
    git(dir, 'clone', '--quiet', '--mirror', dir, bare);

    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    worker = new LocalWorker(handle.db, {
      enabled: true,
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-data-')),
      claudeCommand: FAKE_CLAUDE,
    });
    const dataDir = mkdtempSync(join(tmpdir(), 'worklyn-server-'));
    app = await buildApp({ db: handle.db, localWorker: worker, dataDir });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    await worker.ensureStarted(
      `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`,
    );
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    projectId = (
      await api<{ id: string }>('POST', '/api/projects', {
        name: 'Demo',
        repoUrl: pathToFileURL(bare).href,
      })
    ).id;
    mirror = join(dataDir, 'mirror', 'repos', projectId.replace(/-/g, '').slice(0, 12));
  });
  afterEach(async () => {
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('lists the branches, and takes only one that exists', async () => {
    const found = await api<ProjectBranches>('GET', `/api/projects/${projectId}/branches`);
    expect(found.defaultBranch).toBe('main');
    expect([...found.branches].sort()).toEqual(['main', 'release/1.2']);
    for (const baseBranch of ['nope', 'worklyn/owner/task-old', '--upload-pack=x', '../main']) {
      const t = await request('POST', '/api/tasks', { projectId, ...TASK, baseBranch });
      expect(t.statusCode, baseBranch).toBe(400);
      const g = await request('POST', '/api/goals', {
        projectId,
        title: 'A',
        prompt: 'B',
        baseBranch,
      });
      expect(g.statusCode, baseBranch).toBe(400);
    }
    // The default, said out loud, is just the default: it follows the project's setting.
    const t = await api<Task>('POST', '/api/tasks', { projectId, ...TASK, baseBranch: 'main' });
    expect(t.baseBranch).toBeNull();
  });

  it('runs a task on that branch, and shows only what the task changed', async () => {
    const made = await api<Task>('POST', '/api/tasks', {
      projectId,
      ...TASK,
      baseBranch: 'release/1.2',
    });
    expect(made.baseBranch).toBe('release/1.2');
    const t = await until(
      () => task(made.id),
      (x) => ['review', 'failed'].includes(x.status),
    );
    expect(t.status, t.latestExecution?.exitReason ?? '').toBe('review');
    expect(files(t.branch)).toContain('only-release.txt');
    expect(files(t.branch)).not.toContain('only-main.txt');
    const changed = t.latestExecution!.changes.map((c) => c.path);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed).not.toContain('only-release.txt');
    const diff = await api<TaskDiff>('GET', `/api/tasks/${t.id}/diff`);
    expect(diff.files.map((f) => f.path).sort()).toEqual([...changed].sort());

    // Without a choice nothing is different.
    const plain = await api<Task>('POST', '/api/tasks', { projectId, ...TASK });
    const p = await until(
      () => task(plain.id),
      (x) => ['review', 'failed'].includes(x.status),
    );
    expect(files(p.branch)).toContain('only-main.txt');
    expect(files(p.branch)).not.toContain('only-release.txt');
  });

  it('knows where a task starts when it is asked about before it started', async () => {
    await worker.stop();
    const t = await api<Task>('POST', '/api/tasks', {
      projectId,
      ...TASK,
      baseBranch: 'release/1.2',
    });
    // The answer's own run only knows the branch it reads.
    const chat = { taskId: 'the-answer', goalBranch: t.branch, project: { id: projectId } };
    expect(await baseOfRun(handle.db, chat)).toBe('release/1.2');
    expect(await baseOfRun(handle.db, { ...chat, goalBranch: 'worklyn/other' })).toBeNull();
    expect(await baseOfRun(handle.db, { ...chat, goalBranch: null })).toBeNull();
  });

  it('builds a change to a request on top of what was built, merged or not (D228)', async () => {
    const act = (id: string, action: object) =>
      api<Request>('POST', `/api/requests/${id}/act`, action);
    const done = async (id: string) => {
      const t = await until(
        () => task(id),
        (x) => ['review', 'failed'].includes(x.status),
      );
      expect(t.status, t.latestExecution?.exitReason ?? '').toBe('review');
      return t;
    };
    const add = (dir: string, branch: string, file: string) => {
      const copy = mkdtempSync(join(tmpdir(), 'worklyn-copy-'));
      git(tmpdir(), 'clone', '--quiet', '-b', branch, dir, copy);
      commit(copy, file);
      git(copy, 'push', '--quiet', 'origin', branch);
    };
    const accept = { do: 'accept', size: 'S', sensitive: false, start: 'task' };
    const tryIt = { do: 'ready', text: 'https://test.example.com' };

    const r = await api<Request>('POST', '/api/request-forms', {
      projectId,
      kind: 'feature',
      text: { title: 'Gift cards', why: 'Shoppers ask', doneWhen: ['It works'] },
    });
    const first = await done((await act(r.id, accept)).dev!.taskId!);
    add(mirror, first.branch, 'only-first.txt');
    await api('POST', `/api/tasks/${first.id}/accept`);
    await act(r.id, tryIt);
    await act(r.id, { do: 'change', text: 'Make it blue' });
    // Meanwhile the project went on. It is read again after half a minute; here at once.
    add(bare, 'main', 'new-on-main.txt');
    git(mirror, 'fetch', '--quiet', 'origin');
    git(mirror, 'merge', '--quiet', '--ff-only', 'origin/main');

    const again = await act(r.id, { do: 'start', as: 'task' });
    const second = await done(again.dev!.taskId!);
    expect(second.id).not.toBe(first.id);
    expect(second.description).toContain('Make it blue');
    expect(second.description).toContain(first.branch);
    expect(files(second.branch)).toEqual(
      expect.arrayContaining(['only-first.txt', 'new-on-main.txt']),
    );
    // Nothing went into the project by itself.
    expect(files('main')).not.toContain('only-first.txt');

    // As a goal, the Manager plans with it in the code too. A fix after it is done as well.
    await api('POST', `/api/tasks/${second.id}/accept`);
    await act(r.id, tryIt);
    await act(r.id, { do: 'confirm' });
    const fix = await api<Request>('POST', `/api/requests/${r.id}/follow-ups`, {
      kind: 'bug',
      text: 'It is not blue',
    });
    const goalId = (await act(fix.id, { ...accept, start: 'goal' })).dev!.goalId!;
    const g = await until(
      () => api<Goal>('GET', `/api/goals/${goalId}`),
      (x) => ['awaiting_approval', 'failed'].includes(x.status),
    );
    expect(g.status, g.error ?? '').toBe('awaiting_approval');
    expect(files(g.branch)).toContain('only-first.txt');
  });

  it('plans and builds a goal on that branch, and merges it back there only', async () => {
    const goal = (id: string) => api<Goal>('GET', `/api/goals/${id}`);
    const made = await api<Goal>('POST', '/api/goals', {
      projectId,
      title: 'Search',
      prompt: 'Add search',
      baseBranch: 'release/1.2',
    });
    let g = await until(
      () => goal(made.id),
      (x) => ['awaiting_approval', 'failed'].includes(x.status),
    );
    expect(g, g.error ?? '').toMatchObject({
      status: 'awaiting_approval',
      baseBranch: 'release/1.2',
      defaultBranch: 'release/1.2',
    });
    await api('POST', `/api/goals/${g.id}/approve`, { plan: g.plan!.plan });
    for (const key of ['api', 'ui']) {
      g = await until(
        () => goal(made.id),
        (x) => x.tasks.find((t) => t.key === key)?.status === 'review',
      );
      await api('POST', `/api/tasks/${g.tasks.find((t) => t.key === key)!.id}/accept`);
    }
    g = await until(
      () => goal(made.id),
      (x) => x.status === 'completed',
    );
    expect(files(g.branch)).toContain('only-release.txt');
    expect(files(g.branch)).not.toContain('only-main.txt');

    const main = git(bare, 'rev-parse', 'main');
    const shipped = await api<Goal>('POST', `/api/goals/${g.id}/ship`, { push: true });
    expect(shipped).toMatchObject({ status: 'shipped', delivery: { pushedRef: 'release/1.2' } });
    expect(git(bare, 'rev-parse', 'release/1.2')).toBe(shipped.delivery.shipSha);
    expect(git(bare, 'rev-parse', 'main')).toBe(main);
    // The server's copy stays on the project's default branch.
    expect(git(mirror, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
    expect(git(mirror, 'rev-parse', 'main')).toBe(main);
  });
});
