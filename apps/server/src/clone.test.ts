import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Clone, CloneReview, Task } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { parseCloneAnswer } from './services/clone.js';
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

describe('shadow clone (D185)', () => {
  it('reads the verdict block off an answer', () => {
    expect(
      parseCloneAnswer(
        'Looks fine.\n\n```worklyn-clone\n{"verdict":"changes","reason":"No test.","feedback":"Add one."}\n```',
      ),
    ).toEqual({ verdict: 'changes', reason: 'No test.', feedback: 'Add one.' });
    expect(parseCloneAnswer('No block here')).toBeNull();
    expect(parseCloneAnswer('```worklyn-clone\n{"verdict":"maybe"}\n```')).toBeNull();
  });
});

describe('shadow clone reviews on the owner’s machine (D185)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const api = async <T>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => {
    const res = await app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const task = (id: string) => api<Task>('GET', `/api/tasks/${id}`);
  const review = (id: string) => api<CloneReview | null>('GET', `/api/tasks/${id}/clone-review`);
  const newTask = (title: string) =>
    api<Task>('POST', '/api/tasks', { projectId, role: 'backend', title, description: 'x' });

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
    delete process.env.FAKE_CLONE_VERDICT;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('is off until you turn it on', async () => {
    expect(await api<Clone>('GET', '/api/me/clone')).toMatchObject({ mode: 'off', compared: 0 });
    const t = await newTask('No clone');
    await waitFor(
      () => task(t.id),
      (x) => x.status === 'review',
    );
    await new Promise((r) => setTimeout(r, 800));
    expect(await review(t.id)).toBeNull();
  });

  it('suggests in shadow mode, and counts when you agree', async () => {
    await api('PUT', '/api/me/clone', { mode: 'shadow', profile: 'I always want tests.' });
    const t = await newTask('Shadowed');
    const r = await waitFor(
      () => review(t.id),
      (x) => x?.status === 'done',
    );
    expect(r).toMatchObject({ verdict: 'accept', reason: 'Meets the criteria.', acted: false });
    // It was given the diff and your own words, so it barely needs to look around.
    const run = await handle.db
      .selectFrom('clone_reviews')
      .innerJoin('executions', 'executions.task_id', 'clone_reviews.run_task_id')
      .select('executions.summary')
      .executeTakeFirstOrThrow();
    expect(run.summary).toContain('Saw diff: true. Saw profile: true.');
    // It only suggested: the result still waits for you.
    expect((await task(t.id)).status).toBe('review');
    await api('POST', `/api/tasks/${t.id}/accept`);
    expect(await review(t.id)).toMatchObject({ humanVerdict: 'accept', agreed: true });
    expect(await api<Clone>('GET', '/api/me/clone')).toMatchObject({ compared: 1, agreed: 1 });
  });

  it('learns from your comments, and disagreement counts too', async () => {
    await api('PUT', '/api/me/clone', { mode: 'shadow' });
    const t = await newTask('Commented');
    await waitFor(
      () => review(t.id),
      (x) => x?.status === 'done',
    );
    await api('POST', `/api/tasks/${t.id}/rework`, { comment: 'Use snake_case for file names.' });
    expect(await api<Clone>('GET', '/api/me/clone')).toMatchObject({
      compared: 1,
      agreed: 0,
      learned: ['Use snake_case for file names.'],
    });
  });

  it('sends a clear problem back by itself in act mode, labelled, and never accepts', async () => {
    process.env.FAKE_CLONE_VERDICT = 'changes';
    await api('PUT', '/api/me/clone', { mode: 'act' });
    const t = await newTask('Acted on');
    const second = await waitFor(
      () => task(t.id),
      (x) => (x.latestExecution?.attempt ?? 0) >= 2,
    );
    expect(second.latestExecution?.feedback).toContain('Add a test for hello.txt.');
    expect(second.latestExecution?.feedback).toContain("reviewer's clone");
    // Once the clone is happy, the result waits for you: it never accepts by itself.
    process.env.FAKE_CLONE_VERDICT = 'accept';
    const r = await waitFor(
      () => review(t.id),
      (x) => x?.attempt === 2 && x.status === 'done',
    );
    expect(r).toMatchObject({ verdict: 'accept', acted: false });
    expect((await task(t.id)).status).toBe('review');
  });

  it('stops sending back after two tries, leaving it to you', async () => {
    process.env.FAKE_CLONE_VERDICT = 'changes';
    await api('PUT', '/api/me/clone', { mode: 'act' });
    const t = await newTask('Stubborn');
    const r = await waitFor(
      () => review(t.id),
      (x) => x?.attempt === 3 && x.status === 'done',
    );
    expect(r).toMatchObject({ verdict: 'changes', acted: false });
    expect((await task(t.id)).status).toBe('review');
  });
});
