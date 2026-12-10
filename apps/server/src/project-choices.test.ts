import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { EnrolledWorker, Project, Task } from '@worklyn/shared';
import { connectorsForRun } from './routes/connectors.js';
import { resolveAiChoice } from './services/ai.js';
import { SecretBox } from './services/secrets.js';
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

describe('project choices: AI, connectors, machines (D103)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
  const request = (method: Method, url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(method: Method, url: string, payload?: object) => {
    const res = await request(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };
  const newTask = () =>
    api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Make a file',
      description: 'Add a file',
    });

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

  it("uses the project's AI after the task's and the agent's, before the workspace's", async () => {
    const project = await api<Project>('GET', `/api/projects/${projectId}`);
    expect(project).toMatchObject({
      ai: { engine: null, model: null },
      connectors: null,
      workers: null,
    });
    await api('PUT', '/api/ai', { engine: 'gemini', model: null });
    const updated = await api<Project>('PATCH', `/api/projects/${projectId}`, {
      ai: { engine: 'codex', model: null },
    });
    // Only what was sent changes.
    expect(updated).toMatchObject({ ai: { engine: 'codex' }, connectors: null, name: 'Demo' });

    const task = await newTask();
    expect(await resolveAiChoice(handle.db, task.id)).toEqual({ engine: 'codex', model: null });
    // No machine has Codex, so it waits for one rather than running elsewhere.
    const waiting = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => !!t.latestExecution?.waitReason,
    );
    expect(waiting.latestExecution?.waitReason).toContain('Codex');
    await api('PUT', `/api/tasks/${task.id}/ai`, { ai: { engine: 'claude', model: null } });
    expect(await resolveAiChoice(handle.db, task.id)).toEqual({ engine: 'claude', model: null });
  });

  it('runs work only on the machines the project allows', async () => {
    const other = await api<EnrolledWorker>('POST', '/api/workers', { name: 'Build box' });
    await api('PATCH', `/api/projects/${projectId}`, { workers: [other.worker.id] });
    const task = await newTask();
    const waiting = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => !!t.latestExecution?.waitReason,
    );
    expect(waiting.status).toBe('ready');
    expect(waiting.latestExecution?.waitReason).toContain("this project's machines");

    // Allow every machine again: the local one picks it up.
    await api('PATCH', `/api/projects/${projectId}`, { workers: null });
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => ['review', 'failed'].includes(t.status),
    );
    expect(done.status).toBe('review');

    const bad = await request('PATCH', `/api/projects/${projectId}`, { workers: ['nope'] });
    expect(bad.statusCode).toBe(400);
  });

  it('gives a run only the connectors its project allows', async () => {
    const now = new Date().toISOString();
    const orgId = (
      await handle.db.selectFrom('organizations').select('id').executeTakeFirstOrThrow()
    ).id;
    for (const key of ['github', 'sentry']) {
      await handle.db
        .insertInto('connectors')
        .values({
          id: `c-${key}`,
          organization_id: orgId,
          catalog_id: key,
          key,
          name: key,
          url: `https://${key}.example.com/mcp`,
          auth: 'none',
          secret: null,
          account: null,
          enabled: 1,
          write: 0,
          tool_count: null,
          last_error: null,
          created_by: null,
          created_at: now,
          updated_at: now,
        })
        .execute();
    }
    const task = await newTask();
    const executionId = task.latestExecution!.id;
    const secrets = new SecretBox(mkdtempSync(join(tmpdir(), 'worklyn-secrets-')));
    const keys = async () =>
      (await connectorsForRun(handle.db, secrets, { executionId, orgId, kind: 'work' })).map(
        (c) => c.key,
      );
    expect(await keys()).toEqual(['github', 'sentry']);
    await api('PATCH', `/api/projects/${projectId}`, { connectors: ['c-sentry'] });
    expect(await keys()).toEqual(['sentry']);
    await api('PATCH', `/api/projects/${projectId}`, { connectors: [] });
    expect(await keys()).toEqual([]);
    const bad = await request('PATCH', `/api/projects/${projectId}`, { connectors: ['c-nope'] });
    expect(bad.statusCode).toBe(400);
  });
});
