import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import {
  PROTOCOL_VERSION,
  type EnrolledWorker,
  type ServerToWorker,
  type Task,
} from '@worklyn/shared';
import { buildApp } from './app.js';
import { MAX_AUTO_RESUMES } from './services/tasks.js';
import { OWNER, sessionCookie } from './test-utils.js';

function createRemoteRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-remote-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

async function waitFor<T>(fn: () => Promise<T> | T, ok: (v: T) => boolean): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > 30_000) throw new Error(`Timed out: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/**
 * A scripted machine speaking the worker protocol, so a test can drop the connection in the
 * middle of a run the way a sleeping or unplugged computer does.
 */
class ScriptedWorker {
  private ws: WebSocket | null = null;
  readonly inbox: ServerToWorker[] = [];

  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  async connect(running: string[] = []) {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.addEventListener('message', (e) => this.inbox.push(JSON.parse(String(e.data))));
    await new Promise((r) => ws.addEventListener('open', r));
    this.send({
      type: 'hello',
      protocolVersion: PROTOCOL_VERSION,
      token: this.token,
      caps: { os: 'test', claudeVersion: '1.0.0', maxConcurrency: 1, plugins: [] },
      running,
    });
    await waitFor(
      () => this.inbox.find((m) => m.type === 'welcome'),
      (m) => !!m,
    );
  }

  send(msg: object) {
    this.ws!.send(JSON.stringify(msg));
  }

  /** Waits for work and starts it. */
  async take(): Promise<string> {
    const msg = await waitFor(
      () => this.inbox.find((m) => m.type === 'assign'),
      (m) => !!m,
    );
    this.inbox.splice(this.inbox.indexOf(msg!), 1);
    const id = (msg as Extract<ServerToWorker, { type: 'assign' }>).assignment.executionId;
    this.send({ type: 'accept', executionId: id });
    return id;
  }

  /** The machine vanishes: no result, no goodbye. */
  async vanish() {
    const ws = this.ws!;
    this.ws = null;
    this.inbox.length = 0;
    ws.close();
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('outages: sleeping, crashing and restarting machines (D94)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let cookie: string;
  let projectId: string;
  let wsUrl: string;
  const live: ScriptedWorker[] = [];

  const api = async <T>(method: 'GET' | 'POST', url: string, payload?: object) => {
    const res = await app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const attempts = (taskId: string) =>
    handle.db
      .selectFrom('executions')
      .select(['attempt', 'status', 'exit_reason'])
      .where('task_id', '=', taskId)
      .orderBy('attempt')
      .execute();

  async function machine() {
    const enrolled = await api<EnrolledWorker>('POST', '/api/workers', {
      name: 'Laptop',
      maxConcurrency: 1,
    });
    const w = new ScriptedWorker(wsUrl, enrolled.token);
    live.push(w);
    return w;
  }

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    app = await buildApp({ db: handle.db, leaseMs: 800 });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    wsUrl = `ws://127.0.0.1:${port}/api/worker/ws`;
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    projectId = (
      await api<{ id: string }>('POST', '/api/projects', {
        name: 'Demo',
        repoUrl: createRemoteRepo(),
      })
    ).id;
  });

  afterEach(async () => {
    for (const w of live.splice(0)) await w.vanish().catch(() => undefined);
    await app.close();
    await handle.destroy();
  });

  const newTask = () =>
    api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Long job',
      description: 'Takes a while',
    });

  it('keeps a run that went on through an outage, and its result', async () => {
    const laptop = await machine();
    await laptop.connect();
    const task = await newTask();
    const run = await laptop.take();

    // Off the network for longer than the lease: the run is lost and a continuation queued…
    await laptop.vanish();
    await waitFor(
      () => attempts(task.id),
      (a) => a.length === 2 && a[0]!.status === 'lost' && a[1]!.status === 'queued',
    );

    // …but the machine kept working. Back online, it takes its run back and the waiting
    // continuation is dropped: nothing is done twice.
    await laptop.connect([run]);
    expect(laptop.inbox.find((m) => m.type === 'welcome')).toMatchObject({ abort: [] });
    await waitFor(
      () => attempts(task.id),
      (a) => a.length === 1 && a[0]!.status === 'running',
    );
    expect((await api<Task>('GET', `/api/tasks/${task.id}`)).status).toBe('running');

    laptop.send({
      type: 'result',
      executionId: run,
      status: 'succeeded',
      reason: null,
      headSha: null,
      // A change to review (a run with none is simply done, D114).
      changes: [{ path: 'hello.txt', additions: 1, deletions: 0 }],
    });
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect(done.latestExecution).toMatchObject({ attempt: 1, status: 'succeeded' });
  });

  it(`carries on by itself after a crash, at most ${MAX_AUTO_RESUMES} times in a row`, async () => {
    const laptop = await machine();
    await laptop.connect();
    const task = await newTask();

    // The machine crashes mid-run and restarts with nothing running, again and again.
    for (let i = 1; i <= MAX_AUTO_RESUMES + 1; i++) {
      await laptop.take();
      await laptop.vanish();
      await laptop.connect([]);
      await waitFor(
        () => attempts(task.id),
        (a) => a[i - 1]?.status === 'lost',
      );
    }
    const after = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'failed',
    );
    expect(after.latestExecution?.attempt).toBe(MAX_AUTO_RESUMES + 1);
    expect((await attempts(task.id)).map((a) => a.exit_reason)).toEqual(
      Array(MAX_AUTO_RESUMES + 1).fill('Worker restarted while running this task'),
    );
  });
});
