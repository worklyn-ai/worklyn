import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type {
  ExecutionEvent,
  HarnessAgentsResponse,
  ProjectAgent,
  Task,
  Worker,
} from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { combineInstructions, parseAgentFile, suggestRole } from './services/harness-agents.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

const QA_AGENT = `---
name: qa-engineer
description: "Designs and runs unit, integration and E2E tests."
tools: Read, Grep, Bash
model: sonnet
---

You are the QA engineer. Write tests first.
`;

const DOCS_AGENT = `---
name: docs-writer
description: >
  Writes human-readable documents
  such as runbooks.
tools:
  - Read
  - Write
---
Write clear docs.
`;

function createRepoWithAgents(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-harness-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  mkdirSync(join(dir, '.claude', 'agents'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'agents', 'qa-engineer.md'), QA_AGENT);
  writeFileSync(join(dir, '.claude', 'agents', 'docs-writer.md'), DOCS_AGENT);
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

describe('harness agent files', () => {
  it('parses front matter: quoted values, folded blocks and lists', () => {
    expect(parseAgentFile(QA_AGENT)).toEqual({
      meta: {
        name: 'qa-engineer',
        description: 'Designs and runs unit, integration and E2E tests.',
        tools: 'Read, Grep, Bash',
        model: 'sonnet',
      },
      body: 'You are the QA engineer. Write tests first.',
    });
    expect(parseAgentFile(DOCS_AGENT).meta).toEqual({
      name: 'docs-writer',
      description: 'Writes human-readable documents such as runbooks.',
      tools: ['Read', 'Write'],
    });
    expect(parseAgentFile('Just instructions')).toEqual({ meta: {}, body: 'Just instructions' });
  });

  it('suggests a Worklyn role from the agent name, then its description', () => {
    expect(suggestRole('qa-engineer', '')).toBe('qa');
    expect(suggestRole('code-reviewer', '')).toBe('qa');
    expect(suggestRole('security-auditor', '')).toBe('qa');
    expect(suggestRole('frontend-developer', '')).toBe('frontend');
    expect(suggestRole('backend-developer', 'based on requirements and design')).toBe('backend');
    expect(suggestRole('architect', '')).toBe('architect');
    expect(suggestRole('team-leader', '')).toBe('manager');
    expect(suggestRole('helper', 'Builds REST API endpoints')).toBe('backend');
    expect(suggestRole('copy-editor', 'Proofreads Markdown documentation')).toBe('qa');
    expect(suggestRole('helper', 'Does things')).toBeNull();
  });

  it('appends to or replaces the role instructions, always keeping the common rules', () => {
    const imported = {
      name: 'qa-engineer',
      sourcePath: '.claude/agents/qa-engineer.md',
      instructions: 'Write tests first.',
    };
    const append = combineInstructions({
      base: 'COMMON\n\nYou are QA.',
      common: 'COMMON',
      imported: { ...imported, mode: 'append' },
    });
    expect(append).toContain('You are QA.');
    expect(append).toContain('## Project specialist: qa-engineer');
    expect(append).toContain('Write tests first.');
    expect(
      combineInstructions({
        base: 'COMMON\n\nYou are QA.',
        common: 'COMMON',
        imported: { ...imported, mode: 'replace' },
      }),
    ).toBe('COMMON\n\nWrite tests first.');
  });
});

describe('importing harness agents into a project', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const api = async <T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ) => {
    const res = await app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return (res.statusCode === 204 ? null : res.json()) as T;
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
    const port = typeof address === 'object' && address ? address.port : 0;
    await worker.ensureStarted(`http://127.0.0.1:${port}`);
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    projectId = (
      await api<{ id: string }>('POST', '/api/projects', {
        name: 'Harness',
        repoUrl: createRepoWithAgents(),
      })
    ).id;
  });

  afterEach(async () => {
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it("lists agent files, maps one to a role, and uses it for that role's tasks", async () => {
    const listed = await api<HarnessAgentsResponse>(
      'GET',
      `/api/projects/${projectId}/harness-agents`,
    );
    expect(listed.error).toBeNull();
    expect(listed.found.map((a) => [a.name, a.suggestedRole, a.tools])).toEqual([
      ['docs-writer', 'architect', ['Read', 'Write']],
      ['qa-engineer', 'qa', ['Read', 'Grep', 'Bash']],
    ]);

    const assigned = await api<ProjectAgent>('PUT', `/api/projects/${projectId}/agents/qa`, {
      sourcePath: '.claude/agents/qa-engineer.md',
      useTools: true,
    });
    expect(assigned).toMatchObject({ role: 'qa', mode: 'append', useTools: true });

    // A QA task in this project runs with the imported agent and its tool list.
    const task = await api<Task>('POST', '/api/tasks', {
      projectId,
      role: 'qa',
      title: 'Check things',
      description: 'Create hello.txt',
    });
    await waitFor(
      () => api<Task>('GET', `/api/tasks/${task.id}`),
      (t) => t.status === 'review',
    );
    const { events } = await api<{ events: ExecutionEvent[] }>(
      'GET',
      `/api/tasks/${task.id}/events`,
    );
    const messages = events.flatMap((e) => (e.event.type === 'message' ? [e.event.text] : []));
    expect(messages).toContain('Specialist: qa-engineer');
    expect(messages).toContain('Allowed: Read,Grep,Bash');

    // Removing the import brings back the default QA agent.
    await api('DELETE', `/api/projects/${projectId}/agents/qa`);
    const after = await api<HarnessAgentsResponse>(
      'GET',
      `/api/projects/${projectId}/harness-agents`,
    );
    expect(after.assigned).toEqual([]);
  });

  it("keeps the Manager read-only and on Worklyn's planning contract", async () => {
    const manager = await api<ProjectAgent>('PUT', `/api/projects/${projectId}/agents/manager`, {
      sourcePath: '.claude/agents/docs-writer.md',
      mode: 'replace',
      useTools: true,
    });
    expect(manager).toMatchObject({ role: 'manager', mode: 'append', useTools: false });
  });

  it('holds tasks for a worker with the required plugins, then switches them on', async () => {
    const config = mkdtempSync(join(tmpdir(), 'worklyn-claude-'));
    mkdirSync(join(config, 'plugins'));
    process.env.CLAUDE_CONFIG_DIR = config;
    try {
      // The only worker has no plugins yet.
      await worker.stop();
      await worker.ensureStarted();
      // Wait for the new connection (no plugins), not the old one still closing.
      await waitFor(
        () => api<Worker[]>('GET', '/api/workers'),
        (w) => w[0]?.online === true && w[0].plugins.length === 0,
      );
      await api('PATCH', `/api/projects/${projectId}`, {
        harness: { enabled: true, mcpServers: [], plugins: ['coach'] },
      });
      const task = await api<Task>('POST', '/api/tasks', {
        projectId,
        role: 'backend',
        title: 'Needs coach',
        description: 'Create hello.txt',
      });
      const waiting = await waitFor(
        () => api<Task>('GET', `/api/tasks/${task.id}`),
        (t) => t.latestExecution?.waitReason != null,
      );
      expect(waiting.status).toBe('ready');
      expect(waiting.latestExecution?.waitReason).toBe(
        "Waiting: Owner's machine needs the Claude Code plugin coach for this project. Install it there, and it starts",
      );

      // Install the plugin and reconnect: the worker reports it and picks the task up.
      writeFileSync(
        join(config, 'plugins', 'installed_plugins.json'),
        JSON.stringify({ version: 2, plugins: { 'coach@coach-marketplace': [{}] } }),
      );
      await worker.stop();
      await worker.ensureStarted();
      const done = await waitFor(
        () => api<Task>('GET', `/api/tasks/${task.id}`),
        (t) => t.status === 'review',
      );
      expect(done.latestExecution?.waitReason).toBeNull();
      const workers = await api<Worker[]>('GET', '/api/workers');
      expect(workers[0]?.plugins).toEqual(['coach@coach-marketplace']);
      const { events } = await api<{ events: ExecutionEvent[] }>(
        'GET',
        `/api/tasks/${task.id}/events`,
      );
      expect(events.map((e) => e.event)).toContainEqual({
        type: 'message',
        text: 'Plugins: coach@coach-marketplace',
      });
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
    }
  });

  it('rejects paths outside .claude/agents and unknown files', async () => {
    const put = (sourcePath: string) =>
      app.inject({
        method: 'PUT',
        url: `/api/projects/${projectId}/agents/qa`,
        headers: { cookie },
        payload: { sourcePath },
      });
    expect((await put('../secrets.md')).statusCode).toBe(400);
    expect((await put('.claude/agents/../../x.md')).statusCode).toBe(400);
    expect((await put('.claude/agents/missing.md')).statusCode).toBe(404);
  });
});
