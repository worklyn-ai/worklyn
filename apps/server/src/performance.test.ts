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
  }, 120_000);

  afterAll(() => t.close());

  /** Median of a few runs, after one warm-up. */
  const time = async (url: string) => {
    const once = async () => {
      const start = performance.now();
      const res = await t.app.inject({ method: 'GET', url, headers: { cookie } });
      expect(res.statusCode).toBe(200);
      return performance.now() - start;
    };
    await once();
    const runs = [];
    for (let i = 0; i < 5; i += 1) runs.push(await once());
    runs.sort((a, b) => a - b);
    timings[url] = Math.round(runs[2]!);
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

  it('opens a task and its log within budget', async () => {
    expect(await time(`/api/tasks/${sampleTask}`)).toBeLessThan(BUDGET_MS);
    expect(await time(`/api/tasks/${sampleTask}/events`)).toBeLessThan(BUDGET_MS);
    console.log('Timings (ms):', timings);
  });
});
