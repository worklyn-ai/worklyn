import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Conversation, ConversationDetail, CreatedInvite, Task } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import type { PullRequestRequest } from './services/pull-requests.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > 60_000) throw new Error(`Timed out: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('private chats and single-task pull requests (D76, D77)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let owner: string;
  let member: string;
  let projectId: string;
  let folder: string;
  const opened: PullRequestRequest[] = [];

  const call = (
    cookie: string,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ) => app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(cookie: string, method: 'GET' | 'POST', url: string, payload?: object) => {
    const res = await call(cookie, method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: folder, encoding: 'utf8' }).trim();

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    worker = new LocalWorker(handle.db, {
      enabled: true,
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-data-')),
      claudeCommand: FAKE_CLAUDE,
    });
    app = await buildApp({
      db: handle.db,
      localWorker: worker,
      openPullRequest: async (req) => {
        opened.push(req);
        return { url: 'https://git.example/pr/7', via: 'gh' };
      },
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    await worker.ensureStarted(
      `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`,
    );
    owner = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    const invite = await api<CreatedInvite>(owner, 'POST', '/api/team/invites', {
      role: 'member',
    });
    member = sessionCookie(
      await app.inject({
        method: 'POST',
        url: `/api/invites/${invite.token}/accept`,
        payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
      }),
    );

    // A local folder project (D67).
    folder = mkdtempSync(join(tmpdir(), 'worklyn-folder-'));
    git('init', '--quiet', '-b', 'main');
    writeFileSync(join(folder, 'README.md'), '# Demo\n');
    git('add', '-A');
    git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
    projectId = (
      await api<{ id: string }>(owner, 'POST', '/api/projects', {
        name: 'Demo',
        repoUrl: pathToFileURL(folder).href,
        pushPolicy: 'ask',
      })
    ).id;
  });

  afterEach(async () => {
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it("keeps project chats private, and shares a task's chat with the team", async () => {
    const mine = await api<Conversation>(owner, 'POST', '/api/conversations', { projectId });
    const theirs = await api<Conversation>(member, 'POST', '/api/conversations', { projectId });

    const ownerList = await api<Conversation[]>(owner, 'GET', '/api/conversations');
    expect(ownerList.map((c) => c.id)).toEqual([mine.id]);
    const memberList = await api<Conversation[]>(member, 'GET', '/api/conversations');
    expect(memberList.map((c) => c.id)).toEqual([theirs.id]);
    // Someone else's chat can't be read, renamed, deleted or written to.
    expect((await call(member, 'GET', `/api/conversations/${mine.id}`)).statusCode).toBe(404);
    expect(
      (await call(member, 'PATCH', `/api/conversations/${mine.id}`, { title: 'x' })).statusCode,
    ).toBe(404);
    expect((await call(member, 'DELETE', `/api/conversations/${mine.id}`)).statusCode).toBe(404);
    expect(
      (await call(member, 'POST', `/api/conversations/${mine.id}/messages`, { content: 'hi' }))
        .statusCode,
    ).toBe(404);

    // Nor through the task that runs a reply: its question, answer and log stay private.
    const sent = await api<ConversationDetail>(
      owner,
      'POST',
      `/api/conversations/${mine.id}/messages`,
      { content: 'Where is the secret sauce?' },
    );
    const replyTask = sent.messages.find((m) => m.role === 'assistant')!.taskId!;
    expect((await call(owner, 'GET', `/api/tasks/${replyTask}`)).statusCode).toBe(200);
    for (const path of [`/api/tasks/${replyTask}`, `/api/tasks/${replyTask}/events`]) {
      expect((await call(member, 'GET', path)).statusCode).toBe(404);
    }
    expect((await call(member, 'POST', `/api/tasks/${replyTask}/retry`, {})).statusCode).toBe(404);

    // A task's chat belongs to the task: everyone reviewing it sees the same one.
    const task = await api<Task>(owner, 'POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello',
      description: 'Create hello.txt',
    });
    const a = await api<Conversation>(owner, 'POST', '/api/conversations', {
      projectId,
      taskId: task.id,
    });
    const b = await api<Conversation>(member, 'POST', '/api/conversations', {
      projectId,
      taskId: task.id,
    });
    expect(b.id).toBe(a.id);
    expect((await call(member, 'GET', `/api/conversations/${a.id}`)).statusCode).toBe(200);
  });

  it('puts a result in the project folder to try, then opens a PR for the task', async () => {
    const task = await api<Task>(member, 'POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello',
      description: 'Create hello.txt',
    });
    const done = await waitFor(
      () => api<Task>(member, 'GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );

    // Try it: the branch shows up in the folder, ready to check out and run.
    const tried = await api<{ folder: string; branch: string }>(
      member,
      'POST',
      `/api/tasks/${task.id}/try`,
    );
    expect(tried.branch).toBe(done.branch);
    expect(git('branch', '--list', done.branch)).toContain(done.branch);
    expect(git('show', `${done.branch}:hello.txt`)).toContain('Hello from the fake agent');

    // Then a PR for this task alone.
    const pr = await api<Task>(member, 'POST', `/api/tasks/${task.id}/pull-request`);
    expect(pr).toMatchObject({ status: 'accepted', prUrl: 'https://git.example/pr/7' });
    expect(opened.at(-1)).toMatchObject({ base: 'main', head: done.branch, title: 'Add hello' });
  });
});
