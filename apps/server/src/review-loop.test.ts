import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Approval, ExecutionEvent, Goal, ShipCheck, Task, TaskDiff } from '@worklyn/shared';
import { buildApp } from './app.js';
import { earlierRounds } from './services/earlier-rounds.js';
import type { PullRequestRequest } from './services/pull-requests.js';
import { LocalWorker } from './live/local-worker.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

/** A bare repository standing in for GitHub (accepts pushes to main). */
function createBareRemote(): { url: string; dir: string } {
  const work = mkdtempSync(join(tmpdir(), 'worklyn-src-'));
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, stdio: 'pipe' }).toString();
  git(work, 'init', '--quiet', '-b', 'main');
  writeFileSync(join(work, 'README.md'), '# Demo\n');
  git(work, 'add', '-A');
  git(work, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-bare-'));
  git(dir, 'clone', '--quiet', '--bare', work, '.');
  return { url: pathToFileURL(dir).href, dir };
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
      throw new Error(`Timed out; last: ${JSON.stringify(value).slice(0, 600)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const prCalls: PullRequestRequest[] = [];

describe('review loop: rework, conflict auto-resolution, ship, approvals', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let remote: { url: string; dir: string };

  const request = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const res = await request(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const getGoal = (id: string) => api<Goal>('GET', `/api/goals/${id}`);
  const byKey = (g: Goal, key: string) => g.tasks.find((t) => t.key === key)!;

  /** Goal with two independent tasks that both edit hello.txt, both waiting for review. */
  async function parallelGoalInReview(projectId: string) {
    process.env.FAKE_PLAN_SHAPE = 'parallel';
    const created = await api<Goal>('POST', '/api/goals', {
      projectId,
      title: 'Two at once',
      prompt: 'x',
    });
    await waitFor(
      () => getGoal(created.id),
      (g) => g.status === 'awaiting_approval',
    );
    await api('POST', `/api/goals/${created.id}/approve`);
    return waitFor(
      () => getGoal(created.id),
      (g) => g.tasks.length === 2 && g.tasks.every((t) => t.status === 'review'),
    );
  }

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    worker = new LocalWorker(handle.db, {
      enabled: true,
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-data-')),
      claudeCommand: FAKE_CLAUDE,
    });
    prCalls.length = 0;
    app = await buildApp({
      db: handle.db,
      localWorker: worker,
      openPullRequest: async (req) => {
        prCalls.push(req);
        return { url: 'https://github.com/acme/shop/pull/7', via: 'gh' };
      },
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    await worker.ensureStarted(
      `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`,
    );
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    remote = createBareRemote();
  });

  afterEach(async () => {
    delete process.env.FAKE_PLAN_SHAPE;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('auto-resolves a conflict, completes, and ships to the remote', async () => {
    const project = await api<{ id: string }>('POST', '/api/projects', {
      name: 'P',
      repoUrl: remote.url,
    });
    let g = await parallelGoalInReview(project.id);

    const approvals = await api<Approval[]>('GET', '/api/approvals');
    expect(approvals.map((a) => a.kind).sort()).toEqual(['review', 'review']);
    // Each says whose work it is: the goal's creator (D135).
    const me = await api<{ user: { id: string } }>('GET', '/api/auth/me');
    expect(approvals.every((a) => a.askedBy === me.user.id)).toBe(true);

    expect((await api<Task>('POST', `/api/tasks/${byKey(g, 'api').id}/accept`)).status).toBe(
      'merged',
    );

    // The second task conflicts → it goes back to its agent automatically with the goal merged in.
    const afterConflict = await api<Task>('POST', `/api/tasks/${byKey(g, 'ui').id}/accept`);
    expect(afterConflict.status).toBe('ready');
    g = await waitFor(
      () => getGoal(g.id),
      (x) => byKey(x, 'ui').status === 'review',
    );
    expect(byKey(g, 'ui').latestExecution?.attempt).toBe(2);
    expect((await api<Task>('POST', `/api/tasks/${byKey(g, 'ui').id}/accept`)).status).toBe(
      'merged',
    );

    g = await waitFor(
      () => getGoal(g.id),
      (x) => x.status === 'completed',
    );
    expect((await api<Approval[]>('GET', '/api/approvals')).map((a) => a.kind)).toEqual(['ship']);

    const shipped = await api<Goal>('POST', `/api/goals/${g.id}/ship`, { push: true });
    expect(shipped).toMatchObject({ status: 'shipped', delivery: { pushedRef: 'main' } });
    const remoteMain = execFileSync('git', ['rev-parse', 'main'], { cwd: remote.dir })
      .toString()
      .trim();
    expect(remoteMain).toBe(shipped.delivery.shipSha);
    expect(await api<Approval[]>('GET', '/api/approvals')).toEqual([]);
  });

  it('finds a conflict with main before merging, and an agent settles it (D249)', async () => {
    const goal = await completedGoal('ask');
    const check = () => api<ShipCheck>('GET', `/api/goals/${goal.id}/ship-check`);
    expect(await check()).toMatchObject({ state: 'clean', files: [] });

    // Someone else changes the same file on main meanwhile.
    const work = mkdtempSync(join(tmpdir(), 'worklyn-other-'));
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: work, stdio: 'pipe' }).toString().trim();
    git('clone', '--quiet', remote.dir, '.');
    writeFileSync(join(work, 'hello.txt'), 'Their own hello\n');
    git('add', '-A');
    git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'theirs');
    git('push', '--quiet', 'origin', 'main');
    const theirs = git('rev-parse', 'HEAD');

    // Merging refuses, says where, and changes nothing.
    const refused = await request('POST', `/api/goals/${goal.id}/ship`, { push: true });
    expect(refused.statusCode).toBe(409);
    expect(refused.body).toContain('hello.txt');
    expect(await check()).toMatchObject({ state: 'conflict', files: ['hello.txt'], behind: 1 });
    git('fetch', '--quiet');
    expect(git('rev-parse', 'origin/main')).toBe(theirs);
    expect((await getGoal(goal.id)).status).toBe('completed');

    const handed = await api<Goal>('POST', `/api/goals/${goal.id}/resolve`);
    expect(handed.status).toBe('running');
    expect(handed.tasks.at(-1)).toMatchObject({ key: 'sync-1', title: 'Bring in main' });
    // A second press starts nothing more.
    expect((await request('POST', `/api/goals/${goal.id}/resolve`)).statusCode).toBe(409);

    const settled = await waitFor(
      () => getGoal(goal.id),
      (g) => byKey(g, 'sync-1').status === 'review',
    );
    await api('POST', `/api/tasks/${byKey(settled, 'sync-1').id}/accept`);
    expect(await check()).toMatchObject({ state: 'clean', behind: 0 });

    const shipped = await api<Goal>('POST', `/api/goals/${goal.id}/ship`, { push: true });
    expect(shipped).toMatchObject({ status: 'shipped', delivery: { pushedRef: 'main' } });
    git('fetch', '--quiet');
    // Their commit is still in main's history: nothing was pushed over it.
    expect(git('merge-base', '--is-ancestor', theirs, 'origin/main')).toBe('');
    expect(git('rev-parse', 'origin/main')).toBe(shipped.delivery.shipSha);
  });

  it('pushes after both sides moved, without losing either (D249)', async () => {
    const goal = await completedGoal('ask');
    await api('POST', `/api/goals/${goal.id}/ship`, { push: false });
    const work = mkdtempSync(join(tmpdir(), 'worklyn-other-'));
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: work, stdio: 'pipe' }).toString().trim();
    git('clone', '--quiet', remote.dir, '.');
    writeFileSync(join(work, 'other.txt'), 'x\n');
    git('add', '-A');
    git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'theirs');
    git('push', '--quiet', 'origin', 'main');

    const pushed = await api<Goal>('POST', `/api/goals/${goal.id}/push`, { ref: 'default' });
    expect(pushed.delivery.pushedRef).toBe('main');
    git('pull', '--quiet');
    expect(git('ls-files').split('\n')).toEqual(expect.arrayContaining(['hello.txt', 'other.txt']));
  });

  it('lets only one of two people who decide at the same moment through (D256)', async () => {
    const project = await api<{ id: string }>('POST', '/api/projects', {
      name: 'Demo',
      repoUrl: remote.url,
    });
    const goal = await parallelGoalInReview(project.id);
    const task = goal.tasks[0]!.id;
    const answers = await Promise.all([
      request('POST', `/api/tasks/${task}/rework`, { comment: 'Shorter, please' }),
      request('POST', `/api/tasks/${task}/accept`),
      request('POST', `/api/tasks/${task}/rework`, { comment: 'Longer, please' }),
    ]);
    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
  });

  it('reworks a result with reviewer feedback on the same branch', async () => {
    const project = await api<{ id: string }>('POST', '/api/projects', {
      name: 'P',
      repoUrl: remote.url,
    });
    const g = await parallelGoalInReview(project.id);
    const task = byKey(g, 'api');

    const bad = await request('POST', `/api/tasks/${task.id}/rework`, { comment: '' });
    expect(bad.statusCode).toBe(400);

    await api('POST', `/api/tasks/${task.id}/rework`, { comment: 'Use a friendlier greeting' });
    const reworked = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review' && t.latestExecution?.attempt === 2,
    );
    expect(reworked.latestExecution?.feedback).toBe('Use a friendlier greeting');
    expect(reworked.branch).toBe(task.branch);
    const { events } = await api<{ events: ExecutionEvent[] }>(
      'GET',
      `/api/tasks/${task.id}/events`,
    );
    expect(events.map((e) => e.event)).toContainEqual({
      type: 'message',
      text: 'Addressing reviewer feedback',
    });

    // The next round knows what was asked before, but not twice (D256).
    const { db } = handle;
    expect(await earlierRounds(db, task.id, 2, 'Use a friendlier greeting')).toBeNull();
    expect(await earlierRounds(db, task.id, 3, 'Now make it blue')).toContain(
      '- Use a friendlier greeting',
    );
    const carried = 'It was interrupted. Earlier: Use a friendlier greeting';
    expect(await earlierRounds(db, task.id, 3, carried)).toBeNull();
  });

  it('puts single tasks into the main branch of a local folder, one after another (D257)', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'worklyn-mine-'));
    writeFileSync(join(folder, 'README.md'), '# Mine\n');
    const project = await api<{ id: string }>('POST', '/api/projects', {
      name: 'Mine',
      repoUrl: folder,
      defaultBranch: 'main',
      pushPolicy: 'never',
    });
    const reviewed = (id: string, attempt = 1) =>
      waitFor(
        () => api<Task>('GET', `/api/tasks/${id}`),
        (t) => t.status === 'review' && t.latestExecution?.attempt === attempt,
      );
    const make = (title: string) =>
      api<Task>('POST', '/api/tasks', {
        projectId: project.id,
        role: 'backend',
        title,
        description: title,
      });
    // Both start from the same main and change the same file.
    const [one, two] = await Promise.all([make('First'), make('The second one')]);
    await Promise.all([reviewed(one.id), reviewed(two.id)]);

    const early = await request('POST', `/api/tasks/${one.id}/merge`);
    expect(early.json()).toMatchObject({ message: 'Accept its result first' });
    await api('POST', `/api/tasks/${one.id}/accept`);
    expect(existsSync(join(folder, 'hello.txt'))).toBe(false);
    expect(await api<Task>('POST', `/api/tasks/${one.id}/merge`)).toMatchObject({
      status: 'merged',
    });
    // What it changed can still be looked at, line by line.
    const diff = await api<TaskDiff>('GET', `/api/tasks/${one.id}/diff`);
    expect(diff.files.map((f) => f.path)).toEqual(['hello.txt']);
    // In the person's own folder.
    expect(readFileSync(join(folder, 'hello.txt'), 'utf8')).toContain('Hello from the fake agent');
    expect((await request('POST', `/api/tasks/${one.id}/merge`)).statusCode).toBe(409);

    // The second meets it: nothing is merged, its agent settles it, and a person looks again.
    await api('POST', `/api/tasks/${two.id}/accept`);
    const back = await api<Task>('POST', `/api/tasks/${two.id}/merge`);
    expect(['ready', 'running']).toContain(back.status);
    await reviewed(two.id, 2);
    await api('POST', `/api/tasks/${two.id}/accept`);
    expect(await api<Task>('POST', `/api/tasks/${two.id}/merge`)).toMatchObject({
      status: 'merged',
    });
    const log = execFileSync('git', ['log', '--format=%s'], { cwd: folder }).toString();
    expect(log).toContain('Merge "First"');
    expect(log).toContain('Merge "The second one"');
  });

  it('takes files with a change request and with a goal fix (D213)', async () => {
    const goal = await completedGoal('ask');
    // A task that is merged into its goal still shows what it changed (D258).
    const diff = await api<TaskDiff>('GET', `/api/tasks/${goal.tasks[0]!.id}/diff`);
    expect(diff.files.length).toBeGreaterThan(0);
    const upload = async (name: string) =>
      (
        await api<{ id: string }>('POST', '/api/attachments', {
          name,
          mime: 'text/plain',
          data: Buffer.from(`inside ${name}`).toString('base64'),
        })
      ).id;
    const messages = async (taskId: string) => {
      const { events } = await api<{ events: ExecutionEvent[] }>(
        'GET',
        `/api/tasks/${taskId}/events`,
      );
      return events.map((e) => (e.event.type === 'message' ? e.event.text : '')).join('\n');
    };
    const fix = {
      key: 'fix-1',
      title: 'Fix: wrong colour',
      role: 'frontend',
      description: 'The colour is wrong',
      acceptanceCriteria: [],
      dependsOn: [],
    };
    const unknown = await request('POST', `/api/goals/${goal.id}/tasks`, {
      ...fix,
      attachmentIds: ['nope'],
    });
    expect(unknown.statusCode).toBe(404);
    // Together over what fits in one message to a machine.
    const big = [await upload('big-1.bin'), await upload('big-2.bin')];
    await handle.db
      .updateTable('attachments')
      .set({ size: 40 * 1024 * 1024 })
      .where('id', 'in', big)
      .execute();
    const tooBig = await request('POST', `/api/goals/${goal.id}/tasks`, {
      ...fix,
      attachmentIds: big,
    });
    expect(tooBig.statusCode).toBe(413);
    await api('POST', `/api/goals/${goal.id}/tasks`, {
      ...fix,
      attachmentIds: [await upload('colour.txt')],
    });
    const fixed = byKey(
      await waitFor(
        () => getGoal(goal.id),
        (g) => byKey(g, 'fix-1').status === 'review',
      ),
      'fix-1',
    );
    expect(await messages(fixed.id)).toContain('inside colour.txt');

    // Sent back with another file: the agent gets it, and is told which one is new.
    await api('POST', `/api/tasks/${fixed.id}/rework`, {
      comment: 'Still wrong',
      attachmentIds: [await upload('again.txt')],
    });
    const reworked = await waitFor(
      () => api<Task>('GET', `/api/tasks/${fixed.id}`),
      (t) => t.status === 'review' && t.latestExecution?.attempt === 2,
    );
    expect(reworked.latestExecution?.feedback).toBe(
      'Still wrong\n\n(Attached: again.txt; see "Attached files".)',
    );
    const row = await handle.db
      .selectFrom('tasks')
      .select('attachments')
      .where('id', '=', fixed.id)
      .executeTakeFirstOrThrow();
    expect(JSON.parse(row.attachments!)).toHaveLength(2);
  });

  /** A one-task goal, merged into its goal branch and ready to ship. */
  async function completedGoal(pushPolicy: 'ask' | 'never') {
    const project = await api<{ id: string }>('POST', '/api/projects', {
      name: 'P',
      repoUrl: remote.url,
      pushPolicy,
    });
    process.env.FAKE_PLAN_SHAPE = 'sequential';
    const created = await api<Goal>('POST', '/api/goals', {
      projectId: project.id,
      title: 'Add greeting',
      prompt: 'Say hello to customers.',
    });
    await waitFor(
      () => getGoal(created.id),
      (x) => x.status === 'awaiting_approval',
    );
    const goal = await getGoal(created.id);
    await api('POST', `/api/goals/${goal.id}/approve`, {
      plan: { ...goal.plan!.plan!, tasks: [goal.plan!.plan!.tasks[0]!] },
    });
    const inReview = await waitFor(
      () => getGoal(created.id),
      (x) => x.tasks[0]?.status === 'review',
    );
    await api('POST', `/api/tasks/${inReview.tasks[0]!.id}/accept`);
    return waitFor(
      () => getGoal(created.id),
      (x) => x.status === 'completed',
    );
  }

  it('ships as a pull request: pushes the goal branch and opens a PR into the default branch', async () => {
    const g = await completedGoal('ask');
    const shipped = await api<Goal>('POST', `/api/goals/${g.id}/pull-request`);
    expect(shipped).toMatchObject({
      status: 'shipped',
      delivery: { pushedRef: g.branch, prUrl: 'https://github.com/acme/shop/pull/7' },
    });
    // The goal branch reached the remote; the default branch was not touched.
    const remoteGoal = execFileSync('git', ['rev-parse', g.branch], { cwd: remote.dir })
      .toString()
      .trim();
    expect(remoteGoal).toBe(shipped.delivery.shipSha);
    expect(prCalls).toHaveLength(1);
    expect(prCalls[0]).toMatchObject({ base: 'main', head: g.branch, title: 'Add greeting' });
    expect(prCalls[0]!.body).toContain('Say hello to customers.');
    expect(prCalls[0]!.body).toContain('### Tasks');
    expect(await api<Approval[]>('GET', '/api/approvals')).toEqual([]);
  });

  it('respects a "never" push policy', async () => {
    const project = await api<{ id: string }>('POST', '/api/projects', {
      name: 'P',
      repoUrl: remote.url,
      pushPolicy: 'never',
    });
    process.env.FAKE_PLAN_SHAPE = 'sequential';
    const created = await api<Goal>('POST', '/api/goals', {
      projectId: project.id,
      title: 'One',
      prompt: 'x',
    });
    await waitFor(
      () => getGoal(created.id),
      (x) => x.status === 'awaiting_approval',
    );
    const goal = await getGoal(created.id);
    await api('POST', `/api/goals/${goal.id}/approve`, {
      plan: { ...goal.plan!.plan!, tasks: [goal.plan!.plan!.tasks[0]!] },
    });
    let g = await waitFor(
      () => getGoal(created.id),
      (x) => x.tasks[0]?.status === 'review',
    );
    await api('POST', `/api/tasks/${g.tasks[0]!.id}/accept`);
    g = await waitFor(
      () => getGoal(created.id),
      (x) => x.status === 'completed',
    );

    expect((await request('POST', `/api/goals/${g.id}/pull-request`)).statusCode).toBe(403);
    expect((await request('POST', `/api/goals/${g.id}/ship`, { push: true })).statusCode).toBe(403);
    const local = await api<Goal>('POST', `/api/goals/${g.id}/ship`, { push: false });
    expect(local).toMatchObject({ status: 'shipped', delivery: { pushedAt: null } });
    expect((await request('POST', `/api/goals/${g.id}/push`, { ref: 'goal' })).statusCode).toBe(
      403,
    );
  });
});
