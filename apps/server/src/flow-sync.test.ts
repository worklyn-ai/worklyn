import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { FlowSettings, Goal, Task } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];
const TOKEN = 'flow-test-token-123';

/* ---------- A fake Flow MCP server with Flow's tool contracts ---------- */

interface FlowState {
  tasks: Map<
    string,
    { projectId: string; title: string; status: string; workers: unknown; postId: string }
  >;
  comments: { postId: string; content: string }[];
  pendingTokens: Set<string>;
  calls: string[];
}

function startFakeFlow(): Promise<{ url: string; state: FlowState; close: () => Promise<void> }> {
  const state: FlowState = { tasks: new Map(), comments: [], pendingTokens: new Set(), calls: [] };
  let nextId = 1000;
  const reply = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v) }] });

  const build = () => {
    const server = new McpServer({ name: 'fake-flow', version: '1.0.0' });
    server.registerTool('flow_get_my_profile', { inputSchema: {} }, async () => {
      state.calls.push('profile');
      return reply({ userId: 'u1', fullname: 'Test Owner', divisionName: 'Platform' });
    });
    server.registerTool(
      'flow_create_tasks',
      {
        inputSchema: {
          projectId: z.string(),
          tasks: z.array(
            z.object({ title: z.string(), tempId: z.string().optional() }).passthrough(),
          ),
          confirmToken: z.string().optional(),
        },
      },
      async ({ projectId, tasks, confirmToken }) => {
        // Real Flow: first call previews, second call with the token applies.
        if (!confirmToken) {
          const token = `tok-${state.pendingTokens.size + 1}`;
          state.pendingTokens.add(token);
          state.calls.push('create:preview');
          return reply({ applied: false, plan: tasks.map((t) => t.title), confirmToken: token });
        }
        if (!state.pendingTokens.delete(confirmToken)) throw new Error('Invalid confirm token');
        state.calls.push('create:apply');
        const created = tasks.map((t) => {
          const taskId = String(nextId++);
          const postId = `p${taskId}`;
          state.tasks.set(taskId, {
            projectId,
            title: t.title,
            status: 'request',
            workers: t.workers,
            postId,
          });
          return { tempId: t.tempId, title: t.title, taskId, postId };
        });
        return reply({ applied: true, created, failed: [] });
      },
    );
    server.registerTool(
      'flow_update_task',
      { inputSchema: { projectId: z.string(), taskId: z.string(), status: z.string() } },
      async ({ taskId, status }) => {
        const t = state.tasks.get(taskId);
        if (!t) throw new Error('No such task');
        t.status = status;
        state.calls.push(`status:${status}`);
        return reply({ updated: ['status'], failed: [] });
      },
    );
    server.registerTool(
      'flow_create_comment',
      { inputSchema: { projectId: z.string(), postId: z.string(), content: z.string() } },
      async ({ postId, content }) => {
        state.comments.push({ postId, content });
        return reply({ commentId: `c${state.comments.length}` });
      },
    );
    return server;
  };

  const http: Server = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.writeHead(401).end('Unauthorized');
      return;
    }
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', async () => {
      const server = build();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body ? JSON.parse(body) : undefined);
    });
  });
  return new Promise((resolve) => {
    http.listen(0, '127.0.0.1', () => {
      const address = http.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}/mcp`,
        state,
        close: () => new Promise((r) => http.close(() => r())),
      });
    });
  });
}

/* ---------- Tests ---------- */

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
  fn: () => Promise<T> | T,
  ok: (v: T) => boolean,
  timeoutMs = 25_000,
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

describe('Flow sync (one-way, reconciler)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let flow: Awaited<ReturnType<typeof startFakeFlow>>;
  let cookie: string;

  const request = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    payload?: object,
  ) => {
    const res = await request(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return (res.statusCode === 204 ? undefined : res.json()) as T;
  };
  const getGoal = (id: string) => api<Goal>('GET', `/api/goals/${id}`);

  beforeEach(async () => {
    flow = await startFakeFlow();
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    worker = new LocalWorker(handle.db, {
      enabled: true,
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-data-')),
      claudeCommand: FAKE_CLAUDE,
    });
    app = await buildApp({ db: handle.db, localWorker: worker, flowSyncMs: 500 });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    await worker.ensureStarted(
      `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`,
    );
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
  });

  afterEach(async () => {
    await worker.stop();
    await app.close();
    await handle.destroy();
    await flow.close();
  });

  it('verifies the connection before saving and never stores a bad token', async () => {
    const bad = await request('PUT', '/api/integrations/flow', {
      url: flow.url,
      token: 'wrong-token-xyz',
    });
    expect(bad.statusCode).toBe(400);
    expect((await api<FlowSettings>('GET', '/api/integrations/flow')).configured).toBe(false);

    const ok = await api<FlowSettings>('PUT', '/api/integrations/flow', {
      url: flow.url,
      token: TOKEN,
    });
    expect(ok).toMatchObject({
      configured: true,
      account: 'Test Owner · Platform',
      lastError: null,
    });
    // The token is stored encrypted, never in plain text.
    const row = await handle.db
      .selectFrom('integrations')
      .select('secret')
      .executeTakeFirstOrThrow();
    expect(row.secret).not.toContain(TOKEN);
    expect(row.secret.startsWith('v1:')).toBe(true);
  });

  it('mirrors an approved goal into Flow: create (preview+confirm), statuses, review comment', async () => {
    await api('PUT', '/api/integrations/flow', { url: flow.url, token: TOKEN });
    const project = await api<{ id: string }>('POST', '/api/projects', {
      name: 'Synced',
      repoUrl: createRemoteRepo(),
      flowProjectId: '777',
    });
    const created = await api<Goal>('POST', '/api/goals', {
      projectId: project.id,
      title: 'Search',
      prompt: 'x',
    });
    await waitFor(
      () => getGoal(created.id),
      (g) => g.status === 'awaiting_approval',
    );
    await api('POST', `/api/goals/${created.id}/approve`);

    // Both plan tasks appear in Flow project 777, assigned to the token owner.
    await waitFor(
      () => flow.state.tasks.size,
      (n) => n === 2,
    );
    expect(flow.state.calls.filter((c) => c.startsWith('create'))).toEqual([
      'create:preview',
      'create:apply',
    ]);
    const flowTasks = [...flow.state.tasks.values()];
    expect(flowTasks.map((t) => t.projectId)).toEqual(['777', '777']);
    expect(flowTasks[0]!.workers).toEqual([{ workerId: 'me' }]);

    // The first task reaches review → Flow shows "feedback" plus a result comment.
    // Flow has the task a moment before Worklyn saves its id, so wait for both.
    const goal = await waitFor(
      () => getGoal(created.id),
      (g) => g.tasks.some((t) => t.key === 'api' && t.status === 'review' && t.flow?.taskId),
    );
    const api1 = goal.tasks.find((t) => t.key === 'api')!;
    expect(api1.flow?.taskId).toBeTruthy();
    await waitFor(
      () => flow.state.tasks.get(api1.flow!.taskId!)!.status,
      (s) => s === 'feedback',
    );
    await waitFor(
      () => flow.state.comments.length,
      (n) => n >= 1,
    );
    expect(flow.state.comments[0]!.content).toContain('Ready for review (attempt 1)');
    expect(flow.state.comments[0]!.content).toContain('hello.txt');

    // Accept & merge → "complete"; the dependent task gets going in Flow too.
    await api<Task>('POST', `/api/tasks/${api1.id}/accept`);
    await waitFor(
      () => flow.state.tasks.get(api1.flow!.taskId!)!.status,
      (s) => s === 'complete',
    );
    expect(flow.state.calls.filter((c) => c === 'create:apply')).toHaveLength(1); // never duplicated
  });

  it('keeps agents running when Flow is unreachable and records the error', async () => {
    await api('PUT', '/api/integrations/flow', { url: flow.url, token: TOKEN });
    await flow.close();
    const project = await api<{ id: string }>('POST', '/api/projects', {
      name: 'Offline',
      repoUrl: createRemoteRepo(),
      flowProjectId: '888',
    });
    const task = await api<Task>('POST', '/api/tasks', {
      projectId: project.id,
      role: 'backend',
      title: 'Works without Flow',
      description: 'x',
    });
    const done = await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    expect(done.flow).toMatchObject({ taskId: null });
    const settings = await waitFor(
      () => api<FlowSettings>('GET', '/api/integrations/flow'),
      (s) => s.lastError !== null,
    );
    expect(settings.lastError).toMatch(/Could not connect to Flow/);
    flow = await startFakeFlow(); // so afterEach can close something
  });
});
