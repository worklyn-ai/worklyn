import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Project, ProjectSetupResult, Task } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { snapshotTiming } from './services/folder-snapshots.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-ref-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
  git('init', '--quiet', '-b', 'main');
  for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content);
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > 30_000) throw new Error(`Timed out: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('reference projects (D163)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let legacy: Project;

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ) => {
    const res = await call(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return (res.statusCode === 204 ? null : res.json()) as T;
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
    legacy = await api<Project>('POST', '/api/projects', {
      name: 'Legacy bank',
      repoUrl: repo({ 'rules.md': 'Transfers over 1000 need a second approval.\n' }),
    });
  });

  afterEach(async () => {
    delete process.env.FAKE_CLAUDE_MODE;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('lets agents read a reference project, read only, while they work on another', async () => {
    const renewed = await api<Project>('POST', '/api/projects', {
      name: 'New bank',
      repoUrl: repo({ 'README.md': '# New bank\n' }),
      references: [legacy.id],
    });
    expect(renewed.references).toEqual([legacy.id]);

    process.env.FAKE_CLAUDE_MODE = 'reference';
    const task = await api<Task>('POST', '/api/tasks', {
      projectId: renewed.id,
      role: 'backend',
      title: 'Bring over the transfer rules',
      description: 'Read the legacy rules and write them down here.',
    });
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review' || t.status === 'failed',
    );
    // The agent was told, could read it through its own folder, and may not edit it.
    expect(done.latestExecution?.summary).toBe(
      'Prompt has reference: true. Edit denied: 1. Rules: Transfers over 1000 need a second approval.',
    );
    expect(done.latestExecution?.changes.map((c) => c.path)).toEqual(['rules-from-legacy.md']);
  });

  it('checks, sets and forgets references', async () => {
    const plain = await api<Project>('POST', '/api/projects', {
      name: 'Plain',
      repoUrl: repo({ 'README.md': '# Plain\n' }),
    });
    expect(plain.references).toEqual([]);
    expect(
      (await call('PATCH', `/api/projects/${plain.id}`, { references: [plain.id] })).statusCode,
    ).toBe(400);
    expect(
      (await call('PATCH', `/api/projects/${plain.id}`, { references: ['nope'] })).statusCode,
    ).toBe(400);

    // Set up for agents can set them on their own: no task needed for that.
    const result = await api<ProjectSetupResult>('POST', `/api/projects/${plain.id}/setup`, {
      references: [legacy.id],
    });
    expect(result.project.references).toEqual([legacy.id]);
    expect(result.tasks).toEqual([]);
    // The same list again is nothing to set up.
    expect(
      (await call('POST', `/api/projects/${plain.id}/setup`, { references: [legacy.id] }))
        .statusCode,
    ).toBe(400);

    // Deleting the legacy project takes it out of every list.
    await api('DELETE', `/api/projects/${legacy.id}`);
    expect((await api<Project>('GET', `/api/projects/${plain.id}`)).references).toEqual([]);
  });

  it('reads a plain folder (not git) through its own copy, and never changes the folder', async () => {
    snapshotTiming.refreshMs = 0;
    try {
      const folder = mkdtempSync(join(tmpdir(), 'worklyn-plain-'));
      writeFileSync(join(folder, 'rules.md'), 'Transfers over 1000 need a second approval.\n');
      mkdirSync(join(folder, 'node_modules', 'big'), { recursive: true });
      writeFileSync(join(folder, 'node_modules', 'big', 'index.js'), 'x');
      const added = await api<{ project: Project; copied: boolean }>(
        'POST',
        '/api/projects/reference',
        { name: 'Old app', source: folder },
      );
      expect(added.copied).toBe(true);
      expect(added.project).toMatchObject({ pushPolicy: 'never', defaultBranch: 'main' });
      // Nothing written into the folder.
      expect(existsSync(join(folder, '.git'))).toBe(false);

      const renewed = await api<Project>('POST', '/api/projects', {
        name: 'New app',
        repoUrl: repo({ 'README.md': '# New\n' }),
        references: [added.project.id],
      });
      process.env.FAKE_CLAUDE_MODE = 'reference';
      const runOnce = async (title: string) => {
        const task = await api<Task>('POST', '/api/tasks', {
          projectId: renewed.id,
          role: 'backend',
          title,
          description: 'Read the old rules.',
        });
        return waitFor(
          () => api<Task>('GET', `/api/tasks/${task.id}`),
          (t) => t.status === 'review' || t.status === 'failed',
        );
      };
      expect((await runOnce('First read')).latestExecution?.summary).toContain(
        'Rules: Transfers over 1000',
      );
      // The folder changed: the next run reads the new version.
      writeFileSync(join(folder, 'rules.md'), 'Transfers over 500 need a second approval.\n');
      expect((await runOnce('Second read')).latestExecution?.summary).toContain(
        'Rules: Transfers over 500',
      );
      expect(existsSync(join(folder, '.git'))).toBe(false);
    } finally {
      snapshotTiming.refreshMs = 60_000;
    }
  });

  it('adds a git folder as it is, and refuses a folder that does not exist', async () => {
    const gitFolder = fileURLToPath(repo({ 'a.txt': 'a\n' }));
    const added = await api<{ project: Project; copied: boolean }>(
      'POST',
      '/api/projects/reference',
      { name: 'Git one', source: gitFolder },
    );
    expect(added.copied).toBe(false);
    expect(added.project.local).toBe(true);
    const missing = await call('POST', '/api/projects/reference', {
      name: 'Nope',
      source: join(tmpdir(), 'worklyn-does-not-exist-xyz'),
    });
    expect(missing.statusCode).toBe(400);
  });

  it('keeps reference-only projects out of work, until they are made normal (D164)', async () => {
    const added = await api<{ project: Project; copied: boolean }>(
      'POST',
      '/api/projects/reference',
      { name: 'Old one', source: fileURLToPath(repo({ 'a.txt': 'a\n' })) },
    );
    expect(added.project.referenceOnly).toBe(true);
    const id = added.project.id;
    const task = await call('POST', '/api/tasks', {
      projectId: id,
      role: 'backend',
      title: 'Change it',
      description: 'No',
    });
    expect(task.statusCode).toBe(409);
    expect(task.json()).toMatchObject({ error: 'reference_only' });
    expect(
      (await call('POST', '/api/goals', { projectId: id, title: 'G', prompt: 'No' })).statusCode,
    ).toBe(409);
    expect(
      (
        await call('POST', '/api/automations', {
          projectId: id,
          name: 'Nightly',
          schedule: null,
          action: { kind: 'none' },
          flow: [{ id: 's1', kind: 'notify', title: 'Hi' }],
        })
      ).statusCode,
    ).toBe(409);
    // Other projects still read it.
    const renewed = await api<Project>('POST', '/api/projects', {
      name: 'Reads it',
      repoUrl: repo({ 'README.md': '# R\n' }),
      references: [id],
    });
    expect(renewed.references).toEqual([id]);

    // Made a normal project, work can start there.
    const normal = await api<Project>('PATCH', `/api/projects/${id}`, { referenceOnly: false });
    expect(normal.referenceOnly).toBe(false);
    expect(
      (
        await call('POST', '/api/tasks', {
          projectId: id,
          role: 'backend',
          title: 'Now fine',
          description: 'Yes',
        })
      ).statusCode,
    ).toBe(201);
    // And back.
    expect(
      (await api<Project>('PATCH', `/api/projects/${id}`, { referenceOnly: true })).referenceOnly,
    ).toBe(true);
  });
});
