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
    expect(tools.map((x) => x.name)).toEqual([
      'worklyn_list_projects',
      'worklyn_list_tasks',
      'worklyn_get_task',
      'worklyn_create_task',
      'worklyn_request_changes',
    ]);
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
