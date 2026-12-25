import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, setupOwnerSession, type TestApp } from './test-utils.js';

/**
 * Performance budgets (D157): with a busy workspace's worth of data, the pages people open
 * most must stay fast. Budgets are generous (a slow laptop passes); a query that scans
 * everything fails them by a wide margin.
 */
const TASKS = 3000;
const REQUESTS = 2000;
const BUDGET_MS = 250;

function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-perf-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

describe('performance budgets (D157)', () => {
  let t: TestApp;
  let cookie: string;
  let client: string;
  let member: string;
  let business: string;
  let sampleTask = '';
  const timings: Record<string, number> = {};

  beforeAll(async () => {
    t = await createTestApp();
    cookie = await setupOwnerSession(t.app);
    const project = await t.app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie },
      payload: { name: 'Big', repoUrl: createRepo() },
    });
    const projectId = project.json<{ id: string }>().id;
    const org = await t.handle.db
      .selectFrom('organizations')
      .select('id')
      .executeTakeFirstOrThrow();
    const user = await t.handle.db.selectFrom('users').select('id').executeTakeFirstOrThrow();
    const statuses = ['accepted', 'merged', 'review', 'failed', 'cancelled', 'accepted'];
    const base = Date.parse('2026-01-01T00:00:00Z');
    const tasks = [];
    const executions = [];
    const events = [];
    for (let i = 0; i < TASKS; i += 1) {
      const id = `task-${String(i).padStart(5, '0')}`;
      const at = new Date(base + i * 60_000).toISOString();
      tasks.push({
        id,
        organization_id: org.id,
        project_id: projectId,
        role: 'backend',
        title: `Task number ${i}`,
        description: `Do thing ${i}`.repeat(5),
        status: statuses[i % statuses.length]!,
        branch: `worklyn/task-${i}`,
        created_by: user.id,
        created_at: at,
        updated_at: at,
        goal_id: null,
        kind: 'work' as const,
        task_key: null,
        depends_on: '[]',
        acceptance_criteria: '[]',
        flow_task_id: null,
        flow_post_id: null,
        flow_status: null,
        flow_error: null,
        flow_commented_attempt: null,
        attachments: null,
        automation_id: null,
      });
      for (const attempt of [1, 2]) {
        const eid = `${id}-e${attempt}`;
        executions.push({
          id: eid,
          organization_id: org.id,
          task_id: id,
          attempt,
          status: 'succeeded',
          worker_id: null,
          lease_expires_at: null,
          started_at: at,
          ended_at: at,
          exit_reason: null,
          summary: 'Did the work. '.repeat(20),
          cost_usd: '0.05',
          tokens_in: 1000,
          tokens_out: 500,
          head_sha: null,
          changes: JSON.stringify([{ path: 'a.ts', additions: 3, deletions: 1 }]),
          agent_state: 'idle',
          created_at: at,
          feedback: null,
          sync_branch: null,
          wait_reason: null,
          pinned_user_id: null,
          engine: 'claude',
          model: null,
        });
        for (let seq = 1; seq <= 5; seq += 1) {
          events.push({
            execution_id: eid,
            seq,
            event: JSON.stringify({ type: 'log', level: 'info', text: `step ${seq}` }),
            created_at: at,
          });
        }
      }
    }
    const db = t.handle.db;
    for (let i = 0; i < tasks.length; i += 200) {
      await db
        .insertInto('tasks')
        .values(tasks.slice(i, i + 200))
        .execute();
    }
    for (let i = 0; i < executions.length; i += 200) {
      await db
        .insertInto('executions')
        .values(executions.slice(i, i + 200))
        .execute();
    }
    for (let i = 0; i < events.length; i += 500) {
      await db
        .insertInto('execution_events')
        .values(events.slice(i, i + 500))
        .execute();
    }
    sampleTask = 'task-01500';
    // Requests of twenty clients and the team (D218, D224), each with a conversation.
    const clients = Array.from({ length: 20 }, (_, i) => ({
      id: `client-${i}`,
      organization_id: org.id,
      name: `Company ${i}`,
      created_at: new Date(base).toISOString(),
    }));
    await db.insertInto('clients').values(clients).execute();
    const requests = [];
    const said = [];
    for (let i = 0; i < REQUESTS; i += 1) {
      const at = new Date(base + i * 60_000).toISOString();
      requests.push({
        id: `request-${i}`,
        organization_id: org.id,
        project_id: projectId,
        client_id: i % 3 ? `client-${i % 20}` : null,
        number: i + 1,
        kind: 'feature',
        title: `Need number ${i}`,
        why: 'Because '.repeat(20),
        done_when: '["It works"]',
        due: null,
        size: 'M',
        dev_notes: '{}',
        status: ['review', 'done', 'building', 'try'][i % 4]!,
        conversation_id: null,
        created_by: user.id,
        // Some of the clients' wait for Business, unseen by members (D230).
        with_business: i % 3 && i % 8 === 0 ? 1 : 0,
        created_at: at,
        updated_at: at,
      });
      for (let n = 0; n < 10; n += 1) {
        said.push({
          id: `said-${i}-${n}`,
          request_id: `request-${i}`,
          kind: 'said',
          actor_id: user.id,
          text: 'Hello',
          internal: n % 2,
          created_at: at,
        });
      }
    }
    for (let i = 0; i < REQUESTS; i += 100) {
      await db
        .insertInto('requests')
        .values(requests.slice(i, i + 100))
        .execute();
    }
    for (let i = 0; i < said.length; i += 500) {
      await db
        .insertInto('request_events')
        .values(said.slice(i, i + 500))
        .execute();
    }
    const join = async (name: string, invite: object) => {
      const invited = await t.app.inject({
        method: 'POST',
        url: '/api/team/invites',
        headers: { cookie },
        payload: { projectIds: [projectId], ...invite },
      });
      const joined = await t.app.inject({
        method: 'POST',
        url: `/api/invites/${invited.json<{ token: string }>().token}/accept`,
        payload: { name, email: `${name}@example.com`, password: 'a long password' },
      });
      return joined.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    };
    client = await join('client', { role: 'client', client: 'Company 1' });
    member = await join('member', { role: 'member' });
    business = await join('business', { role: 'business' });
  }, 120_000);

  afterAll(() => t.close());

  /** Median of a few runs, after one warm-up. */
  const time = async (url: string, as = cookie) => {
    const once = async () => {
      const start = performance.now();
      const res = await t.app.inject({ method: 'GET', url, headers: { cookie: as } });
      expect(res.statusCode).toBe(200);
      return performance.now() - start;
    };
    await once();
    const runs = [];
    for (let i = 0; i < 5; i += 1) runs.push(await once());
    runs.sort((a, b) => a - b);
    const who = { [client]: 'client ', [member]: 'member ', [business]: 'business ' }[as] ?? '';
    timings[who + url] = Math.round(runs[2]!);
    return runs[2]!;
  };

  it.each([
    '/api/tasks/page?limit=20&offset=0',
    '/api/tasks/page?limit=20&offset=0&status=review',
    '/api/tasks/page?limit=20&offset=1000&q=number',
    '/api/approvals',
    '/api/projects',
    '/api/goals',
    '/api/workers',
  ])('%s stays within budget', async (url) => {
    expect(await time(url)).toBeLessThan(BUDGET_MS);
  });

  it('really has the data (the timings mean something)', async () => {
    const page = await t.app.inject({
      method: 'GET',
      url: '/api/tasks/page?limit=20&offset=0',
      headers: { cookie },
    });
    expect(page.json<{ total: number; items: unknown[] }>()).toMatchObject({ total: TASKS });
    expect(page.json<{ items: unknown[] }>().items).toHaveLength(20);
    const approvals = await t.app.inject({
      method: 'GET',
      url: '/api/approvals',
      headers: { cookie },
    });
    expect(approvals.json<unknown[]>().length).toBeGreaterThan(100);
  });

  it('lists and opens requests within budget, for the team and for a client', async () => {
    for (const as of [cookie, member, business, client]) {
      expect(await time('/api/requests', as)).toBeLessThan(BUDGET_MS);
      expect(await time('/api/requests/request-1', as)).toBeLessThan(BUDGET_MS);
    }
    const seen = await t.app.inject({
      method: 'GET',
      url: '/api/requests',
      headers: { cookie: client },
    });
    const theirs = seen.json<{ client: string }[]>();
    expect(theirs.length).toBeGreaterThan(50);
    expect(new Set(theirs.map((r) => r.client))).toEqual(new Set(['Company 1']));
  });

  it('keeps what Business checks first out of a member’s list', async () => {
    const checking = async (as: string) =>
      (await t.app.inject({ method: 'GET', url: '/api/requests', headers: { cookie: as } }))
        .json<{ checking: boolean }[]>()
        .filter((r) => r.checking).length;
    expect(await checking(business)).toBeGreaterThan(20);
    expect(await checking(member)).toBe(0);
  });

  it('opens a task and its log within budget', async () => {
    expect(await time(`/api/tasks/${sampleTask}`)).toBeLessThan(BUDGET_MS);
    expect(await time(`/api/tasks/${sampleTask}/events`)).toBeLessThan(BUDGET_MS);
    console.log('Timings (ms):', timings);
  });
});
