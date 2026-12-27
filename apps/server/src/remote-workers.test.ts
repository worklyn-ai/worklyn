import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type {
  AiOverview,
  CreatedInvite,
  EngineId,
  EnrolledWorker,
  ExecutionEvent,
  Me,
  MyConnections,
  MyFolder,
  PlanLimits,
  ProjectSource,
  SignIn,
  Task,
  Usage,
  TaskDiff,
  TaskFile,
  Worker,
  WorkerToServer,
} from '@worklyn/shared';
import { startWorker, type WorkerHandle } from '@worklyn/worker';
import type { WorkerHub } from './live/worker-hub.js';
import { buildApp } from './app.js';
import { canPushTo } from './live/worker-hub.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

function createRemoteRepo(readme = '# Demo\n'): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-remote-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), readme);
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
      throw new Error(`Timed out; last: ${JSON.stringify(value).slice(0, 600)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe('remote workers over the server git mirror', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let serverUrl: string;
  let cookie: string;
  let projectId: string;
  const workers: WorkerHandle[] = [];
  let hub: WorkerHub;

  const request = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ) => {
    const res = await request(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return (res.statusCode === 204 ? undefined : res.json()) as T;
  };

  /** Enroll a remote worker through the API and start it like `worklyn worker` would. */
  async function enrollAndStart(
    name: string,
    extra: Partial<Parameters<typeof startWorker>[0]> = {},
  ) {
    const enrolled = await api<EnrolledWorker>('POST', '/api/workers', { name, maxConcurrency: 1 });
    const handle = startWorker({
      serverUrl,
      token: enrolled.token,
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-remote-worker-')),
      claudeCommand: FAKE_CLAUDE,
      heartbeatMs: 300,
      ...extra,
    });
    workers.push(handle);
    await waitFor(
      () => api<Worker[]>('GET', '/api/workers'),
      (list) => list.some((w) => w.id === enrolled.worker.id && w.online),
    );
    return { ...enrolled, handle };
  }

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    // No built-in worker: everything runs on enrolled "remote" workers.
    app = await buildApp({
      db: handle.db,
      leaseMs: 1_500,
      onHub: (h) => {
        hub = h;
      },
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    serverUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    projectId = (
      await api<{ id: string }>('POST', '/api/projects', {
        name: 'Demo',
        repoUrl: createRemoteRepo(),
      })
    ).id;
  });

  afterEach(async () => {
    delete process.env.FAKE_CLAUDE_MODE;
    delete process.env.FAKE_FAIL_REASON;
    for (const w of workers.splice(0)) await w.stop();
    await app.close();
    await handle.destroy();
  });

  it('shows who your computer is signed in as, names only, kept up to date (D113)', async () => {
    let signIns: SignIn[] = [
      { tool: 'git', host: null, account: 'Owner <owner@example.com>', canPush: true },
    ];
    const pc = await enrollAndStart('Laptop', {
      detectSignIns: async () => signIns,
      signInCheckMs: 200,
    });
    const computers = () =>
      api<MyConnections>('GET', '/api/me/connections').then((c) => c.computers);
    expect(await computers()).toEqual([{ workerId: pc.worker.id, name: 'Laptop', signIns }]);

    // Signing in to the GitHub CLI shows up without restarting anything.
    signIns = [
      ...signIns,
      { tool: 'github', host: 'github.com', account: 'owner-gh', canPush: true },
    ];
    await waitFor(computers, (list) => list[0]?.signIns.length === 2);

    // Gone with the computer.
    await pc.handle.stop();
    await waitFor(computers, (list) => list.length === 0);
  });

  it('shows a switched AI account without restarting the worker (D122)', async () => {
    const account = (email: string) => ({
      method: 'subscription' as const,
      email,
      organization: null,
      plan: 'Pro',
      defaultModel: null,
    });
    let current = account('first@example.com');
    const pc = await enrollAndStart('Laptop', {
      readAccount: async () => current,
      accountCheckMs: 200,
    });
    const emailOnServer = async () => {
      const row = await handle.db
        .selectFrom('workers')
        .select('engines')
        .where('id', '=', pc.worker.id)
        .executeTakeFirstOrThrow();
      const engines = JSON.parse(row.engines ?? '[]') as { account?: { email: string | null } }[];
      return engines[0]?.account?.email ?? null;
    };
    await waitFor(emailOnServer, (email) => email === 'first@example.com');

    // Signing Claude Code in to another account shows up on the server by itself.
    current = account('second@example.com');
    await waitFor(emailOnServer, (email) => email === 'second@example.com');
  });

  it('takes up an AI installed while the worker runs, with no restart (D241)', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'worklyn-later-')), 'claude.mjs');
    const pc = await enrollAndStart('Laptop', {
      claudeCommand: [process.execPath, file],
      engines: ['claude'],
      lookMs: 100,
    });
    const overview = async () =>
      (await api<AiOverview>('GET', '/api/ai')).engines.find((e) => e.id === 'claude')!;
    expect((await overview()).online).toBe(0);
    // Work waits for it.
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Wait for an AI',
      description: 'x',
    });

    writeFileSync(file, `import ${JSON.stringify(pathToFileURL(FAKE_CLAUDE[1]!).href)};\n`);
    await waitFor(overview, (e) => e.online > 0);
    // And it runs what waited.
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect(pc.handle.busy()).toBe(0);

    // Removed again: shown too.
    rmSync(file);
    await waitFor(overview, (e) => e.online === 0);
  });

  it('tells an older server about a new AI by connecting again, once (D241)', async () => {
    const hellos: EngineId[][] = [];
    const old = Fastify();
    await old.register(websocket);
    old.get('/api/worker/ws', { websocket: true }, (ws) => {
      ws.on('message', (raw: unknown) => {
        const msg = JSON.parse(String(raw)) as WorkerToServer;
        if (msg.type !== 'hello') return;
        hellos.push((msg.caps.engines ?? []).map((e) => e.id));
        ws.send(JSON.stringify({ type: 'welcome', workerId: 'w', abort: [], features: [] }));
      });
    });
    await old.listen({ port: 0, host: '127.0.0.1' });
    const { port } = old.server.address() as { port: number };
    const file = join(mkdtempSync(join(tmpdir(), 'worklyn-later-')), 'claude.mjs');
    const worker = startWorker({
      serverUrl: `http://127.0.0.1:${port}`,
      token: 'x',
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-remote-worker-')),
      claudeCommand: [process.execPath, file],
      engines: ['claude'],
      heartbeatMs: 100,
      lookMs: 100,
    });
    try {
      await waitFor(
        async () => hellos.length,
        (n) => n === 1,
      );
      writeFileSync(file, `import ${JSON.stringify(pathToFileURL(FAKE_CLAUDE[1]!).href)};\n`);
      await waitFor(
        async () => hellos.length,
        (n) => n === 2,
      );
      await new Promise((r) => setTimeout(r, 1_000));
      expect(hellos).toEqual([[], ['claude']]);
    } finally {
      await worker.stop();
      await old.close();
    }
  });

  it('pushes from a computer only to hosts it is signed in to (D113)', () => {
    const gh: SignIn = { tool: 'github', host: 'github.com', account: 'me', canPush: true };
    expect(canPushTo([gh], 'https://github.com')).toBe(true);
    expect(canPushTo([gh], 'https://gitlab.com')).toBe(false);
    // git with a credential helper or SSH key pushes anywhere; without one, nowhere.
    const git = (canPush: boolean): SignIn => ({ tool: 'git', host: null, account: 'Me', canPush });
    expect(canPushTo([git(true)], 'https://git.example.com')).toBe(true);
    expect(canPushTo([git(false)], 'https://git.example.com')).toBe(false);
    expect(canPushTo([gh], 'not a url')).toBe(false);
  });

  it('never holds up queued work behind one slow repository fetch (D133)', async () => {
    const box = await enrollAndStart('Build box');
    await api('PATCH', `/api/workers/${box.worker.id}`, { maxConcurrency: 2 });
    // Make one run's repository preparation slow, like a big fetch from the remote.
    const prepare = hub.prepareAssignment;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    hub.prepareAssignment = async (a) => {
      if (a.title === 'Slow') await held;
      return prepare(a);
    };
    const slow = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Slow',
      description: 'x',
    });
    const fast = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Fast',
      description: 'y',
    });
    // The second run starts and finishes while the first is still being prepared.
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${fast.id}`),
      (t) => t.status === 'review',
    );
    expect((await api<Task>('GET', `/api/tasks/${slow.id}`)).latestExecution?.status).toBe(
      'queued',
    );
    // Then the first goes on as usual.
    release();
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${slow.id}`),
      (t) => t.status === 'review',
    );
  });

  it('runs a task on an enrolled worker that only talks to the server', async () => {
    const remote = await enrollAndStart('Build box');
    expect(remote.token).toMatch(/^wkr_/);
    expect(remote.worker).toMatchObject({ kind: 'remote', name: 'Build box' });

    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Hello',
      description: 'Write hello.txt',
    });
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect(done.latestExecution).toMatchObject({ status: 'succeeded', workerName: 'Build box' });

    // The file viewer reads it as the agent left it, with its new lines marked (D125).
    const file = await api<TaskFile>('GET', `/api/tasks/${task.id}/file?path=hello.txt`);
    expect(file.content).toContain('Hello from the fake agent');
    expect(file).toMatchObject({ path: 'hello.txt', binary: false, changedLines: [1, 2] });
    // Only paths inside the project.
    for (const bad of ['../secret.txt', 'C:/Windows/win.ini', '/etc/passwd', '.git/config']) {
      const res = await request(
        'GET',
        `/api/tasks/${task.id}/file?path=${encodeURIComponent(bad)}`,
      );
      expect(res.statusCode).toBe(400);
    }
    const missing = await request('GET', `/api/tasks/${task.id}/file?path=nope.txt`);
    expect(missing.statusCode).toBe(404);
    // The diff to review line by line (D145): only this task's change.
    const diff = await api<TaskDiff>('GET', `/api/tasks/${task.id}/diff`);
    expect(diff.files.map((x) => x.path)).toEqual(['hello.txt']);
    expect(diff.files[0]!.patch).toContain('+Hello from the fake agent');
    expect(diff.omitted).toBe(0);

    // A read-only guest link (D150): no account needed, gone once removed.
    const link = await api<{ id: string; token: string }>('POST', `/api/tasks/${task.id}/share`, {
      days: 7,
    });
    const guest = await app.inject({ method: 'GET', url: `/api/public/share/${link.token}` });
    expect(guest.statusCode).toBe(200);
    const view = guest.json<{ title: string; task: { patch: string; summary: string } }>();
    expect(view.title).toBe(task.title);
    expect(view.task.patch).toContain('+Hello from the fake agent');
    const links = await api<{ views: number }[]>('GET', `/api/tasks/${task.id}/share`);
    expect(links[0]!.views).toBe(1);
    expect(JSON.stringify(links)).not.toContain(link.token);
    expect((await request('POST', `/api/tasks/${task.id}/share`, { days: 2 })).statusCode).toBe(
      400,
    );
    await request('DELETE', `/api/share-links/${link.id}`);
    const gone = await app.inject({ method: 'GET', url: `/api/public/share/${link.token}` });
    expect(gone.statusCode).toBe(404);
    const made = await app.inject({ method: 'GET', url: '/api/public/share/made-up' });
    expect(made.statusCode).toBe(404);
  });

  it('protects the git mirror: credential required, other paths and stale tokens refused', async () => {
    const remote = await enrollAndStart('Box');
    const url = `/git/${projectId}.git/info/refs?service=git-upload-pack`;
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect(
      (await app.inject({ url, headers: { authorization: 'Bearer wkr_nope' } })).statusCode,
    ).toBe(401);
    const auth = { authorization: `Bearer ${remote.token}` };
    // A valid credential alone is not enough: the worker needs work in this project.
    expect((await app.inject({ url, headers: auth })).statusCode).toBe(403);

    process.env.FAKE_CLAUDE_MODE = 'slow';
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Long job',
      description: 'Takes a while',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'running',
    );
    const ok = await app.inject({ url, headers: auth });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toContain('git-upload-pack-advertisement');
    expect(
      (await app.inject({ url: `/git/${projectId}.git/config`, headers: auth })).statusCode,
    ).toBe(404);

    // Pushes: only the worker's own task branch, never the default branch or a tag.
    const push = (ref: string) => {
      const line = `${'0'.repeat(40)} ${'1'.repeat(40)} ${ref}\0report-status\n`;
      const pkt = (line.length + 4).toString(16).padStart(4, '0') + line;
      return app.inject({
        method: 'POST',
        url: `/git/${projectId}.git/git-receive-pack`,
        headers: { ...auth, 'content-type': 'application/x-git-receive-pack-request' },
        payload: Buffer.from(`${pkt}0000`),
      });
    };
    expect((await push('refs/heads/main')).statusCode).toBe(403);
    expect((await push('refs/tags/v1')).statusCode).toBe(403);
    expect((await push('refs/heads/worklyn/task-someone-else')).statusCode).toBe(403);
    // Its own branch passes the check (git then rejects this empty pack on its own terms).
    expect((await push(`refs/heads/${task.branch}`)).statusCode).not.toBe(403);
    await api('POST', `/api/tasks/${task.id}/cancel`).catch(() => undefined);

    // Revocation: the credential stops working and the worker is disconnected.
    await api('DELETE', `/api/workers/${remote.worker.id}`);
    expect(
      (await app.inject({ url, headers: { authorization: `Bearer ${remote.token}` } })).statusCode,
    ).toBe(401);
    const list = await api<Worker[]>('GET', '/api/workers');
    expect(list.find((w) => w.id === remote.worker.id)).toBeUndefined();
  });

  it('carries on by itself on another machine when its worker dies mid-run (D94)', async () => {
    process.env.FAKE_CLAUDE_MODE = 'slow';
    const first = await enrollAndStart('Flaky box');
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Long job',
      description: 'Takes a while',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'running',
    );

    // Kill the worker abruptly (no result is ever sent): once its lease runs out the run is
    // lost, and a new attempt is queued to carry on, with no one clicking Retry.
    await first.handle.stop();
    const waiting = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'ready' && t.latestExecution?.attempt === 2,
    );
    expect(waiting.latestExecution).toMatchObject({ status: 'queued' });
    const attempts = await handle.db
      .selectFrom('executions')
      .select(['status', 'exit_reason', 'feedback'])
      .where('task_id', '=', task.id)
      .orderBy('attempt')
      .execute();
    expect(attempts[0]).toMatchObject({ status: 'lost', exit_reason: 'Worker stopped responding' });
    expect(attempts[1]?.feedback).toContain('was interrupted');

    process.env.FAKE_CLAUDE_MODE = 'ok';
    await enrollAndStart('Healthy box');
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect(done.latestExecution).toMatchObject({ attempt: 2, workerName: 'Healthy box' });
  });

  it('validates enrollment input and only revokes remote workers', async () => {
    expect((await request('POST', '/api/workers', { name: '' })).statusCode).toBe(400);
    expect((await request('DELETE', '/api/workers/not-a-worker')).statusCode).toBe(404);
  });

  it('stops a worker whose credential another machine took over, instead of looping', async () => {
    const first = await enrollAndStart('Mac');
    const start = (onFatal: (reason: string) => void) => {
      const w = startWorker({
        serverUrl,
        token: first.token,
        dataDir: mkdtempSync(join(tmpdir(), 'worklyn-remote-worker-')),
        claudeCommand: FAKE_CLAUDE,
        heartbeatMs: 300,
        onFatal,
      });
      workers.push(w);
    };
    // Two more machines start with the same credential: each new one replaces the last,
    // and a replaced worker stops instead of reconnecting and kicking the other out.
    const second: string[] = [];
    start((r) => second.push(r));
    await new Promise((r) => setTimeout(r, 500));
    const third: string[] = [];
    start((r) => third.push(r));
    await waitFor(
      async () => second,
      (r) => r.length === 1,
    );
    expect(second[0]).toContain('same worker credential');
    await new Promise((r) => setTimeout(r, 1_500));
    expect(second).toHaveLength(1);
    expect(third).toHaveLength(0);
    const list = await api<Worker[]>('GET', '/api/workers');
    expect(list.find((w) => w.id === first.worker.id)?.online).toBe(true);
  });

  /** A teammate who joins the team and gets their own enrolled machine. */
  async function teammate() {
    const invite = await api<CreatedInvite>('POST', '/api/team/invites', { role: 'member' });
    const joined = await app.inject({
      method: 'POST',
      url: `/api/invites/${invite.token}/accept`,
      payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
    });
    return { cookie: sessionCookie(joined), id: (joined.json() as Me).user.id };
  }

  it("keeps an 'only my tasks' machine for its owner's work (D82)", async () => {
    const mine = await enrollAndStart('My PC');
    const dara = await teammate();
    // The owner turns on "only my tasks" for their machine.
    const updated = await api<Worker>('PATCH', `/api/workers/${mine.worker.id}`, {
      onlyOwnerTasks: true,
    });
    expect(updated.onlyOwnerTasks).toBe(true);

    // Dara's task waits instead of running on the owner's PC.
    const created = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { cookie: dara.cookie },
      payload: { projectId, role: 'backend', title: 'Hers', description: 'x' },
    });
    const hers = created.json() as Task;
    const waiting = await waitFor(
      () => api<Task>('GET', `/api/tasks/${hers.id}`),
      (t) => Boolean(t.latestExecution?.waitReason),
    );
    expect(waiting.latestExecution?.waitReason).toContain("Dara's worker");

    // A member may change their own machine, not someone else's.
    const forbidden = await app.inject({
      method: 'PATCH',
      url: `/api/workers/${mine.worker.id}`,
      headers: { cookie: dara.cookie },
      payload: { onlyOwnerTasks: false },
    });
    expect(forbidden.statusCode).toBe(403);

    // Dara's own machine comes online and runs it.
    const enrolled = await api<EnrolledWorker>('POST', '/api/workers', {
      name: "Dara's Mac",
      maxConcurrency: 1,
      ownerUserId: dara.id,
    });
    workers.push(
      startWorker({
        serverUrl,
        token: enrolled.token,
        dataDir: mkdtempSync(join(tmpdir(), 'worklyn-remote-worker-')),
        claudeCommand: FAKE_CLAUDE,
        heartbeatMs: 300,
      }),
    );
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${hers.id}`),
      (t) => t.status === 'review',
    );
    expect(done.latestExecution?.workerName).toBe("Dara's Mac");

    // She may rename her own machine (D99), but not give it away or rename someone else's.
    const patch = (id: string, payload: object) =>
      app.inject({
        method: 'PATCH',
        url: `/api/workers/${id}`,
        headers: { cookie: dara.cookie },
        payload,
      });
    const renamed = await patch(enrolled.worker.id, { name: 'Dara MacBook' });
    expect(renamed.statusCode).toBe(200);
    expect((renamed.json() as Worker).name).toBe('Dara MacBook');
    expect((await patch(enrolled.worker.id, { ownerUserId: null })).statusCode).toBe(403);
    expect((await patch(mine.worker.id, { name: 'Mine now' })).statusCode).toBe(403);
    expect((await patch(enrolled.worker.id, { name: '  ' })).statusCode).toBe(400);
  });

  it("disconnects a removed teammate's computer, and its work runs elsewhere (D209)", async () => {
    const mine = await enrollAndStart('My PC');
    const dara = await teammate();
    // Her computer is enrolled but not on: work assigned to her waits for it.
    const hers = await api<EnrolledWorker>('POST', '/api/workers', {
      name: "Dara's Mac",
      maxConcurrency: 1,
      ownerUserId: dara.id,
    });
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Hers',
      description: 'x',
      assigneeId: dara.id,
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => Boolean(t.latestExecution?.waitReason),
    );
    // A known computer without work on the project gets 403; one that is refused gets 401.
    const url = `/git/${projectId}.git/info/refs?service=git-upload-pack`;
    const code = async (token: string) =>
      (await app.inject({ url, headers: { authorization: `Bearer ${token}` } })).statusCode;
    expect(await code(hers.token)).toBe(403);

    await api('DELETE', `/api/team/members/${dara.id}`);
    expect(await code(hers.token)).toBe(401);
    expect(await code(mine.token)).not.toBe(401);
    expect((await api<Worker[]>('GET', '/api/workers')).map((w) => w.name)).toEqual(['My PC']);
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect(done.latestExecution?.workerName).toBe('My PC');

    // The computer of someone removed before this fix is refused too.
    const old = await api<EnrolledWorker>('POST', '/api/workers', {
      name: 'Old',
      maxConcurrency: 1,
    });
    expect(await code(old.token)).toBe(403);
    await handle.db
      .updateTable('workers')
      .set({ owner_user_id: dara.id })
      .where('id', '=', old.worker.id)
      .execute();
    expect(await code(old.token)).toBe(401);
  });

  it("disconnects a removed teammate's computer while it is online (D209)", async () => {
    const dara = await teammate();
    const hers = await enrollAndStart("Dara's Mac");
    await api('PATCH', `/api/workers/${hers.worker.id}`, { ownerUserId: dara.id });
    expect(hub.isOnline(hers.worker.id)).toBe(true);
    await api('DELETE', `/api/team/members/${dara.id}`);
    expect(hub.isOnline(hers.worker.id)).toBe(false);
    // It tries to come back, and is refused.
    await new Promise((r) => setTimeout(r, 1_500));
    expect(hub.isOnline(hers.worker.id)).toBe(false);
  });

  it('puts a branch into your own clone through your own worker (D127)', async () => {
    // The project's real remote, and Dara's own clone of it on her computer.
    const project = await api<{ repoUrl: string }>('GET', `/api/projects/${projectId}`);
    const daraClone = mkdtempSync(join(tmpdir(), 'worklyn-dara-clone-'));
    execFileSync('git', ['clone', '--quiet', project.repoUrl, '.'], { cwd: daraClone });

    // A task runs on the owner's machine.
    await enrollAndStart('Build box');
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Hello',
      description: 'Write hello.txt',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );

    const dara = await teammate();
    const tryIt = () =>
      app.inject({
        method: 'POST',
        url: `/api/tasks/${task.id}/try`,
        headers: { cookie: dara.cookie },
        payload: { folder: daraClone },
      });
    // No worker of hers is running yet: she is told how.
    const noWorker = await tryIt();
    expect(noWorker.statusCode).toBe(409);
    expect(noWorker.json()).toMatchObject({ error: 'no_worker' });
    // Browsing her computer's folders needs her worker too (D128).
    const browseHers = (path: string) =>
      app.inject({
        method: 'GET',
        url: `/api/me/folders?path=${encodeURIComponent(path)}`,
        headers: { cookie: dara.cookie },
      });
    expect((await browseHers(daraClone)).json()).toMatchObject({
      error: 'no_worker',
      message: expect.stringContaining('No machine on the Workers page is yours yet'),
    });

    // Her own machine comes online; the branch lands in her clone.
    const hers = await api<EnrolledWorker>('POST', '/api/workers', {
      name: "Dara's Mac",
      maxConcurrency: 1,
      ownerUserId: dara.id,
    });
    workers.push(
      startWorker({
        serverUrl,
        token: hers.token,
        dataDir: mkdtempSync(join(tmpdir(), 'worklyn-remote-worker-')),
        claudeCommand: FAKE_CLAUDE,
        heartbeatMs: 300,
      }),
    );
    await waitFor(
      () => api<Worker[]>('GET', '/api/workers'),
      (list) => list.some((w) => w.id === hers.worker.id && w.online),
    );
    // Her worker lists her folders: her clone shows as a git repository.
    const listing = await browseHers(daraClone);
    expect(listing.statusCode).toBe(200);
    expect(listing.json()).toMatchObject({ isGitRepo: true });
    expect((await browseHers(join(daraClone, 'missing'))).statusCode).toBe(400);

    const tried = await tryIt();
    expect(tried.statusCode).toBe(200);
    expect(tried.json()).toMatchObject({ branch: task.branch, yours: true });
    execFileSync('git', ['checkout', '--quiet', task.branch], { cwd: daraClone });
    expect(readFileSync(join(daraClone, 'hello.txt'), 'utf8')).toContain(
      'Hello from the fake agent',
    );
  });

  it('sets a project up on your own computer: get a copy, then check it (D132)', async () => {
    const dara = await teammate();
    const as = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
      app.inject({ method, url, headers: { cookie: dara.cookie }, ...(payload && { payload }) });
    const parent = mkdtempSync(join(tmpdir(), 'worklyn-dara-projects-'));

    // Where the project lives, without any password; and without a worker, she is told how.
    const source = (await as('GET', `/api/projects/${projectId}/source`)).json() as ProjectSource;
    expect(source).toMatchObject({ defaultBranch: 'main', name: 'Demo' });
    const noWorker = await as('POST', `/api/projects/${projectId}/my-folder/clone`, {
      parent,
      name: 'demo',
    });
    expect(noWorker.json()).toMatchObject({ error: 'no_worker' });

    // Her own machine gets a copy from Worklyn.
    const hers = await api<EnrolledWorker>('POST', '/api/workers', {
      name: "Dara's Mac",
      maxConcurrency: 1,
      ownerUserId: dara.id,
    });
    workers.push(
      startWorker({
        serverUrl,
        token: hers.token,
        dataDir: mkdtempSync(join(tmpdir(), 'worklyn-remote-worker-')),
        claudeCommand: FAKE_CLAUDE,
        heartbeatMs: 300,
      }),
    );
    await waitFor(
      () => api<Worker[]>('GET', '/api/workers'),
      (list) => list.some((w) => w.id === hers.worker.id && w.online),
    );
    const cloned = await as('POST', `/api/projects/${projectId}/my-folder/clone`, {
      parent,
      name: 'demo',
    });
    expect(cloned.statusCode).toBe(200);
    const { folder } = cloned.json() as MyFolder;
    expect(readFileSync(join(folder, 'README.md'), 'utf8')).toContain('# Demo');

    // Checking it: it is this project. Another repository isn't.
    const checked = await as('POST', `/api/projects/${projectId}/my-folder/check`, { folder });
    expect(checked.statusCode).toBe(200);
    // Remembered for her on the server (D134), in any browser; not for anyone else.
    const hersSaved = await as('GET', '/api/me/project-folders');
    expect(hersSaved.json()).toEqual({ [projectId]: (checked.json() as MyFolder).folder });
    expect(await api('GET', '/api/me/project-folders')).toEqual({});
    await as('PUT', `/api/projects/${projectId}/my-folder`, { folder: null });
    expect((await as('GET', '/api/me/project-folders')).json()).toEqual({});
    // Different content: two identical commits made in the same second are the same commit.
    const other = fileURLToPath(createRemoteRepo('# Another project\n'));
    const wrong = await as('POST', `/api/projects/${projectId}/my-folder/check`, {
      folder: other,
    });
    expect(wrong.statusCode).toBe(409);
    expect(wrong.body).toContain("doesn't share this project's history");
  });

  it("keeps a person's work on their own machine, never on a teammate's (D120)", async () => {
    const me = await api<{ user: { id: string } }>('GET', '/api/auth/me');
    const mine = await enrollAndStart('My PC');
    await api('PATCH', `/api/workers/${mine.worker.id}`, { ownerUserId: me.user.id });
    const dara = await teammate();
    // Dara has a machine of her own, offline for now.
    const hers = await api<EnrolledWorker>('POST', '/api/workers', {
      name: "Dara's Mac",
      maxConcurrency: 1,
      ownerUserId: dara.id,
    });

    // Her chat waits for her machine instead of running on the owner's PC and AI account.
    const created = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { cookie: dara.cookie },
      payload: { projectId, role: 'backend', title: 'Hers', description: 'x' },
    });
    const task = created.json() as Task;
    const waiting = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => Boolean(t.latestExecution?.waitReason),
    );
    expect(waiting.status).toBe('ready');
    expect(waiting.latestExecution?.waitReason).toContain("Dara's machine to come online");

    // Her machine comes online and runs it.
    workers.push(
      startWorker({
        serverUrl,
        token: hers.token,
        dataDir: mkdtempSync(join(tmpdir(), 'worklyn-remote-worker-')),
        claudeCommand: FAKE_CLAUDE,
        heartbeatMs: 300,
      }),
    );
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect(done.latestExecution?.workerName).toBe("Dara's Mac");

    // Usage (D131): each person sees what ran on their own machines; only owners see the team.
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const usageAs = (cookieOf: string, view: 'me' | 'team') =>
      app.inject({
        method: 'GET',
        url: `/api/usage?since=${encodeURIComponent(since)}&view=${view}`,
        headers: { cookie: cookieOf },
      });
    const hersUsage = (await usageAs(dara.cookie, 'me')).json() as Usage;
    expect(hersUsage.totals.runs).toBe(1);
    expect(hersUsage.byProject[0]).toMatchObject({ label: 'Demo', runs: 1 });
    expect(hersUsage.top[0]).toMatchObject({ taskId: task.id });
    expect(hersUsage.byPerson).toBeNull();
    // Dara's run isn't the owner's: it ran on her machine, with her account.
    expect(((await usageAs(cookie, 'me')).json() as Usage).totals.runs).toBe(0);
    expect((await usageAs(dara.cookie, 'team')).statusCode).toBe(403);
    const team = (await usageAs(cookie, 'team')).json() as Usage;
    expect(team.totals.runs).toBe(1);
    expect(team.byPerson?.map((p) => p.label)).toEqual(['Dara']);
    expect(team.byMachine?.map((m) => m.label)).toEqual(["Dara's Mac"]);

    // Plan limits (D199): asked of the machines; each person sees their own, owners everyone's.
    const limitsAs = (cookieOf: string, view: 'me' | 'team', refresh = true) =>
      app.inject({
        method: refresh ? 'POST' : 'GET',
        url: `/api/usage/limits${refresh ? '/refresh' : ''}?view=${view}`,
        headers: { cookie: cookieOf },
      });
    const hersLimits = (await limitsAs(dara.cookie, 'me')).json() as PlanLimits;
    expect(hersLimits.people.map((p) => p.person?.name)).toEqual(['Dara']);
    expect(hersLimits.people[0]!.limits).toMatchObject([
      {
        engine: 'claude',
        machines: ["Dara's Mac"],
        status: 'online',
        windows: [
          { kind: 'session', usedPercent: 36 },
          { kind: 'weekly', usedPercent: 40 },
          { kind: 'weekly', name: 'Opus' },
        ],
      },
    ]);
    // Read just now, not only kept from before.
    expect(Date.now() - Date.parse(hersLimits.people[0]!.limits[0]!.at!)).toBeLessThan(60_000);
    for (const refresh of [true, false]) {
      expect((await limitsAs(dara.cookie, 'team', refresh)).statusCode).toBe(403);
      const mineOnly = (await limitsAs(cookie, 'me', refresh)).json() as PlanLimits;
      expect(JSON.stringify(mineOnly)).not.toContain('Dara');
    }
    const everyone = (await limitsAs(cookie, 'team')).json() as PlanLimits;
    expect(everyone.people.map((p) => p.person?.name)).toContain('Dara');
    // Percentages only: never whose AI account it is.
    expect(JSON.stringify(everyone)).not.toContain('@');
    // Offline, the last reading stays, and says so.
    await workers.pop()!.stop();
    const offline = await waitFor(
      async () => (await limitsAs(dara.cookie, 'me', false)).json() as PlanLimits,
      (l) => l.people[0]?.limits[0]?.status === 'offline',
    );
    expect(offline.people[0]!.limits[0]!.windows).toHaveLength(3);
  });

  it('runs work an owner assigns to a teammate on their machine, by itself (D183)', async () => {
    const me = await api<{ user: { id: string } }>('GET', '/api/auth/me');
    const mine = await enrollAndStart('My PC');
    await api('PATCH', `/api/workers/${mine.worker.id}`, { ownerUserId: me.user.id });
    const dara = await teammate();
    const hers = await api<EnrolledWorker>('POST', '/api/workers', {
      name: "Dara's Mac",
      maxConcurrency: 1,
      ownerUserId: dara.id,
    });
    const put = (who: string, url: string, assigneeId: string | null) =>
      app.inject({ method: 'PUT', url, headers: { cookie: who }, payload: { assigneeId } });

    // The owner's machine is online, but the task is made for Dara to run.
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'For Dara',
      description: 'x',
      assigneeId: dara.id,
    });
    expect(task).toMatchObject({ assigneeId: dara.id, assignedHere: true, askedBy: me.user.id });
    // Its branch has the name of who runs it, also when it's handed over before it starts (D213).
    expect(task.branch).toMatch(/^worklyn\/dara\/task-/);
    const later = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Not started',
      description: 'x',
      assigneeId: dara.id,
    });
    await mine.handle.stop();
    const back = await put(cookie, `/api/tasks/${later.id}/assignee`, null);
    expect((back.json() as Task).branch).toMatch(/^worklyn\/owner\/task-/);
    // Only an owner hands work to someone else.
    expect((await put(dara.cookie, `/api/tasks/${task.id}/assignee`, me.user.id)).statusCode).toBe(
      403,
    );

    // It waits for her machine, never the owner's, and she is told in her Inbox.
    const waiting = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => Boolean(t.latestExecution?.waitReason),
    );
    expect(waiting.status).toBe('ready');
    expect(waiting.latestExecution?.waitReason).toContain("Dara's machine to come online");
    const inbox = await app.inject({
      method: 'GET',
      url: '/api/inbox',
      headers: { cookie: dara.cookie },
    });
    expect(JSON.stringify(inbox.json())).toContain('assigned you a task: For Dara');

    workers.push(
      startWorker({
        serverUrl,
        token: hers.token,
        dataDir: mkdtempSync(join(tmpdir(), 'worklyn-remote-worker-')),
        claudeCommand: FAKE_CLAUDE,
        heartbeatMs: 300,
      }),
    );
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect(done.latestExecution?.workerName).toBe("Dara's Mac");
    // The owner still reviews it; Dara may hand it back.
    const handedBack = await put(dara.cookie, `/api/tasks/${task.id}/assignee`, null);
    expect(handedBack.statusCode).toBe(200);
    // The work is on its branch now, so the name stays.
    expect((handedBack.json() as Task).branch).toBe(task.branch);
  });

  it('moves your task back to your machine, keeping the work done elsewhere (D139)', async () => {
    const me = await api<{ user: { id: string } }>('GET', '/api/auth/me');
    // Your machine, offline for now.
    const mine = await api<EnrolledWorker>('POST', '/api/workers', {
      name: 'My PC',
      maxConcurrency: 1,
      ownerUserId: me.user.id,
    });
    const dara = await teammate();
    const hers = await api<EnrolledWorker>('POST', '/api/workers', {
      name: "Dara's Mac",
      maxConcurrency: 1,
      ownerUserId: dara.id,
    });
    const start = (token: string) =>
      workers.push(
        startWorker({
          serverUrl,
          token,
          dataDir: mkdtempSync(join(tmpdir(), 'worklyn-remote-worker-')),
          claudeCommand: FAKE_CLAUDE,
          heartbeatMs: 300,
        }),
      );

    // Your task waits for your machine; Dara carries it on hers, and it gets half done.
    process.env.FAKE_CLAUDE_MODE = 'write-then-wait';
    start(hers.token);
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Mine',
      description: 'x',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => Boolean(t.latestExecution?.waitReason),
    );
    const pinned = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/retry`,
      headers: { cookie: dara.cookie },
      payload: { onMyMachine: true },
    });
    expect(pinned.statusCode).toBe(200);
    await waitFor(
      () => api<{ events: ExecutionEvent[] }>('GET', `/api/tasks/${task.id}/events`),
      (r) => r.events.some((e) => e.event.type === 'message' && e.event.text.startsWith('Wrote')),
    );

    // Only the person whose task it is may move it.
    const notHers = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/move-to-me`,
      headers: { cookie: dara.cookie },
    });
    expect(notHers.statusCode).toBe(403);

    // Move it to your machine: Dara's half of the work is saved first, then it waits for
    // your machine, which comes back.
    process.env.FAKE_CLAUDE_MODE = 'ok';
    const moved = await api<Task>('POST', `/api/tasks/${task.id}/move-to-me`);
    expect(moved.latestExecution).toMatchObject({ attempt: 2, status: 'queued' });
    start(mine.token);
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect(done.latestExecution).toMatchObject({ workerName: 'My PC', attempt: 2 });
    const kept = await api<TaskFile>('GET', `/api/tasks/${task.id}/file?path=progress.txt`);
    expect(kept.content).toContain('half done');
  });

  it('pauses a machine at its usage limit; the work carries on on a teammate’s (D83, D108)', async () => {
    const mine = await enrollAndStart('My PC');
    process.env.FAKE_CLAUDE_MODE = 'fail';
    process.env.FAKE_FAIL_REASON = 'Claude AI usage limit reached|4102444800';
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Big job',
      description: 'x',
    });
    // The next attempt is queued at once, and waits: the only machine is paused.
    const stopped = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.latestExecution?.attempt === 2 && !!t.latestExecution.waitReason,
    );
    expect(stopped.status).toBe('ready');
    expect(stopped.latestExecution?.waitReason).toContain('usage limit');
    expect(stopped.latestExecution?.feedback).toContain('Claude hit its usage limit on My PC');
    const paused = (await api<Worker[]>('GET', '/api/workers')).find(
      (w) => w.id === mine.worker.id,
    )!;
    expect(paused.pausedUntil).toBe(new Date(4102444800 * 1000).toISOString());

    // The paused machine takes no new work.
    const next = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Next',
      description: 'y',
    });
    const queued = await waitFor(
      () => api<Task>('GET', `/api/tasks/${next.id}`),
      (t) => Boolean(t.latestExecution?.waitReason),
    );
    expect(queued.latestExecution?.waitReason).toContain('usage limit');

    // Dara takes the waiting task onto her own machine, with her Claude account.
    process.env.FAKE_CLAUDE_MODE = 'ok';
    const dara = await teammate();
    const pinned = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/retry`,
      headers: { cookie: dara.cookie },
      payload: { onMyMachine: true },
    });
    expect(pinned.statusCode).toBe(200);
    const enrolled = await api<EnrolledWorker>('POST', '/api/workers', {
      name: "Dara's Mac",
      maxConcurrency: 1,
      ownerUserId: dara.id,
    });
    workers.push(
      startWorker({
        serverUrl,
        token: enrolled.token,
        dataDir: mkdtempSync(join(tmpdir(), 'worklyn-remote-worker-')),
        claudeCommand: FAKE_CLAUDE,
        heartbeatMs: 300,
      }),
    );
    const continued = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect(continued.latestExecution).toMatchObject({
      attempt: 2,
      workerName: "Dara's Mac",
      workerOwnerId: dara.id,
    });
    // Still the asker's work: the owner asked, Dara's AI did the thinking.
    expect(continued.askedBy).not.toBe(dara.id);
    expect(continued.latestExecution?.feedback).toContain('hit its usage limit');
  });
});
