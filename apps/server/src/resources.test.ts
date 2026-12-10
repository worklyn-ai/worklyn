import { afterEach, describe, expect, it } from 'vitest';
import { agentSchema, projectSchema } from '@worklyn/shared';
import { createTestApp, setupOwnerSession, type TestApp } from './test-utils.js';

let t: TestApp;
afterEach(async () => t?.close());

const PROJECT = { name: 'Web shop', repoUrl: 'git@github.com:acme/shop.git' };

describe('projects API', () => {
  it('supports create, list, get, update and delete', async () => {
    t = await createTestApp();
    const cookie = await setupOwnerSession(t.app);
    const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
      t.app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });

    const created = await req('POST', '/api/projects', PROJECT);
    expect(created.statusCode).toBe(201);
    const project = projectSchema.parse(created.json());
    expect(project).toMatchObject({
      defaultBranch: 'main',
      pushPolicy: 'ask',
      flowProjectId: null,
      harness: { enabled: false, mcpServers: [] },
    });

    expect((await req('GET', '/api/projects')).json()).toHaveLength(1);

    // Turning the harness on keeps the other fields; MCP names are de-duplicated.
    const withHarness = await req('PATCH', `/api/projects/${project.id}`, {
      harness: { enabled: true, mcpServers: ['docs', 'docs', 'jira'] },
    });
    expect(withHarness.json()).toMatchObject({
      harness: { enabled: true, mcpServers: ['docs', 'jira'] },
      pushPolicy: 'ask',
    });
    const badMcp = await req('PATCH', `/api/projects/${project.id}`, {
      harness: { enabled: true, mcpServers: ['rm -rf'] },
    });
    expect(badMcp.statusCode).toBe(400);

    const updated = await req('PATCH', `/api/projects/${project.id}`, { pushPolicy: 'never' });
    expect(updated.json()).toMatchObject({
      pushPolicy: 'never',
      harness: { enabled: true, mcpServers: ['docs', 'jira'] },
      defaultBranch: 'main',
      name: PROJECT.name,
    });

    expect((await req('DELETE', `/api/projects/${project.id}`)).statusCode).toBe(204);
    expect((await req('GET', `/api/projects/${project.id}`)).statusCode).toBe(404);
  });

  it('rejects duplicate names and invalid URLs', async () => {
    t = await createTestApp();
    const cookie = await setupOwnerSession(t.app);
    const post = (payload: object) =>
      t.app.inject({ method: 'POST', url: '/api/projects', headers: { cookie }, payload });

    expect((await post(PROJECT)).statusCode).toBe(201);
    expect((await post(PROJECT)).statusCode).toBe(409);
    expect((await post({ name: 'Other', repoUrl: 'not a url' })).statusCode).toBe(400);
  });

  it('records an audit log entry', async () => {
    t = await createTestApp();
    const cookie = await setupOwnerSession(t.app);
    await t.app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie },
      payload: PROJECT,
    });
    const actions = await t.handle.db.selectFrom('audit_logs').select('action').execute();
    expect(actions.map((a) => a.action)).toContain('project.created');
  });
});

describe('agents API', () => {
  it('lists the 5 roles in order and updates one, audited', async () => {
    t = await createTestApp();
    const cookie = await setupOwnerSession(t.app);
    const list = (
      await t.app.inject({ url: '/api/agents', headers: { cookie } })
    ).json() as unknown[];
    const agents = list.map((a) => agentSchema.parse(a));
    expect(agents.map((a) => a.role)).toEqual([
      'manager',
      'architect',
      'backend',
      'frontend',
      'qa',
    ]);

    const qa = agents[4]!;
    const res = await t.app.inject({
      method: 'PATCH',
      url: `/api/agents/${qa.id}`,
      headers: { cookie },
      payload: { allowedTools: ['Read', 'Bash(npm test:*)'], maxTurns: 25 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ allowedTools: ['Read', 'Bash(npm test:*)'], maxTurns: 25 });

    const log = await t.handle.db
      .selectFrom('audit_logs')
      .select(['action', 'data'])
      .where('action', '=', 'agent.updated')
      .executeTakeFirstOrThrow();
    expect(JSON.parse(log.data).allowedTools).toEqual(['Read', 'Bash(npm test:*)']);
  });

  it('rejects invalid updates', async () => {
    t = await createTestApp();
    const cookie = await setupOwnerSession(t.app);
    const [first] = (await t.app.inject({ url: '/api/agents', headers: { cookie } })).json() as {
      id: string;
    }[];
    const res = await t.app.inject({
      method: 'PATCH',
      url: `/api/agents/${first!.id}`,
      headers: { cookie },
      payload: { maxTurns: 0 },
    });
    expect(res.statusCode).toBe(400);
  });
});
