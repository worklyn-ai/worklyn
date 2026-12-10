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
import type {
  Automation,
  Connector,
  CreatedInvite,
  Inbox,
  ExecutionEvent,
  MyConnections,
  Task,
} from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { isReadOnlyTool } from './services/connectors.js';
import type { FlowClient } from './services/flow-client.js';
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
  { name: 'list_issues', inputSchema: { type: 'object' } },
  { name: 'getIssue', inputSchema: { type: 'object' } },
  { name: 'create_comment', inputSchema: { type: 'object' } },
  { name: 'save_issue', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'delete_issue', inputSchema: { type: 'object' } },
];

describe('connectors (D92)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;
  let workerDir: string;
  const calls: { url: string; token: string; tool: string }[] = [];
  let refuse = false;
  let issues: { key: string; title: string }[] = [];

  const fakeMcp = async (url: string, token: string): Promise<FlowClient> => {
    if (refuse) throw new Error('401 Unauthorized');
    return {
      call: async () => ({}),
      listTools: async () => TOOLS,
      callRaw: async (tool): Promise<CallToolResult> => {
        calls.push({ url, token, tool });
        // Listing returns real items, for flows (D116).
        if (tool === 'list_issues') {
          return { content: [{ type: 'text', text: JSON.stringify({ issues }) }] };
        }
        return { content: [{ type: 'text', text: `ok ${tool}` }] };
      },
      close: async () => undefined,
    };
  };

  const call = (
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    payload?: object,
  ) => app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const res = await call(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };

  beforeEach(async () => {
    calls.length = 0;
    refuse = false;
    issues = [{ key: 'ENG-1', title: 'Old issue' }];
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    workerDir = mkdtempSync(join(tmpdir(), 'worklyn-data-'));
    worker = new LocalWorker(handle.db, {
      enabled: true,
      dataDir: workerDir,
      claudeCommand: FAKE_CLAUDE,
    });
    app = await buildApp({
      db: handle.db,
      localWorker: worker,
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-server-')),
      connectFlow: fakeMcp,
      flowSyncMs: 3_600_000,
      automationPushPollMs: 300,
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
  });

  afterEach(async () => {
    delete process.env.FAKE_CLAUDE_MODE;
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('tells read tools from changes, by hint first, then by name', () => {
    expect(TOOLS.filter(isReadOnlyTool).map((t) => t.name)).toEqual([
      'list_issues',
      'getIssue',
      'save_issue',
    ]);
    expect(isReadOnlyTool({ name: 'linear_search_docs' })).toBe(true);
    expect(isReadOnlyTool({ name: 'resolve_issue' })).toBe(false);
  });

  it('connects with a token, checks it, and lets only owners manage connectors', async () => {
    const linear = await api<Connector>('POST', '/api/connectors', {
      catalogId: 'linear',
      url: 'https://mcp.linear.app/mcp',
      auth: 'token',
      token: 'lin_api_secret_123',
    });
    expect(linear).toMatchObject({
      key: 'linear',
      name: 'Linear',
      enabled: true,
      write: false,
      toolCount: 5,
    });
    // The token is stored encrypted and never sent back.
    expect(JSON.stringify(await api('GET', '/api/connectors'))).not.toContain('lin_api_secret');
    const row = await handle.db.selectFrom('connectors').select('secret').executeTakeFirst();
    expect(row?.secret).not.toContain('lin_api_secret');

    // A custom server needs a name; keys stay unique.
    const custom = await call('POST', '/api/connectors', {
      catalogId: 'custom',
      url: 'https://mcp.example.com/mcp',
      auth: 'none',
    });
    expect(custom.statusCode).toBe(400);
    const internal = await api<Connector>('POST', '/api/connectors', {
      catalogId: 'custom',
      name: 'Linear',
      url: 'https://mcp.example.com/mcp',
      auth: 'none',
    });
    expect(internal.key).toBe('linear-2');

    // A connection that fails is not saved.
    refuse = true;
    const bad = await call('POST', '/api/connectors', {
      catalogId: 'sentry',
      url: 'https://mcp.sentry.dev/mcp',
      auth: 'token',
      token: 'wrong-token-123',
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ error: 'connection_failed' });
    expect(await api<Connector[]>('GET', '/api/connectors')).toHaveLength(2);

    // Members see what agents can use, but can't change it.
    const invite = await api<CreatedInvite>('POST', '/api/team/invites', { role: 'member' });
    const member = sessionCookie(
      await app.inject({
        method: 'POST',
        url: `/api/invites/${invite.token}/accept`,
        payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
      }),
    );
    const asMember = (method: 'GET' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
      app.inject({ method, url, headers: { cookie: member }, ...(payload && { payload }) });
    expect((await asMember('GET', '/api/connectors')).json()).toHaveLength(2);
    expect(
      (await asMember('PATCH', `/api/connectors/${linear.id}`, { write: true })).statusCode,
    ).toBe(403);
    expect((await asMember('DELETE', `/api/connectors/${linear.id}`)).statusCode).toBe(403);

    expect((await call('DELETE', `/api/connectors/${internal.id}`)).statusCode).toBe(204);
    expect(await api<Connector[]>('GET', '/api/connectors')).toHaveLength(1);
  });

  it('serves connectors to a run through Worklyn: read-only unless allowed, then every tool (D168)', async () => {
    const linear = await api<Connector>('POST', '/api/connectors', {
      catalogId: 'linear',
      url: 'https://mcp.linear.app/mcp',
      auth: 'token',
      token: 'lin_api_secret_123',
    });
    // An owner allows changes for this connector.
    await api('PATCH', `/api/connectors/${linear.id}`, { write: true });
    const off = await api<Connector>('POST', '/api/connectors', {
      catalogId: 'context7',
      url: 'https://mcp.context7.com/mcp',
      auth: 'none',
    });
    await api('PATCH', `/api/connectors/${off.id}`, { enabled: false });

    process.env.FAKE_CLAUDE_MODE = 'slow';
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Fix ENG-42',
      description: 'Read the Linear issue and fix it',
    });
    await waitFor(
      () => api<{ events: ExecutionEvent[] }>('GET', `/api/tasks/${task.id}/events`),
      ({ events }) =>
        events.some((e) => e.event.type === 'message' && e.event.text === 'MCP: linear'),
    );

    // The worker got an endpoint and a run token, never the Linear token.
    const configPath = findFile(workerDir, 'mcp.json')!;
    const text = readFileSync(configPath, 'utf8');
    expect(text).not.toContain('lin_api_secret');
    const { url, headers } = (
      JSON.parse(text) as {
        mcpServers: { linear: { url: string; headers: Record<string, string> } };
      }
    ).mcpServers.linear;
    expect(url).toContain(`/mcp/connectors/${linear.id}`);

    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }),
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      'list_issues',
      'getIssue',
      'create_comment',
      'save_issue',
      'delete_issue',
    ]);
    const comment = await client.callTool({ name: 'create_comment', arguments: { body: 'Fixed' } });
    expect(comment.content).toEqual([{ type: 'text', text: 'ok create_comment' }]);
    // With changes allowed, every tool the service provides, deleting included (D168).
    const del = await client.callTool({ name: 'delete_issue', arguments: {} });
    expect(del.isError).toBeFalsy();
    expect(calls).toEqual([
      { url: 'https://mcp.linear.app/mcp', token: 'lin_api_secret_123', tool: 'create_comment' },
      { url: 'https://mcp.linear.app/mcp', token: 'lin_api_secret_123', tool: 'delete_issue' },
    ]);
    await client.close();

    // Changes are on record.
    const audit = await handle.db
      .selectFrom('audit_logs')
      .select('action')
      .where('action', '=', 'connector.agent_write')
      .execute();
    expect(audit).toHaveLength(2);

    // The run's token stops working when the run ends.
    await api('POST', `/api/tasks/${task.id}/cancel`);
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'cancelled',
    );
    const probe = await fetch(url, {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(probe.status).toBe(401);
  });

  it("uses your own account in a service for your own work, else the team's (D113)", async () => {
    const linear = await api<Connector>('POST', '/api/connectors', {
      catalogId: 'linear',
      url: 'https://mcp.linear.app/mcp',
      auth: 'token',
      token: 'lin_team_token',
    });
    // Nothing of yours yet: the team account is used.
    let mine = await api<MyConnections>('GET', '/api/me/connections');
    expect(mine.services).toEqual([
      { id: linear.id, catalogId: 'linear', name: linear.name, auth: 'token', mine: null },
    ]);
    // A bad token is refused before it is kept.
    refuse = true;
    expect(
      (await call('PUT', `/api/me/services/${linear.id}/token`, { token: 'lin_wrong_token' }))
        .statusCode,
    ).toBe(400);
    refuse = false;
    expect(
      (await call('PUT', `/api/me/services/${linear.id}/token`, { token: 'lin_my_own_token' }))
        .statusCode,
    ).toBe(204);
    mine = await api<MyConnections>('GET', '/api/me/connections');
    expect(mine.services[0]!.mine).toMatchObject({ account: null, lastError: null });
    // Stored encrypted.
    const stored = await handle.db.selectFrom('connector_accounts').select('secret').execute();
    expect(stored[0]!.secret).not.toContain('lin_my_own_token');

    // Work you ask for uses your account.
    process.env.FAKE_CLAUDE_MODE = 'slow';
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'backend',
      title: 'Read ENG-1',
      description: 'Look it up',
    });
    await waitFor(
      () => api<{ events: ExecutionEvent[] }>('GET', `/api/tasks/${task.id}/events`),
      ({ events }) =>
        events.some((e) => e.event.type === 'message' && e.event.text === 'MCP: linear'),
    );
    const { url, headers } = (
      JSON.parse(readFileSync(findFile(workerDir, 'mcp.json')!, 'utf8')) as {
        mcpServers: { linear: { url: string; headers: Record<string, string> } };
      }
    ).mcpServers.linear;
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }),
    );
    await client.callTool({ name: 'list_issues', arguments: {} });
    await client.close();
    expect(calls.at(-1)).toMatchObject({ token: 'lin_my_own_token', tool: 'list_issues' });
    await api('POST', `/api/tasks/${task.id}/cancel`);

    // Disconnected: back to the team's account.
    expect((await call('DELETE', `/api/me/services/${linear.id}`)).statusCode).toBe(204);
    mine = await api<MyConnections>('GET', '/api/me/connections');
    expect(mine.services[0]!.mine).toBeNull();
    const logged = await handle.db
      .selectFrom('audit_logs')
      .select('action')
      .where('action', 'like', 'account.service_%')
      .execute();
    expect(logged.map((l) => l.action)).toEqual([
      'account.service_connected',
      'account.service_disconnected',
    ]);
  });

  it('calls a service tool in a flow: reading always, changes only where allowed (D116)', async () => {
    const linear = await api<Connector>('POST', '/api/connectors', {
      catalogId: 'linear',
      url: 'https://mcp.linear.app/mcp',
      auth: 'token',
      token: 'lin_team_token',
    });
    // The builder lists what a flow may call: no deletes, and changes only once allowed.
    const tools = await api<{ name: string; readOnly: boolean }[]>(
      'GET',
      `/api/connectors/${linear.id}/tools`,
    );
    expect(tools.every((t) => t.readOnly)).toBe(true);
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['list_issues', 'getIssue']));
    expect(tools.map((t) => t.name)).not.toContain('delete_issue');
    expect(tools.map((t) => t.name)).not.toContain('create_comment');

    const auto = await api<Automation>('POST', '/api/automations', {
      projectId,
      name: 'Comment in Linear',
      schedule: null,
      action: { kind: 'none' },
      flow: [
        { id: 's1', kind: 'tool', serviceId: linear.id, tool: 'list_issues', args: { first: '5' } },
        {
          id: 's2',
          kind: 'tool',
          serviceId: linear.id,
          tool: 'create_comment',
          args: { body: 'Seen: {{steps.s1.status}}' },
        },
      ],
    });
    const runAndWait = async () => {
      await api('POST', `/api/automations/${auto.id}/run`);
      return waitFor(
        () =>
          api<Automation[]>('GET', '/api/automations').then((l) =>
            l.find((a) => a.id === auto.id)!,
          ),
        (a) => a.runs.length > 0 && a.runs[0]!.status !== 'running',
      );
    };
    // Changes not allowed yet: it stops at the comment.
    const first = await runAndWait();
    expect(first.runs[0]).toMatchObject({ status: 'failed' });
    expect(first.runs[0]!.note).toContain('Changes in Linear are not allowed');
    expect(calls.map((c) => c.tool)).toEqual(['list_issues']);

    await api('PATCH', `/api/connectors/${linear.id}`, { write: true });
    calls.length = 0;
    const second = await waitFor(
      async () => {
        await call('POST', `/api/automations/${auto.id}/run`);
        return api<Automation[]>('GET', '/api/automations').then((l) =>
          l.find((a) => a.id === auto.id)!,
        );
      },
      (a) => a.runs[0]?.status === 'done',
    );
    expect(second.runs[0]!.note).toBe('The flow finished');
    expect(calls.map((c) => c.tool)).toEqual(['list_issues', 'create_comment']);
  });

  it('starts once for each new item in a service (D116)', async () => {
    const linear = await api<Connector>('POST', '/api/connectors', {
      catalogId: 'linear',
      url: 'https://mcp.linear.app/mcp',
      auth: 'token',
      token: 'lin_team_token',
    });
    const auto = await api<Automation>('POST', '/api/automations', {
      projectId,
      name: 'New Linear issues',
      schedule: null,
      event: { kind: 'service_item', serviceId: linear.id, tool: 'list_issues', args: {} },
      action: { kind: 'none' },
      flow: [
        { id: 's1', kind: 'notify', title: 'New: {{trigger.item.key}} {{trigger.item.title}}' },
      ],
    });
    // The first look only remembers what is there.
    await waitFor(
      () =>
        handle.db
          .selectFrom('automations')
          .select('event_state')
          .where('id', '=', auto.id)
          .executeTakeFirstOrThrow(),
      (r) => !!r.event_state,
    );
    issues = [...issues, { key: 'ENG-2', title: 'Export to CSV' }];
    const done = await waitFor(
      () =>
        api<Automation[]>('GET', '/api/automations').then((l) => l.find((a) => a.id === auto.id)!),
      (a) => a.runs[0]?.status === 'done',
    );
    expect(done.runs[0]).toMatchObject({ trigger: 'event', event: 'New in Linear: ENG-2' });
    const inbox = await api<Inbox>('GET', '/api/inbox');
    expect(inbox.items.map((i) => i.title)).toContain('New: ENG-2 Export to CSV');
    // Each item only once.
    await new Promise((r) => setTimeout(r, 1000));
    const later = await api<Automation[]>('GET', '/api/automations');
    expect(later.find((a) => a.id === auto.id)!.runs).toHaveLength(1);
  });
});
