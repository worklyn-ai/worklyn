import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Agent, ExecutionEvent, FlowSettings, Task } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { isReadOnlyFlowTool, maskedPlaceholders } from './routes/flow-agent.js';
import type { FlowClient } from './services/flow-client.js';
import { SecretBox } from './services/secrets.js';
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

function findFile(dir: string, name: string): string | null {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      const found = findFile(path, name);
      if (found) return found;
    } else if (entry === name) return path;
  }
  return null;
}

const TOOLS: Tool[] = [
  { name: 'flow_search', inputSchema: { type: 'object' } },
  { name: 'flow_get_project', inputSchema: { type: 'object' } },
  { name: 'flow_send_chat_message', inputSchema: { type: 'object' } },
  { name: 'flow_update_task', inputSchema: { type: 'object' } },
  { name: 'flow_delete_event', inputSchema: { type: 'object' } },
];

describe('Flow for agents (D75)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;
  let workerDir: string;
  const calls: { token: string; tool: string }[] = [];
  /** How many Flow connections were opened, and how many to refuse as expired (D86). */
  let connections = 0;
  let expireFirstConnection = false;

  const fakeFlow = async (_url: string, token: string): Promise<FlowClient> => {
    const n = ++connections;
    return {
      call: async () => ({}),
      listTools: async () => TOOLS,
      callRaw: async (tool): Promise<CallToolResult> => {
        if (expireFirstConnection && n === 1) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'OAUTH_TOKEN_INVALID (401)' }],
          };
        }
        calls.push({ token, tool });
        return { content: [{ type: 'text', text: `Found QML00 via ${tool}` }] };
      },
      close: async () => undefined,
    };
  };

  const api = async <T>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => {
    const res = await app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    const dataDir = mkdtempSync(join(tmpdir(), 'worklyn-server-'));
    workerDir = mkdtempSync(join(tmpdir(), 'worklyn-data-'));
    worker = new LocalWorker(handle.db, {
      enabled: true,
      dataDir: workerDir,
      claudeCommand: FAKE_CLAUDE,
    });
    app = await buildApp({
      db: handle.db,
      localWorker: worker,
      dataDir,
      connectFlow: fakeFlow,
      flowSyncMs: 3_600_000,
    });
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
    // The owner's own Flow connection (a pasted token, as older setups saved it).
    const user = await handle.db
      .selectFrom('users')
      .select(['id', 'organization_id'])
      .executeTakeFirstOrThrow();
    await handle.db
      .insertInto('user_connections')
      .values({
        user_id: user.id,
        organization_id: user.organization_id,
        kind: 'flow',
        url: 'https://flow.example/mcp',
        account: 'me@flow',
        external_id: null,
        secret: new SecretBox(dataDir).seal('personal-flow-token'),
        last_error: null,
        last_sync_at: null,
        updated_at: new Date().toISOString(),
      })
      .execute();
  });

  afterEach(async () => {
    delete process.env.FAKE_CLAUDE_MODE;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('keeps only read tools', () => {
    expect(TOOLS.filter(isReadOnlyFlowTool).map((t) => t.name)).toEqual([
      'flow_search',
      'flow_get_project',
    ]);
    expect(
      isReadOnlyFlowTool({ name: 'flow_mark_alarm_read', annotations: { readOnlyHint: true } }),
    ).toBe(false);
  });

  it('finds masked stand-ins anywhere in a write (D121)', () => {
    expect(
      maskedPlaceholders({
        content: 'a <<phone-0>> b <<phone-0>>',
        rows: [{ note: 'x <<PASSPORT-12>>' }, 7, null],
      }),
    ).toEqual(['<<phone-0>>', '<<PASSPORT-12>>']);
    // Ordinary text with angle brackets is fine.
    expect(maskedPlaceholders({ content: 'confirm "<n>개" · `<<EOF` · a << b' })).toEqual([]);
  });

  it('gives a run read-only Flow as the asker, only while the run is active', async () => {
    process.env.FAKE_CLAUDE_MODE = 'slow';
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Find the Flow task',
      description: 'Look up QML00',
    });
    await waitFor(
      () => api<{ events: ExecutionEvent[] }>('GET', `/api/tasks/${task.id}/events`),
      ({ events }) =>
        events.some((e) => e.event.type === 'message' && e.event.text === 'MCP: flow'),
    );

    // The worker got an endpoint and a run token, not the person's Flow token.
    const configPath = findFile(workerDir, 'mcp.json')!;
    const config = JSON.parse(readFileSync(configPath, 'utf8')) as {
      mcpServers: { flow: { type: string; url: string; headers: { Authorization: string } } };
    };
    const { url, headers } = config.mcpServers.flow;
    expect(config.mcpServers.flow.type).toBe('http');
    expect(url).toMatch(/\/mcp\/flow$/);
    expect(readFileSync(configPath, 'utf8')).not.toContain('personal-flow-token');

    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }),
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['flow_search', 'flow_get_project']);
    const found = await client.callTool({ name: 'flow_search', arguments: { query: 'QML00' } });
    expect(found.content).toEqual([{ type: 'text', text: 'Found QML00 via flow_search' }]);
    const write = await client.callTool({
      name: 'flow_send_chat_message',
      arguments: { text: 'hi' },
    });
    expect(write.isError).toBe(true);
    // Calls went to Flow with the asker's own token.
    expect(calls).toEqual([{ token: 'personal-flow-token', tool: 'flow_search' }]);
    await client.close();

    // Bad tokens are refused; the run's token stops working when the run ends.
    const probe = (authorization: string) =>
      fetch(url, {
        method: 'POST',
        headers: {
          authorization,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
    expect((await probe('Bearer nope.nope')).status).toBe(401);
    await api('POST', `/api/tasks/${task.id}/cancel`);
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'cancelled',
    );
    expect((await probe(headers.Authorization)).status).toBe(401);
  });

  it('lets agents use every Flow tool once the workspace allows it, as the asker, on record (D81, D112, D168)', async () => {
    process.env.FAKE_CLAUDE_MODE = 'slow';
    // One workspace setting next to the Flow connection, not a switch on each agent.
    expect((await api<FlowSettings>('GET', '/api/integrations/flow')).allowChanges).toBe(false);
    const allowed = await api<FlowSettings>('PUT', '/api/integrations/flow/permissions', {
      allowChanges: true,
    });
    expect(allowed.allowChanges).toBe(true);
    const agent = await api<Agent>('POST', '/api/agents', {
      role: 'qa',
      name: 'Flow Assistant',
      instructions: 'Comment on Flow tasks when work is done.',
    });
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'qa',
      agentId: agent.id,
      title: 'Comment on QML00',
      description: 'Say the API is done',
    });
    await waitFor(
      () => api<{ events: ExecutionEvent[] }>('GET', `/api/tasks/${task.id}/events`),
      ({ events }) =>
        events.some((e) => e.event.type === 'message' && e.event.text === 'MCP: flow'),
    );
    const config = JSON.parse(readFileSync(findFile(workerDir, 'mcp.json')!, 'utf8')) as {
      mcpServers: { flow: { url: string; headers: Record<string, string> } };
    };
    const { url, headers } = config.mcpServers.flow;
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }),
    );
    const { tools } = await client.listTools();
    // Every tool Flow provides (D168).
    expect(tools.map((t) => t.name)).toEqual([
      'flow_search',
      'flow_get_project',
      'flow_send_chat_message',
      'flow_update_task',
      'flow_delete_event',
    ]);
    const done = await client.callTool({ name: 'flow_update_task', arguments: { status: 'done' } });
    expect(done.isError).toBeFalsy();
    expect(
      (await client.callTool({ name: 'flow_delete_event', arguments: {} })).isError,
    ).toBeFalsy();
    // Masked stand-ins never reach Flow (D121).
    const sent = calls.length;
    const masked = (await client.callTool({
      name: 'flow_update_task',
      arguments: { content: 'Calls `send_<<passport-0>>` at JS:<<phone-0>>' },
    })) as CallToolResult;
    expect(masked.isError).toBe(true);
    expect(masked.content[0]).toMatchObject({
      text: expect.stringContaining('<<passport-0>>, <<phone-0>>'),
    });
    expect(calls).toHaveLength(sent);
    await client.close();
    // As the asker's own Flow account, and on record.
    expect(calls.slice(-2)).toEqual([
      { token: 'personal-flow-token', tool: 'flow_update_task' },
      { token: 'personal-flow-token', tool: 'flow_delete_event' },
    ]);
    const logged = await handle.db
      .selectFrom('audit_logs')
      .select(['action', 'subject_id', 'data'])
      .where('action', '=', 'flow.agent_write')
      .execute();
    // Every change is on record, deleting included.
    expect(logged).toHaveLength(2);
    expect(logged.every((l) => l.subject_id === task.id)).toBe(true);
    expect(logged.map((l) => (JSON.parse(l.data) as { tool: string }).tool).sort()).toEqual([
      'flow_delete_event',
      'flow_update_task',
    ]);
    await api('POST', `/api/tasks/${task.id}/cancel`);
  });

  it('refreshes the sign-in and retries once when Flow refuses an expired token (D86)', async () => {
    process.env.FAKE_CLAUDE_MODE = 'slow';
    expireFirstConnection = true;
    connections = 0;
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Long Flow job',
      description: 'x',
    });
    await waitFor(
      () => api<{ events: ExecutionEvent[] }>('GET', `/api/tasks/${task.id}/events`),
      ({ events }) =>
        events.some((e) => e.event.type === 'message' && e.event.text === 'MCP: flow'),
    );
    const config = JSON.parse(readFileSync(findFile(workerDir, 'mcp.json')!, 'utf8')) as {
      mcpServers: { flow: { url: string; headers: Record<string, string> } };
    };
    const { url, headers } = config.mcpServers.flow;
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }),
    );
    // The first connection's token is refused; the call still succeeds, on a fresh one.
    const found = await client.callTool({ name: 'flow_search', arguments: { query: 'QML00' } });
    expect(found.isError).toBeFalsy();
    expect(found.content).toEqual([{ type: 'text', text: 'Found QML00 via flow_search' }]);
    expect(connections).toBe(2);
    await client.close();
    expireFirstConnection = false;
    await api('POST', `/api/tasks/${task.id}/cancel`);
  });
});
