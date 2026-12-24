import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Agent, ExecutionEvent, Goal, Task } from '@worklyn/shared';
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

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > 60_000) throw new Error(`Timed out: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

// 1x1 transparent PNG.
const PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

describe('agent studio (D73)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const request = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const res = await request(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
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

  it('creates a custom agent that runs tasks with its own model, thinking and look', async () => {
    const agent = await api<Agent>('POST', '/api/agents', {
      role: 'qa',
      name: 'Security Reviewer',
      description: 'Finds security holes',
      instructions: 'Look for injection and secrets.',
      engine: 'claude',
      model: 'opus',
      thinking: 'deep',
      look: { body: 'qa', color: '#f87171', outfit: 'police' },
      photo: PHOTO,
    });
    expect(agent).toMatchObject({
      custom: true,
      slug: 'security-reviewer',
      role: 'qa',
      engine: 'claude',
      model: 'opus',
      thinking: 'deep',
      look: { body: 'qa', color: '#f87171', outfit: 'police' },
      photo: PHOTO,
      allowedTools: ['Read', 'Edit', 'Write', 'Glob', 'Grep'],
    });
    // Built-ins first, then custom agents.
    const all = await api<Agent[]>('GET', '/api/agents');
    expect(all).toHaveLength(6);
    expect(all.at(-1)!.id).toBe(agent.id);

    // Invalid photos, malformed models and a model without its AI (D96) are refused.
    const badPhoto = await request('PATCH', `/api/agents/${agent.id}`, {
      photo: 'data:text/html;base64,AA==',
    });
    expect(badPhoto.statusCode).toBe(400);
    const badModel = await request('PATCH', `/api/agents/${agent.id}`, { model: 'opus --x' });
    expect(badModel.statusCode).toBe(400);
    const builtin = all.find((a) => a.role === 'frontend' && !a.custom)!;
    const noAi = await request('PATCH', `/api/agents/${builtin.id}`, { model: 'sonnet' });
    expect(noAi.statusCode).toBe(400);

    // Built-in agents keep their role and can't be deleted, but can get a look and a model.
    const backend = all.find((a) => a.role === 'backend' && !a.custom)!;
    const moved = await request('PATCH', `/api/agents/${backend.id}`, { role: 'qa' });
    expect(moved.statusCode).toBe(400);
    expect((await request('DELETE', `/api/agents/${backend.id}`)).statusCode).toBe(409);
    const styled = await api<Agent>('PATCH', `/api/agents/${backend.id}`, {
      look: { body: 'frontend', color: '#38bdf8' },
      engine: 'claude',
      model: 'sonnet',
    });
    expect(styled).toMatchObject({ look: { body: 'frontend' }, engine: 'claude', model: 'sonnet' });
    // Back to automatic: the model goes with it.
    const auto = await api<Agent>('PATCH', `/api/agents/${backend.id}`, { engine: null });
    expect(auto).toMatchObject({ engine: null, model: null });

    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      agentId: agent.id,
      title: 'Audit the login',
      description: 'Check it',
    });
    // The task takes the agent's role.
    expect(task).toMatchObject({ role: 'qa', agentId: agent.id });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review' || t.status === 'failed',
    );
    const { events } = await api<{ events: ExecutionEvent[] }>(
      'GET',
      `/api/tasks/${task.id}/events`,
    );
    expect(events.map((e) => e.event)).toContainEqual({
      type: 'message',
      text: 'Model: opus; thinking: deep',
    });

    // Deleting it keeps its tasks; new tasks can't use it.
    expect((await request('DELETE', `/api/agents/${agent.id}`)).statusCode).toBe(204);
    expect(await api<Agent[]>('GET', '/api/agents')).toHaveLength(5);
    expect((await api<Task>('GET', `/api/tasks/${task.id}`)).agentId).toBe(agent.id);
    const gone = await request('POST', '/api/tasks', {
      projectId,
      role: 'qa',
      agentId: agent.id,
      title: 'x',
      description: 'y',
    });
    expect(gone.statusCode).toBe(400);
  });

  it('lets the Manager plan tasks for custom agents', async () => {
    const agent = await api<Agent>('POST', '/api/agents', {
      role: 'frontend',
      name: 'Design System Pro',
      instructions: 'Use the design tokens.',
    });
    const goal = await api<Goal>('POST', '/api/goals', {
      projectId,
      title: 'Restyle',
      prompt: 'Restyle the app',
    });
    const proposed = await waitFor(
      () => api<Goal>('GET', `/api/goals/${goal.id}`),
      (g) => g.status === 'awaiting_approval',
    );
    // The Manager was told about the specialist.
    const planTask = await api<Task>('GET', `/api/tasks/${proposed.planTaskId}`);
    expect(planTask.description).toContain('"design-system-pro" (role "frontend")');

    const plan = structuredClone(proposed.plan!.plan!);
    plan.tasks[1]!.agent = 'design-system-pro';
    const running = await api<Goal>('POST', `/api/goals/${goal.id}/approve`, { plan });
    expect(running.tasks.find((t) => t.key === 'ui')).toMatchObject({
      role: 'frontend',
      agentId: agent.id,
    });
    expect(running.tasks.find((t) => t.key === 'api')!.agentId).toBeNull();
  });
});
