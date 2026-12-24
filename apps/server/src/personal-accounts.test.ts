import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { CreatedInvite, Me, MyConnections, Project, Task } from '@worklyn/shared';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { commitMessage } from '@worklyn/worker';
import type { FlowClientFactory } from './services/flow-client.js';
import { FlowSync } from './services/flow-sync.js';
import { githubPushConfig, openPullRequestAs } from './services/github.js';
import { SecretBox } from './services/secrets.js';
import { OWNER, sessionCookie } from './test-utils.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake GitHub API: one good token per account. */
const githubFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const auth = new Headers(init?.headers).get('authorization');
  if (url === 'https://api.github.com/user') {
    if (auth === 'Bearer ghp_dara_token_0123456789abcd') return json({ login: 'dara', id: 42 });
    return json({ message: 'Bad credentials' }, 401);
  }
  // A self-hosted GitLab (D80).
  if (url === 'https://git.example.com/api/v4/user') {
    const token = new Headers(init?.headers).get('private-token');
    if (token === 'glpat-dara-0123456789') return json({ username: 'dara.gl', id: 7 });
    return json({ message: '401 Unauthorized' }, 401);
  }
  return json({}, 404);
}) as typeof fetch;

describe('your accounts: GitHub and Flow per person (D66)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let dataDir: string;
  let owner: string;
  let member: string;
  let memberId: string;

  const call = (method: string, url: string, cookie: string, payload?: object) =>
    app.inject({ method: method as 'GET', url, headers: { cookie }, ...(payload && { payload }) });

  beforeEach(async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    dataDir = mkdtempSync(join(tmpdir(), 'worklyn-accounts-'));
    app = await buildApp({ db: handle.db, dataDir, githubFetch });
    owner = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    const invite = (
      await call('POST', '/api/team/invites', owner, { role: 'member' })
    ).json() as CreatedInvite;
    const joined = await app.inject({
      method: 'POST',
      url: `/api/invites/${invite.token}/accept`,
      payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
    });
    member = sessionCookie(joined);
    memberId = (joined.json() as Me).user.id;
  });
  afterEach(async () => {
    await app.close();
    await handle.destroy();
  });

  it('connects and disconnects a personal GitHub account, checked with GitHub', async () => {
    const bad = await call('PUT', '/api/me/connections/git', member, {
      provider: 'github',
      token: 'ghp_wrong_token_0123456789abcd',
    });
    expect(bad.statusCode).toBe(400);

    const ok = await call('PUT', '/api/me/connections/git', member, {
      provider: 'github',
      token: 'ghp_dara_token_0123456789abcd',
    });
    expect((ok.json() as MyConnections).git).toMatchObject({
      connected: true,
      provider: 'github',
      host: 'https://github.com',
      login: 'dara',
    });
    // Only the person themselves sees it: the owner has nothing connected.
    const ownerView = (await call('GET', '/api/me/connections', owner)).json() as MyConnections;
    expect(ownerView.git.connected).toBe(false);

    expect((await call('DELETE', '/api/me/connections/git', member)).statusCode).toBe(204);
    const after = (await call('GET', '/api/me/connections', member)).json() as MyConnections;
    expect(after.git.connected).toBe(false);
  });

  it('connects a self-hosted GitLab with a token, or the computer git login (D80)', async () => {
    const bad = await call('PUT', '/api/me/connections/git', member, {
      provider: 'gitlab',
      url: 'https://git.example.com/',
      token: 'glpat-wrong-0123456789',
    });
    expect(bad.statusCode).toBe(400);
    const gl = await call('PUT', '/api/me/connections/git', member, {
      provider: 'gitlab',
      url: 'https://git.example.com/',
      token: 'glpat-dara-0123456789',
    });
    expect((gl.json() as MyConnections).git).toEqual({
      connected: true,
      provider: 'gitlab',
      host: 'https://git.example.com',
      login: 'dara.gl',
      lastError: null,
    });
    // Gitea needs its address.
    const noUrl = await call('PUT', '/api/me/connections/git', member, {
      provider: 'gitea',
      token: 'abcdef0123456789',
    });
    expect(noUrl.statusCode).toBe(400);

    const local = await call('PUT', '/api/me/connections/git', member, { provider: 'local' });
    expect((local.json() as MyConnections).git).toMatchObject({
      connected: true,
      provider: 'local',
      host: null,
    });
  });

  it('lets members open pull requests, but asks them to connect GitHub first on GitHub repos', async () => {
    const project = (
      await call('POST', '/api/projects', owner, {
        name: 'Shop',
        repoUrl: 'https://github.com/acme/shop.git',
        pushPolicy: 'ask',
      })
    ).json() as Project;
    const goal = await call('POST', '/api/goals', member, {
      projectId: project.id,
      title: 'Greeting',
      prompt: 'x',
    });
    const goalId = (goal.json() as { id: string }).id;
    await handle.db
      .updateTable('goals')
      .set({ status: 'completed' })
      .where('id', '=', goalId)
      .execute();

    const res = await call('POST', `/api/goals/${goalId}/pull-request`, member);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'git_not_connected' });

    // With "my computer's git" but no worker of theirs online, they're told to start it.
    await call('PUT', '/api/me/connections/git', member, { provider: 'local' });
    const offline = await call('POST', `/api/goals/${goalId}/pull-request`, member);
    expect(offline.statusCode).toBe(409);
    expect(offline.json()).toMatchObject({ error: 'worker_offline' });
  });

  it('creates each task in Flow with the Flow account of whoever asked for it', async () => {
    const project = (
      await call('POST', '/api/projects', owner, {
        name: 'Shop',
        repoUrl: 'https://example.com/shop.git',
        flowProjectId: '4242001',
      })
    ).json() as Project;
    const task = (body: object, cookie: string) =>
      call('POST', '/api/tasks', cookie, { projectId: project.id, role: 'backend', ...body });
    const mine = (await task({ title: 'Mine', description: 'by Dara' }, member)).json() as Task;
    const theirs = (await task({ title: 'Theirs', description: 'by owner' }, owner)).json() as Task;

    // Workspace connection (owner) and Dara's own, as pasted tokens.
    const box = new SecretBox(dataDir);
    const now = new Date().toISOString();
    const orgId = ((await call('GET', '/api/auth/me', owner)).json() as Me).organization.id;
    await handle.db
      .insertInto('integrations')
      .values({
        organization_id: orgId,
        kind: 'flow',
        url: 'https://flow.example/mcp',
        secret: box.seal('workspace-token'),
        account: 'Owner',
        last_error: null,
        last_sync_at: null,
        updated_at: now,
      })
      .execute();
    await handle.db
      .insertInto('user_connections')
      .values({
        user_id: memberId,
        organization_id: orgId,
        kind: 'flow',
        url: 'https://flow.example/mcp',
        account: 'Dara',
        external_id: null,
        secret: box.seal('dara-token'),
        last_error: null,
        last_sync_at: null,
        updated_at: now,
      })
      .execute();

    const createdWith = new Map<string, string>();
    let n = 0;
    const fake: FlowClientFactory = async (_url, token) => ({
      call: async (tool, args) => {
        if (tool === 'flow_create_tasks') {
          const list = (args.tasks as { tempId: string; title: string }[]).map((t) => {
            createdWith.set(t.title, token);
            return { tempId: t.tempId, taskId: `T${++n}`, postId: `P${n}` };
          });
          return { applied: true, created: list };
        }
        return {};
      },
      close: async () => undefined,
    });
    await new FlowSync(handle.db, box, fake, 60_000).syncAll();

    expect(createdWith.get('Mine')).toBe('dara-token');
    expect(createdWith.get('Theirs')).toBe('workspace-token');
    const rows = await handle.db
      .selectFrom('tasks')
      .select(['id', 'flow_via', 'flow_task_id'])
      .where('id', 'in', [mine.id, theirs.id])
      .execute();
    expect(rows.find((r) => r.id === mine.id)).toMatchObject({ flow_via: memberId });
    expect(rows.find((r) => r.id === theirs.id)).toMatchObject({ flow_via: null });
  });
});

