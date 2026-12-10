import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { Project, ProjectHarnessInfo, ProjectSetupResult, Task } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

const gitIn = (dir: string, ...args: string[]) =>
  execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

function repo(files: Record<string, string>, executable: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-setup-'));
  gitIn(dir, 'init', '--quiet', '-b', 'main');
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  gitIn(dir, 'add', '-A');
  for (const p of executable) gitIn(dir, 'update-index', '--chmod=+x', p);
  gitIn(dir, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

/** A private harness kept in its own repo. */
const HARNESS = {
  'CLAUDE.md': '# Kit\n\nOur house rules.\n',
  '.claude/agents/qa-engineer.md': '---\nname: qa-engineer\n---\nTest things.\n',
  '.claude/skills/house-style/SKILL.md': '# House style\n',
  '.claude/commands/review.md': 'Review the diff.\n',
  '.claude/hooks/check.sh': '#!/bin/sh\nexit 0\n',
  '.claude/settings.json': JSON.stringify({ enabledPlugins: { 'coach@kit': true } }),
  '.claude/settings.local.json': JSON.stringify({ mine: true }),
  '.mcp.json': JSON.stringify({ mcpServers: { docs: { command: 'x' }, jira: { command: 'y' } } }),
  'src/app.ts': 'export {};\n',
};

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (ok(value)) return value;
    if (Date.now() - start > 30_000) throw new Error(`Timed out: ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('the project builder (D162)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let kit: Project;

  const call = (method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
  const api = async <T>(method: 'GET' | 'POST', url: string, payload?: object) => {
    const res = await call(method, url, payload);
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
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
    await worker.ensureStarted(
      `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`,
    );
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    // The harness project approved one of its two MCP servers.
    kit = await api<Project>('POST', '/api/projects', {
      name: 'Team kit',
      repoUrl: repo(HARNESS, ['.claude/hooks/check.sh']),
      harness: { enabled: true, mcpServers: ['docs'], plugins: [] },
    });
  });

  afterEach(async () => {
    await worker.stop();
    await app.close();
    await handle.destroy();
  });

  it('reads what a repository has for agents', async () => {
    const info = await api<ProjectHarnessInfo>('GET', `/api/projects/${kit.id}/harness`);
    expect(info).toEqual({
      guide: true,
      agents: 1,
      skills: 1,
      commands: 1,
      hooks: true,
      docs: 0,
      mcpServers: ['docs', 'jira'],
      plugins: ['coach@kit'],
      error: null,
    });
  });

  it('starts a project from nothing: a new repository, set up, with a first task', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'worklyn-new-'));
    const result = await api<ProjectSetupResult>('POST', '/api/projects/start', {
      name: 'Shop',
      description: 'A small shop',
      parent,
      folder: 'shop',
      setup: {
        guide: 'write',
        docs: [{ name: 'PRD', content: '# PRD\n\nSell socks.\n' }],
        harnessFrom: kit.id,
        plugins: ['extra'],
        firstTask: 'Build the product list\nWith prices.',
        firstRole: 'frontend',
      },
    });
    const folder = join(parent, 'shop');
    // One commit with everything; the person's own settings stay out.
    const files = gitIn(folder, 'ls-files', '-s');
    for (const f of [
      'README.md',
      '.gitignore',
      'CLAUDE.md',
      'docs/PRD.md',
      '.claude/agents/qa-engineer.md',
      '.claude/skills/house-style/SKILL.md',
      '.claude/commands/review.md',
      '.claude/settings.json',
      '.mcp.json',
    ]) {
      expect(files).toContain(f);
    }
    expect(files).not.toContain('settings.local.json');
    expect(files).not.toContain('src/app.ts');
    expect(files).toMatch(/^100755 \S+ 0\t\.claude\/hooks\/check\.sh$/m);
    expect(gitIn(folder, 'branch', '--show-current').trim()).toBe('main');
    expect(gitIn(folder, 'log', '--format=%an %s').trim()).toBe(
      'Worklyn Start the project with Worklyn',
    );
    const guide = readFileSync(join(folder, 'CLAUDE.md'), 'utf8');
    expect(guide).toContain('# Shop');
    expect(guide).toContain('Build the product list');
    expect(guide).toContain('[docs/PRD.md](docs/PRD.md)');

    expect(result.project).toMatchObject({
      name: 'Shop',
      local: true,
      defaultBranch: 'main',
      pushPolicy: 'never',
      // Only the server the kit approved and its .mcp.json defines.
      harness: { enabled: true, mcpServers: ['docs'], plugins: ['extra'] },
    });
    expect(result.tasks).toHaveLength(1);
    const first = await api<Task>('GET', `/api/tasks/${result.tasks[0]!.id}`);
    expect(first).toMatchObject({ title: 'Build the product list', role: 'frontend' });
    expect(first.latestExecution?.planOnly).toBe(true);

    // The folder is taken now, and a taken name leaves no folder behind.
    const again = await call('POST', '/api/projects/start', {
      name: 'Shop 2',
      parent,
      folder: 'shop',
    });
    expect(again.statusCode).toBe(409);
    const taken = await call('POST', '/api/projects/start', {
      name: 'Shop',
      parent,
      folder: 'other',
    });
    expect(taken.statusCode).toBe(409);
    expect(existsSync(join(parent, 'other'))).toBe(false);
  });

  it('sets an existing project up on a task branch, never on its default branch', async () => {
    const plain = await api<Project>('POST', '/api/projects', {
      name: 'Plain',
      repoUrl: repo({ 'README.md': '# Plain\n' }),
    });
    expect((await call('POST', `/api/projects/${plain.id}/setup`, {})).statusCode).toBe(400);
    expect(
      (await call('POST', `/api/projects/${plain.id}/setup`, { harnessFrom: plain.id })).statusCode,
    ).toBe(400);

    const result = await api<ProjectSetupResult>('POST', `/api/projects/${plain.id}/setup`, {
      guide: 'mine',
      guideText: '# Plain\n\nOur rules.\n',
      docs: [{ name: 'spec.md', content: '# Spec\n' }],
      harnessFrom: kit.id,
    });
    expect(result.project.harness).toEqual({ enabled: true, mcpServers: ['docs'], plugins: [] });
    expect(result.tasks.map((t) => t.title)).toEqual(['Set up the project for agents']);
    expect(result.files).toContain('CLAUDE.md');
    expect(result.files).toContain('docs/spec.md');

    // The agent carries on from Worklyn's files: they're all in the result to review.
    const task = await waitFor(
      () => api<Task>('GET', `/api/tasks/${result.tasks[0]!.id}`),
      (t) => t.status === 'review',
    );
    expect(task.role).toBe('architect');
    expect(task.description).toContain('Set this repository up for AI agents');
    const changed = task.latestExecution!.changes.map((c) => c.path);
    for (const f of ['CLAUDE.md', 'docs/spec.md', '.claude/agents/qa-engineer.md', '.mcp.json']) {
      expect(changed).toContain(f);
    }
    // The default branch is untouched until the person accepts and ships it.
    const info = await api<ProjectHarnessInfo>('GET', `/api/projects/${plain.id}/harness`);
    expect(info).toMatchObject({ guide: false, agents: 0 });
  });
});
