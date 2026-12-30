import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { ExecutionEvent, Memory, ProjectMap, Task } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { similarNote, splitRemember } from './services/memory.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

/** A repo with a harness: CLAUDE.md, a skill, an agent and an MCP server. */
function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-mem-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  writeFileSync(join(dir, 'CLAUDE.md'), '# Rules\n');
  mkdirSync(join(dir, '.claude', 'skills', 'house-style'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'skills', 'house-style', 'SKILL.md'), '# Style\n');
  mkdirSync(join(dir, '.claude', 'agents'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'agents', 'qa-engineer.md'), 'Test things.\n');
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { docs: { command: 'x' } } }));
  writeFileSync(
    join(dir, 'worklyn.json'),
    JSON.stringify({ setup: 'npm install', test: 'npm test' }),
  );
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

describe('REMEMBER lines (D70)', () => {
  it('pulls kinds and notes out of a message, at most three', () => {
    const msg = [
      'Done.',
      'REMEMBER: [convention] Use ApiError for HTTP errors',
      'REMEMBER: Tests live next to the code',
      'REMEMBER: [nonsense] Unknown kinds become facts',
      'REMEMBER: [gotcha] ignored: only three are kept',
    ].join('\n');
    const { text, items } = splitRemember(msg);
    expect(text).toBe('Done.');
    expect(items).toEqual([
      { kind: 'convention', text: 'Use ApiError for HTTP errors' },
      { kind: 'fact', text: 'Tests live next to the code' },
      { kind: 'fact', text: 'Unknown kinds become facts' },
    ]);
  });

  it('tells the same note said differently from a new one (D165)', () => {
    expect(
      similarNote('The build needs Node 22 or newer', 'The build needs Node 22 or later'),
    ).toBe(true);
    expect(similarNote('Use ApiError for HTTP errors', 'use apierror for http errors!')).toBe(true);
    expect(similarNote('Tests need Docker running', 'Use ApiError for HTTP errors')).toBe(false);
  });
});