describe('GitHub helpers', () => {
  it('opens a PR as the token owner, finds an existing one, or falls back to a link', async () => {
    const calls: string[] = [];
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (init?.method === 'POST' && url.includes('/acme/new/')) {
        return json({ html_url: 'https://github.com/acme/new/pull/1' }, 201);
      }
      if (init?.method === 'POST' && url.includes('/acme/dup/')) return json({}, 422);
      if (url.includes('/acme/dup/pulls?'))
        return json([{ html_url: 'https://github.com/acme/dup/pull/9' }]);
      return json({}, 500);
    }) as typeof fetch;
    const req = { base: 'develop', head: 'worklyn/goal-1', title: 'T', body: 'B' };
    expect(await openPullRequestAs('t', { slug: 'acme/new', ...req }, fetchFn)).toEqual({
      url: 'https://github.com/acme/new/pull/1',
      via: 'gh',
    });
    expect((await openPullRequestAs('t', { slug: 'acme/dup', ...req }, fetchFn)).url).toBe(
      'https://github.com/acme/dup/pull/9',
    );
    expect((await openPullRequestAs('t', { slug: 'acme/err', ...req }, fetchFn)).via).toBe('link');
  });

  it('authenticates a push only for github.com, through config', () => {
    const [[key, value]] = githubPushConfig('ghp_x') as [[string, string]];
    expect(key).toBe('http.https://github.com/.extraheader');
    expect(value).toBe(
      `AUTHORIZATION: basic ${Buffer.from('x-access-token:ghp_x').toString('base64')}`,
    );
  });

  it('credits the person who asked for the work in agent commits', () => {
    const base = { title: 'Add export', taskId: 't1', attempt: 2 };
    expect(commitMessage({ ...base, requestedBy: null })).toBe(
      'Add export\n\nWorklyn task t1, attempt 2',
    );
    expect(
      commitMessage({
        ...base,
        requestedBy: { name: 'Dara\n', email: '42+dara@users.noreply.github.com' },
      }),
    ).toContain('Co-authored-by: Dara <42+dara@users.noreply.github.com>');
    // Someone else continues it (D213): both are credited, in one block git can read.
    expect(
      commitMessage({
        ...base,
        requestedBy: { name: 'Dara', email: 'dara@example.com' },
        handledBy: { name: 'Vanna', email: 'vanna@example.com' },
      }),
    ).toContain(
      'Co-authored-by: Dara <dara@example.com>\nCo-authored-by: Vanna <vanna@example.com>',
    );
  });
});
