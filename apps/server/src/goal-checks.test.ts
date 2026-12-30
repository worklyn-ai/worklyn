import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Approval, Goal, Inbox, PlanTask, Task } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { whoRepairs } from './services/goal-checks.js';
import { tokensText } from './services/goal-limit.js';
import { newExecution } from './services/tasks.js';
import { suggestCommands } from './services/suggest-commands.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-src-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  writeFileSync(join(dir, 'package.json'), '{"scripts":{"test":"node --test"}}');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 60_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > ms) {
      throw new Error(`Timed out; last: ${JSON.stringify(value).slice(0, 1500)}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

const task = (key: string, role: PlanTask['role'], dependsOn: string[] = []): PlanTask => ({
  key,
  title: `Do ${key}`,
  role,
  description: `Work on ${key}.`,
  acceptanceCriteria: [],
  dependsOn,
});

describe('finished means it works (D261, D262, D263)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  type Method = 'GET' | 'POST' | 'PATCH';
  const request = (method: Method, url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(method: Method, url: string, payload?: object) => {
    const res = await request(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const getGoal = (id: string) => api<Goal>('GET', `/api/goals/${id}`);
  const byKey = (g: Goal, key: string) => g.tasks.find((t) => t.key === key)!;
  const titles = async () => (await api<Inbox>('GET', '/api/inbox')).items.map((i) => i.title);

  /** A goal with these tasks, approved. */
  async function start(tasks: PlanTask[], autoMerge = true, limit: number | null = null) {
    const g = await api<Goal>('POST', '/api/goals', { projectId, title: 'Greet', prompt: 'x' });
    await waitFor(
      () => getGoal(g.id),
      (x) => x.status === 'awaiting_approval',
    );
    // Smaller than people can set, so the fake AI reaches it.
    await handle.db
      .updateTable('goals')
      .set({ token_limit: limit })
      .where('id', '=', g.id)
      .execute();
    return api<Goal>('POST', `/api/goals/${g.id}/approve`, {
      autoMerge,
      plan: { summary: '', tasks },
    });
  }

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
      await api<{ id: string }>('POST', '/api/projects', { name: 'Demo', repoUrl: createRepo() })
    ).id;
  });

  afterEach(async () => {
    for (const k of ['FAKE_VERDICT', 'FAKE_VERDICT_AGAIN', 'FAKE_REPAIRS']) delete process.env[k];
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('repairs what QA found, lets QA look again, and only then finishes the goal', async () => {
    process.env.FAKE_VERDICT = 'CHANGES';
    const g = await start([task('api', 'backend'), task('check', 'qa', ['api'])]);
    const done = await waitFor(
      () => getGoal(g.id),
      (x) => x.status === 'completed',
    );
    expect(done.tasks.map((t) => t.key).sort()).toEqual(['api', 'check', 'fix-1']);
    const fix = byKey(done, 'fix-1');
    const check = byKey(done, 'check');
    expect(fix).toMatchObject({ role: 'backend', fixesTaskId: check.id, dependsOn: ['api'] });
    // The developer reads the findings, not the line that is for Worklyn.
    expect(fix.description).toContain('greets nobody by name');
    expect(fix.description).not.toContain('VERDICT');
    // QA ran twice: the second time knowing its list, with the repair in its branch.
    expect(check.dependsOn).toEqual(['api', 'fix-1']);
    expect(check.latestExecution).toMatchObject({ attempt: 2, verdict: 'approve' });
    expect(check.latestExecution?.feedback).toContain('greets nobody by name');
    // Nobody had to do anything.
    expect(await titles()).not.toContain('QA found problems: Do check');
    // The one who asked for the goal is the one the repair is for.
    const me = await api<{ user: { id: string } }>('GET', '/api/auth/me');
    expect(fix.askedBy).toBe(me.user.id);
  });

  it('asks a person after two rounds, who can have it repaired again or accept it', async () => {
    process.env.FAKE_VERDICT = 'CHANGES';
    process.env.FAKE_VERDICT_AGAIN = 'CHANGES';
    const g = await start([task('api', 'backend'), task('check', 'qa', ['api'])]);
    const held = await waitFor(
      () => getGoal(g.id),
      (x) => byKey(x, 'check').status === 'review' && x.tasks.length === 4,
    );
    const check = byKey(held, 'check');
    expect(check.latestExecution).toMatchObject({ attempt: 3, verdict: 'changes' });
    expect(held.status).toBe('running');
    await waitFor(titles, (t) => t.includes('QA found problems: Do check'));
    expect(await api<Approval[]>('GET', '/api/approvals')).toMatchObject([
      { kind: 'review', taskId: check.id, problem: 'findings' },
    ]);

    // One more round, asked for by a person; two presses are one.
    process.env.FAKE_VERDICT_AGAIN = 'APPROVE';
    const pressed = await Promise.all([
      request('POST', `/api/tasks/${check.id}/repair`),
      request('POST', `/api/tasks/${check.id}/repair`),
    ]);
    expect(pressed.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const done = await waitFor(
      () => getGoal(g.id),
      (x) => x.status === 'completed',
    );
    expect(done.tasks).toHaveLength(5);
  });

  it('leaves it to the person when they accept each task themselves', async () => {
    process.env.FAKE_VERDICT = 'CHANGES';
    const g = await start([task('check', 'qa')], false);
    const held = await waitFor(
      () => getGoal(g.id),
      (x) => byKey(x, 'check').status === 'review',
    );
    await waitFor(titles, (t) => t.includes('QA found problems: Do check'));
    expect(held.tasks).toHaveLength(1);
    await api('POST', `/api/tasks/${byKey(held, 'check').id}/accept`);
    expect((await getGoal(g.id)).status).toBe('completed');
  });

  it("doesn't merge work whose tests fail, and says so", async () => {
    await api('PATCH', `/api/projects/${projectId}`, { scripts: { test: 'test -f repaired.txt' } });
    const g = await start([task('api', 'backend')]);
    const held = await waitFor(
      () => getGoal(g.id),
      (x) => byKey(x, 'api').status === 'review',
    );
    const t = byKey(held, 'api');
    expect(t.latestExecution?.tests).toMatchObject({ ok: false, fixes: 1 });
    await waitFor(titles, (x) => x.includes('The tests fail: Do api'));
    expect(await api<Approval[]>('GET', '/api/approvals')).toMatchObject([{ problem: 'tests' }]);

    // Asked again, the agent repairs it: merged by itself.
    process.env.FAKE_REPAIRS = '1';
    await api('POST', `/api/tasks/${t.id}/rework`, { comment: 'Try once more' });
    const done = await waitFor(
      () => getGoal(g.id),
      (x) => x.status === 'completed',
    );
    expect(byKey(done, 'api').latestExecution?.tests).toMatchObject({ ok: true, fixes: 1 });
  });

  it('stops at the token limit of a goal, tells its person, and goes on with more', async () => {
    // Planning takes 25 tokens, a task 142: the first task takes it over the limit.
    const g = await start([task('api', 'backend'), task('ui', 'frontend', ['api'])], true, 100);
    await waitFor(titles, (t) => t.includes('Paused at its token limit: Greet'));
    // What ran was finished and merged; the next one waits, and says why.
    const waiting = await waitFor(
      () => getGoal(g.id),
      (x) => !!byKey(x, 'ui').latestExecution?.waitReason,
    );
    expect(waiting).toMatchObject({ tokenLimit: 100, tokensUsed: 167 });
    expect(byKey(waiting, 'api').status).toBe('merged');
    expect(byKey(waiting, 'ui').latestExecution?.waitReason).toContain('Paused: this goal used');
    // Work outside the goal goes on.
    const other = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Other',
      description: 'x',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${other.id}`),
      (t) => t.status === 'review',
    );
    expect(byKey(await getGoal(g.id), 'ui').status).toBe('ready');

    await api('PATCH', `/api/goals/${g.id}`, { tokenLimit: null });
    await waitFor(
      () => getGoal(g.id),
      (x) => x.status === 'completed',
    );
  });

  it("runs new work though many older runs can't start", async () => {
    const stuck = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Needs another AI',
      description: 'x',
      ai: { engine: 'gemini', model: null },
    });
    const row = await handle.db
      .selectFrom('tasks')
      .selectAll()
      .where('id', '=', stuck.id)
      .executeTakeFirstOrThrow();
    for (let i = 0; i < 40; i++) {
      const id = `stuck-${i}`;
      await handle.db
        .insertInto('tasks')
        .values({ ...row, id, branch: `worklyn/${id}` })
        .execute();
      await handle.db
        .insertInto('executions')
        .values(newExecution(row.organization_id, id, 1))
        .execute();
    }
    const fresh = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Can start',
      description: 'x',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${fresh.id}`),
      (t) => t.status === 'review',
      20_000,
    );
  });

  it('offers the test command it found in a project without a worklyn.json', async () => {
    const map = await api<{ repo: { suggested: unknown } }>(
      'GET',
      `/api/projects/${projectId}/map`,
    );
    expect(map.repo.suggested).toEqual({ test: 'npm test' });
  });
});

describe('who repairs it', () => {
  const t = (key: string, role: string, files: string[], status = 'merged') =>
    ({
      key,
      role,
      status,
      latestExecution: { changes: files.map((path) => ({ path, additions: 1, deletions: 0 })) },
    }) as unknown as Task;
  const tasks = [
    t('api', 'backend', ['src/routes/orders.ts', 'src/db.ts']),
    t('ui', 'frontend', ['web/Orders.tsx']),
    t('check', 'qa', [], 'review'),
  ];

  it('is whoever changed the files the findings name, else the last one that wrote code', () => {
    expect(whoRepairs({ tasks }, 'In orders.ts the total is wrong.')?.key).toBe('api');
    expect(whoRepairs({ tasks }, 'Orders.tsx has no empty state.')?.key).toBe('ui');
    expect(whoRepairs({ tasks }, 'It is slow.')?.key).toBe('ui');
    expect(whoRepairs({ tasks: [t('check', 'qa', ['a.ts'])] }, 'a.ts')).toBeUndefined();
  });
});

describe('commands found in a project', () => {
  const found = (files: Record<string, string>) =>
    suggestCommands(Object.keys(files), async (f) => files[f]!);
  const pkg = (test: string) => JSON.stringify({ scripts: { test } });

  it('knows the usual kinds of projects', async () => {
    expect(await found({ 'package.json': pkg('vitest run'), 'pnpm-lock.yaml': '' })).toEqual({
      setup: 'pnpm install --frozen-lockfile',
      test: 'pnpm test',
    });
    const plain = JSON.stringify({ scripts: { test: 'mocha' }, devDependencies: { mocha: '1' } });
    expect(await found({ 'package.json': plain })).toEqual({
      setup: 'npm install --no-package-lock',
      test: 'npm test',
    });
    expect(await found({ 'go.mod': '' })).toEqual({ test: 'go test ./...' });
    expect(await found({ 'pubspec.yaml': 'dependencies:\n  flutter:\n    sdk: flutter' })).toEqual({
      setup: 'flutter pub get',
      test: 'flutter test',
    });
  });

  it('puts apps side by side one after another', async () => {
    expect(
      await found({
        'backend/gradlew': '',
        'web/package.json': pkg('vitest run'),
        'web/package-lock.json': '',
        'docs/package.json': pkg('x'),
      }),
    ).toEqual({
      setup: '(cd web && npm ci)',
      test: '(cd backend && sh ./gradlew test) && (cd web && npm test)',
    });
  });

  it('offers nothing when there are no tests, or they never end', async () => {
    const none = 'echo "Error: no test specified" && exit 1';
    expect(await found({ 'package.json': pkg(none) })).toBeNull();
    expect(await found({ 'package.json': pkg('jest --watch') })).toBeNull();
    expect(await found({ 'package.json': '{broken' })).toBeNull();
    expect(await found({ 'README.md': '' })).toBeNull();
  });
});

it('writes token counts short', () => {
  expect([850_000, 1_200_000, 5_000_000, 48_300_000].map(tokensText)).toEqual([
    '850k',
    '1.2M',
    '5M',
    '48M',
  ]);
});
