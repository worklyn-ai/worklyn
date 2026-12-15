import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CreatedAccessToken, AccessToken } from '@worklyn/shared';
import { createTestApp, setupOwnerSession, type TestApp } from './test-utils.js';

function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-mcp-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

const text = (r: unknown) =>
  (r as CallToolResult).content.map((c) => (c.type === 'text' ? c.text : '')).join('');

describe('Worklyn over MCP for your own AI tools (D146)', () => {
  let t: TestApp;
  let cookie: string;
  let base: string;

  beforeEach(async () => {
    t = await createTestApp();
    cookie = await setupOwnerSession(t.app);
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const address = t.app.server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });
  afterEach(() => t.close());

  const api = async <T>(method: string, url: string, payload?: object, headers = { cookie }) => {
    const res = await t.app.inject({
      method: method as 'GET',
      url,
      headers,
      ...(payload && { payload }),
    });
    return { status: res.statusCode, body: (res.body ? res.json() : null) as T };
  };

  it('lets a token use the MCP tools as its owner, and nothing else', async () => {
    const project = await api<{ id: string }>('POST', '/api/projects', {
      name: 'Demo',
      repoUrl: createRepo(),
    });
    const created = await api<CreatedAccessToken>('POST', '/api/me/tokens', { name: 'Laptop' });
    expect(created.status).toBe(201);
    const token = created.body.token;
    expect(token).toMatch(/^wk_/);
    // Listed without the secret.
    const listed = await api<AccessToken[]>('GET', '/api/me/tokens');
    expect(listed.body).toHaveLength(1);
    expect(JSON.stringify(listed.body)).not.toContain(token);

    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp/worklyn`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThanOrEqual(30);
    // Each one is marked as only reading, or not.
    expect(tools.every((x) => typeof x.annotations?.readOnlyHint === 'boolean')).toBe(true);
    // Shipping, pushing, deleting and settings stay with people.
    expect(
      tools.map((x) => x.name).filter((n) => /ship|push|delete|secret|token|invite/.test(n)),
    ).toEqual([]);
    expect(text(await client.callTool({ name: 'worklyn_list_projects', arguments: {} }))).toContain(
      project.body.id,
    );
    const made = JSON.parse(
      text(
        await client.callTool({
          name: 'worklyn_create_task',
          arguments: { projectId: project.body.id, title: 'Add a footer', description: 'Footer.' },
        }),
      ),
    ) as { id: string; status: string; role: string };
    expect(made).toMatchObject({ status: 'ready', role: 'backend' });
    const got = await client.callTool({ name: 'worklyn_get_task', arguments: { id: made.id } });
    expect(text(got)).toContain('Add a footer');
    // The API's own rules apply: a task not yet done can't be sent back.
    const refused = await client.callTool({
      name: 'worklyn_request_changes',
      arguments: { id: made.id, comment: 'x' },
    });
    expect(refused.isError).toBe(true);

    // The rest of Worklyn, as its owner (D187).
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
      expect(r.isError, `${name}: ${text(r)}`).toBeFalsy();
      return JSON.parse(text(r)) as unknown;
    };
    const pid = project.body.id;
    expect(await call('worklyn_get_project', { projectId: pid })).toMatchObject({ id: pid });
    expect(await call('worklyn_list_team')).toEqual([expect.objectContaining({ role: 'owner' })]);
    expect(JSON.stringify(await call('worklyn_list_team'))).not.toContain('@');
    expect(await call('worklyn_list_agents')).toEqual(
      expect.arrayContaining([expect.objectContaining({ role: 'backend' })]),
    );
    await call('worklyn_list_machines');
    await call('worklyn_get_usage');
    await call('worklyn_list_approvals');
    await call('worklyn_get_inbox', { unreadOnly: true });
    await call('worklyn_mark_inbox_read');
    await call('worklyn_list_automations', { projectId: pid });
    await call('worklyn_list_task_attempts', { id: made.id });
    await call('worklyn_get_task_activity', { id: made.id, last: 5 });
    expect(
      await call('worklyn_list_tasks', { projectId: pid, status: 'ready,queued' }),
    ).toMatchObject({ total: 1 });

    await call('worklyn_add_task_note', { id: made.id, text: 'Check the mobile layout' });
    expect(JSON.stringify(await call('worklyn_list_task_notes', { id: made.id }))).toContain(
      'mobile layout',
    );
    await call('worklyn_add_memory', { projectId: pid, text: 'Use plain CSS', kind: 'convention' });
    expect(await call('worklyn_list_memories', { projectId: pid })).toEqual([
      expect.objectContaining({ text: 'Use plain CSS', kind: 'convention' }),
    ]);
    expect(await call('worklyn_cancel_task', { id: made.id })).toMatchObject({
      status: 'cancelled',
    });

    const goal = (await call('worklyn_create_goal', {
      projectId: pid,
      title: 'A contact page',
      prompt: 'Add a contact page with a form.',
    })) as { id: string };
    expect(await call('worklyn_list_goals', { projectId: pid })).toEqual([
      expect.objectContaining({ id: goal.id, title: 'A contact page' }),
    ]);
    expect(await call('worklyn_get_goal', { id: goal.id })).toMatchObject({
      prompt: 'Add a contact page with a form.',
    });

    const asked = (await call('worklyn_send_chat_message', {
      projectId: pid,
      message: 'What does this project do?',
      wait: 0,
    })) as { conversation: { id: string }; messages: { content: string }[] };
    expect(asked.messages[0]?.content).toBe('What does this project do?');
    expect(await call('worklyn_list_chats', { projectId: pid })).toEqual([
      expect.objectContaining({ id: asked.conversation.id }),
    ]);
    await call('worklyn_get_chat', { id: asked.conversation.id, last: 5 });
    const noProject = (await client.callTool({
      name: 'worklyn_send_chat_message',
      arguments: { message: 'hi' },
    })) as CallToolResult;
    expect(noProject.isError).toBe(true);

    // The rest need work in a certain state; each still reaches a real route of the API.
    const nope = { id: 'nope', runId: 'nope', conversationId: 'nope', messageId: 'nope' };
    for (const [name, args] of [
      ['worklyn_get_task_diff', {}],
      ['worklyn_accept_task', {}],
      ['worklyn_approve_task_plan', {}],
      ['worklyn_retry_task', {}],
      ['worklyn_assign_task', { assigneeId: 'nope' }],
      ['worklyn_approve_goal_plan', {}],
      ['worklyn_replan_goal', { feedback: 'x' }],
      ['worklyn_add_goal_task', { key: 'a-1', title: 'A', description: 'B' }],
      ['worklyn_run_automation', {}],
      ['worklyn_decide_automation_run', { approve: false }],
      ['worklyn_answer_question', { choice: 'Staff' }],
    ] as const) {
      const r = (await client.callTool({
        name,
        arguments: { ...nope, ...args },
      })) as CallToolResult;
      expect(r.isError, name).toBe(true);
      expect(text(r), name).not.toMatch(/Route .* not found/i);
    }
    await client.close();

    // The token is not a key to the rest of the API.
    const bearer = { authorization: `Bearer ${token}` };
    expect((await api('GET', '/api/projects', undefined, bearer as never)).status).toBe(401);
    expect((await api('GET', '/api/me/tokens', undefined, bearer as never)).status).toBe(401);
    // A made-up internal mark doesn't help.
    const forged = { ...bearer, 'x-worklyn-internal': 'guess' };
    expect((await api('GET', '/api/projects', undefined, forged as never)).status).toBe(401);

    // Removed: it stops working.
    expect((await api('DELETE', `/api/me/tokens/${created.body.id}`)).status).toBe(204);
    const gone = await fetch(`${base}/mcp/worklyn`, {
      method: 'POST',
      headers: {
        ...bearer,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(gone.status).toBe(401);
  });
});