describe('project memory with agents (D70)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const api = async <T>(method: string, url: string, payload?: object) => {
    const res = await app.inject({
      method: method as 'GET',
      url,
      headers: { cookie },
      ...(payload && { payload }),
    });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return (res.statusCode === 204 ? null : res.json()) as T;
  };
  const memories = () => api<Memory[]>('GET', `/api/projects/${projectId}/memories`);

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
    delete process.env.FAKE_RESULT_TEXT;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('keeps notes people curate: add, pin, edit, delete', async () => {
    const added = await api<Memory>('POST', `/api/projects/${projectId}/memories`, {
      kind: 'convention',
      text: 'Use ApiError for HTTP errors',
    });
    expect(added).toMatchObject({ status: 'active', source: 'manual', pinned: false });
    const pinned = await api<Memory>('PATCH', `/api/memories/${added.id}`, {
      pinned: true,
      text: 'Always use ApiError for HTTP errors',
    });
    expect(pinned).toMatchObject({ pinned: true, text: 'Always use ApiError for HTTP errors' });
    await api('DELETE', `/api/memories/${added.id}`);
    expect(await memories()).toEqual([]);
  });

  it('keeps or removes many at once, only in this project (D142)', async () => {
    const org = await handle.db.selectFrom('organizations').select('id').executeTakeFirstOrThrow();
    const now = new Date().toISOString();
    const suggest = (id: string, text: string) =>
      handle.db
        .insertInto('memories')
        .values({
          id,
          organization_id: org.id,
          project_id: projectId,
          kind: 'fact',
          text,
          status: 'suggested',
          source: 'agent',
          source_task_id: null,
          created_by: null,
          created_at: now,
          updated_at: now,
        })
        .execute();
    await suggest('m1', 'First suggestion');
    await suggest('m2', 'Second suggestion');
    await suggest('m3', 'Third suggestion');

    const kept = await api<{ changed: number }>(
      'POST',
      `/api/projects/${projectId}/memories/bulk`,
      { ids: ['m1', 'm2', 'not-here'], action: 'keep' },
    );
    expect(kept.changed).toBe(2);
    const byId = Object.fromEntries((await memories()).map((m) => [m.id, m.status]));
    expect(byId).toEqual({ m1: 'active', m2: 'active', m3: 'suggested' });

    await api('POST', `/api/projects/${projectId}/memories/bulk`, {
      ids: ['m1', 'm3'],
      action: 'remove',
    });
    expect((await memories()).map((m) => m.id)).toEqual(['m2']);
  });

  it("goes back to an earlier attempt's result, moving history forward (D156)", async () => {
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello',
      description: 'Create hello.txt',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    const diffOf = async () =>
      (await api<{ files: { patch: string }[] }>('GET', `/api/tasks/${task.id}/diff`)).files
        .map((f) => f.patch)
        .join('');
    const first = await diffOf();
    await api('POST', `/api/tasks/${task.id}/rework`, { comment: 'Say more, a lot more' });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review' && t.latestExecution?.attempt === 2,
    );
    expect(await diffOf()).not.toBe(first);

    const attempts = await api<{ attempt: number; restorable: boolean; current: boolean }[]>(
      'GET',
      `/api/tasks/${task.id}/attempts`,
    );
    expect(attempts.map((a) => [a.attempt, a.restorable, a.current])).toEqual([
      [2, true, true],
      [1, true, false],
    ]);
    await api('POST', `/api/tasks/${task.id}/restore`, { attempt: 1 });
    const back = await api<Task>('GET', `/api/tasks/${task.id}`);
    expect(back.status).toBe('review');
    expect(back.latestExecution?.attempt).toBe(3);
    expect(back.latestExecution?.summary).toMatch(/^Went back to attempt 1's result/);
    expect(await diffOf()).toBe(first);
    // Attempt 2 is still there to go back to.
    const again = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/restore`,
      headers: { cookie },
      payload: { attempt: 1 },
    });
    expect(again.statusCode).toBe(409);
    await api('POST', `/api/tasks/${task.id}/restore`, { attempt: 2 });
    expect(await diffOf()).not.toBe(first);
  });

  it('plans first, waits for approval, then does the work (D155)', async () => {
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello',
      description: 'Create hello.txt',
      planFirst: true,
    });
    const planned = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    // A plan: nothing changed, and it can't be taken as code.
    expect(planned.latestExecution).toMatchObject({ attempt: 1, planOnly: true, changes: [] });
    const accept = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/accept`,
      headers: { cookie },
    });
    expect(accept.statusCode).toBe(409);

    await api('POST', `/api/tasks/${task.id}/approve-plan`, { note: 'Keep it short' });
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review' && t.latestExecution?.attempt === 2,
    );
    expect(done.latestExecution?.planOnly).toBe(false);
    expect(done.latestExecution?.feedback).toContain('Your plan was approved');
    expect(done.latestExecution?.feedback).toContain('Keep it short');
    expect(done.latestExecution?.changes.map((c) => c.path)).toContain('hello.txt');
    // No plan waits now.
    const again = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/approve-plan`,
      headers: { cookie },
      payload: {},
    });
    expect(again.statusCode).toBe(409);
  });

  it('sends an accepted task back after trying it, until its pull request opens (D161)', async () => {
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello',
      description: 'Create hello.txt',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect((await api<Task>('POST', `/api/tasks/${task.id}/accept`)).status).toBe('accepted');

    // Tried it, found a problem: back to the agent, on the same branch.
    await api('POST', `/api/tasks/${task.id}/rework`, { comment: 'Say hello in French too' });
    const again = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review' && t.latestExecution?.attempt === 2,
    );
    expect(again.latestExecution?.feedback).toContain('Say hello in French too');

    // Once its pull request is open, changes are asked for there.
    await api('POST', `/api/tasks/${task.id}/accept`);
    await handle.db
      .updateTable('tasks')
      .set({ pr_url: 'https://github.com/acme/demo/pull/1' })
      .where('id', '=', task.id)
      .execute();
    const refused = await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/rework`,
      headers: { cookie },
      payload: { comment: 'More' },
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.body).toContain('pull request is open already');
  });

  it('reports storage and cleans old run logs of finished tasks only (D151)', async () => {
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello',
      description: 'Create hello.txt',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    const before = await api<{ counts: { events: number }; database: { dialect: string } }>(
      'GET',
      '/api/admin/diagnostics',
    );
    expect(before.database.dialect).toBe('sqlite');
    expect(before.counts.events).toBeGreaterThan(0);

    // In review: kept, however old.
    await handle.db
      .updateTable('executions')
      .set({ ended_at: '2020-01-01T00:00:00.000Z' })
      .where('task_id', '=', task.id)
      .execute();
    const kept = await api<{ events: number }>('POST', '/api/admin/cleanup', { eventsDays: 30 });
    expect(kept.events).toBe(0);

    // Merged long ago: its step-by-step log goes, its summary stays.
    await handle.db
      .updateTable('tasks')
      .set({ status: 'merged' })
      .where('id', '=', task.id)
      .execute();
    const cleaned = await api<{ events: number }>('POST', '/api/admin/cleanup', { eventsDays: 30 });
    expect(cleaned.events).toBeGreaterThan(0);
    const after = await api<Task>('GET', `/api/tasks/${task.id}`);
    expect(after.latestExecution?.summary).toBeTruthy();
  });

  it('sends notes queued while the agent runs as its next attempt (D148)', async () => {
    process.env.FAKE_CLAUDE_MODE = 'brief-wait';
    try {
      const task = await api<Task>('POST', '/api/tasks', {
        projectId,
        role: 'backend',
        title: 'Add hello',
        description: 'Create hello.txt',
      });
      await waitFor(
        () => api<Task>('GET', `/api/tasks/${task.id}`),
        (t) => t.status === 'running',
      );
      const notes = await api<{ id: string; sentAt: string | null }[]>(
        'POST',
        `/api/tasks/${task.id}/notes`,
        { text: 'Also add a goodbye line' },
      );
      expect(notes).toHaveLength(1);
      expect(notes[0]!.sentAt).toBeNull();

      // It finishes, the note goes back right away, and the second attempt ends in review.
      const done = await waitFor(
        () => api<Task>('GET', `/api/tasks/${task.id}`),
        (t) => t.status === 'review' && t.latestExecution?.attempt === 2,
      );
      expect(done.latestExecution?.feedback).toContain('Owner: Also add a goodbye line');
      const after = await api<{ sentAt: string | null }[]>('GET', `/api/tasks/${task.id}/notes`);
      expect(after[0]!.sentAt).not.toBeNull();
      // On a result, notes are refused: that's what Request changes is for.
      const late = await app.inject({
        method: 'POST',
        url: `/api/tasks/${task.id}/notes`,
        headers: { cookie },
        payload: { text: 'x' },
      });
      expect(late.statusCode).toBe(409);
    } finally {
      delete process.env.FAKE_CLAUDE_MODE;
    }
  });

  it("gives agents the project's memory and collects what they suggest", async () => {
    await api('POST', `/api/projects/${projectId}/memories`, {
      kind: 'decision',
      text: 'We use PostgreSQL in production',
    });
    process.env.FAKE_RESULT_TEXT =
      'Created hello.txt\nREMEMBER: [gotcha] The build needs Node 22 or newer';
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello',
      description: 'Create hello.txt',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    const { events } = await api<{ events: ExecutionEvent[] }>(
      'GET',
      `/api/tasks/${task.id}/events`,
    );
    expect(events.map((e) => e.event)).toContainEqual({
      type: 'message',
      text: 'Memory: - Decision: We use PostgreSQL in production',
    });

    // Nothing is suggested until a person accepts the work (D165).
    expect((await memories()).some((m) => m.status === 'suggested')).toBe(false);
    await api('POST', `/api/tasks/${task.id}/accept`);
    const suggested = await waitFor(memories, (m) => m.some((x) => x.status === 'suggested'));
    const idea = suggested.find((m) => m.status === 'suggested')!;
    expect(idea).toMatchObject({
      kind: 'gotcha',
      text: 'The build needs Node 22 or newer',
      source: 'agent',
      sourceTaskId: task.id,
    });
    expect(
      (await api<Memory>('PATCH', `/api/memories/${idea.id}`, { status: 'active' })).status,
    ).toBe('active');

    // The same note said differently, from another accepted task, adds nothing (D165).
    process.env.FAKE_RESULT_TEXT = 'Done\nREMEMBER: [gotcha] The build needs Node 22 or later';
    const again = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Add hello again',
      description: 'Create hello.txt',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${again.id}`),
      (t) => t.status === 'review',
    );
    await api('POST', `/api/tasks/${again.id}/accept`);
    expect((await memories()).filter((m) => m.source === 'agent')).toHaveLength(1);

    // Suggestions nobody reviewed in 30 days go by themselves.
    const orgId = (await handle.db
      .selectFrom('projects')
      .select('organization_id')
      .executeTakeFirst())!.organization_id;
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    await handle.db
      .insertInto('memories')
      .values({
        id: 'old-suggestion',
        organization_id: orgId,
        project_id: projectId,
        kind: 'fact',
        text: 'Something nobody looked at',
        status: 'suggested',
        source: 'agent',
        source_task_id: null,
        pinned: 0,
        created_by: null,
        created_at: old,
        updated_at: old,
      })
      .execute();
    expect((await memories()).some((m) => m.id === 'old-suggestion')).toBe(false);

    // Review feedback can be remembered too.
    await api('POST', `/api/tasks/${task.id}/rework`, {
      comment: 'Name files in kebab-case',
      remember: true,
    });
    expect((await memories()).map((m) => [m.text, m.source])).toContainEqual([
      'Name files in kebab-case',
      'review',
    ]);
  });

  it("gives agents the project's secrets without ever showing them (D147)", async () => {
    const put = (name: string, value: string) =>
      app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/secrets/${name}`,
        headers: { cookie },
        payload: { value },
      });
    expect((await put('lower_case', 'x')).statusCode).toBe(400);
    expect((await put('WORKLYN_TOKEN', 'x')).statusCode).toBe(400);
    expect((await put('FAKE_SECRET', 'sk-test-5566778899')).statusCode).toBe(204);
    const listed = await api<{ name: string }[]>('GET', `/api/projects/${projectId}/secrets`);
    expect(listed.map((s) => s.name)).toEqual(['FAKE_SECRET']);
    expect(JSON.stringify(listed)).not.toContain('sk-test');

    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Use the key',
      description: 'Call the API',
    });
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review' || t.status === 'failed',
    );
    // The agent had it (the fake echoes it), and only its name was kept.
    expect(done.latestExecution?.summary).toContain('(key [secret FAKE_SECRET])');
    const events = await app.inject({
      method: 'GET',
      url: `/api/tasks/${task.id}/events`,
      headers: { cookie },
    });
    expect(events.body).not.toContain('sk-test-5566778899');

    await api('DELETE', `/api/projects/${projectId}/secrets/FAKE_SECRET`);
    expect(await api('GET', `/api/projects/${projectId}/secrets`)).toEqual([]);
  });

  it('maps what the repo brings and what is working on the project', async () => {
    // The built-in worker connects in the background.
    const map = await waitFor(
      () => api<ProjectMap>('GET', `/api/projects/${projectId}/map`),
      (m) => m.workers.length > 0,
    );
    expect(map.repo).toEqual({
      claudeMd: true,
      skills: ['house-style'],
      agents: ['qa-engineer'],
      mcpServers: ['docs'],
      brief: expect.stringContaining('Key files: CLAUDE.md'),
      scripts: { setup: 'npm install', test: 'npm test' },
      scriptsError: null,
      suggested: null,
      error: null,
    });
    // The commands only run once an owner approves them (D144).
    const before = await api<{ scripts: unknown }>('GET', `/api/projects/${projectId}`);
    expect(before.scripts).toBeNull();
    const approved = await api<{ scripts: unknown }>('PATCH', `/api/projects/${projectId}`, {
      scripts: map.repo.scripts,
    });
    expect(approved.scripts).toEqual({ setup: 'npm install', test: 'npm test' });
    // The same briefing agents start from (D106).
    expect(map.repo.brief).toMatch(/^## Project map\n/);
    expect(map.roles.map((r) => r.role)).toEqual([
      'manager',
      'architect',
      'backend',
      'frontend',
      'qa',
    ]);
    expect(map.workers.map((w) => w.name)).toContain('This machine');
  });
});
