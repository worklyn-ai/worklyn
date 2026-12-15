import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { ChatCommand, Conversation, ConversationDetail, Worker } from '@worklyn/shared';
import { buildApp } from './app.js';
import { LocalWorker } from './live/local-worker.js';
import { OWNER, sessionCookie } from './test-utils.js';

const FAKE_CLAUDE = [
  process.execPath,
  fileURLToPath(new URL('../../worker/src/test-fixtures/fake-claude.mjs', import.meta.url)),
];

/** A repo with its own skill and command, like a harness copied into the project. */
function createRepoWithSkills(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-skills-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), '# Demo\n');
  mkdirSync(join(dir, '.claude', 'skills', 'plan-project'), { recursive: true });
  mkdirSync(join(dir, '.claude', 'commands'), { recursive: true });
  writeFileSync(
    join(dir, '.claude', 'skills', 'plan-project', 'SKILL.md'),
    '---\nname: plan-project\ndescription: >\n  Interviews you and\n  writes the proposal.\n---\nSteps',
  );
  writeFileSync(join(dir, '.claude', 'commands', 'status.md'), '---\ndescription: Status\n---\n');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  return pathToFileURL(dir).href;
}

/** A Claude Code config folder with one plugin installed that offers one skill. */
function createPluginConfig(): string {
  const config = mkdtempSync(join(tmpdir(), 'worklyn-claude-'));
  const plugin = join(config, 'plugins', 'cache', 'kit-market', 'kit', '1.0.0');
  mkdirSync(join(plugin, 'skills', 'review'), { recursive: true });
  writeFileSync(
    join(plugin, 'skills', 'review', 'SKILL.md'),
    '---\nname: review\ndescription: Reviews the work.\n---\n',
  );
  writeFileSync(
    join(config, 'plugins', 'installed_plugins.json'),
    JSON.stringify({ version: 2, plugins: { 'kit@kit-market': [{ installPath: plugin }] } }),
  );
  return config;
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

describe('/commands in chat (D175)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let worker: LocalWorker;
  let cookie: string;
  let projectId: string;

  const api = async <T>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const res = await app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });
    if (res.statusCode >= 400) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body}`);
    return res.json() as T;
  };

  /** Sends a message in a new chat and returns the AI's answer. */
  const ask = async (content: string) => {
    const conv = await api<Conversation>('POST', '/api/conversations', { projectId });
    await api('POST', `/api/conversations/${conv.id}/messages`, { content });
    const done = await waitFor(
      () => api<ConversationDetail>('GET', `/api/conversations/${conv.id}`),
      (c) => c.messages[1]?.status === 'done' || c.messages[1]?.status === 'failed',
    );
    return done.messages[1]!.content;
  };

  beforeEach(async () => {
    process.env.CLAUDE_CONFIG_DIR = createPluginConfig();
    process.env.FAKE_CLAUDE_MODE = 'skills';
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
        name: 'Skills',
        repoUrl: createRepoWithSkills(),
      })
    ).id;
    await waitFor(
      () => api<Worker[]>('GET', '/api/workers'),
      (w) => w[0]?.online === true,
    );
  });

  afterEach(async () => {
    await worker.stop();
    await app.close();
    await handle.destroy();
    delete process.env.CLAUDE_CONFIG_DIR;
    delete process.env.FAKE_CLAUDE_MODE;
  });

  const commands = () => api<ChatCommand[]>('GET', `/api/projects/${projectId}/commands`);

  it("lists the project's and the plugins' commands, and says what to switch on", async () => {
    const off = await commands();
    expect(off.map((c) => [c.command, c.source, c.available])).toEqual([
      ['plan-project', 'project', false],
      ['status', 'project', false],
      ['kit:review', 'plugin', false],
    ]);
    expect(off[0]!.description).toBe('Interviews you and writes the proposal.');
    expect(off[0]!.note).toContain('agent harness');

    // Harness on, plugin not added: the project's own run, the plugin's says what to add.
    await api('PATCH', `/api/projects/${projectId}`, {
      harness: { enabled: true, mcpServers: [], plugins: [] },
    });
    const own = await commands();
    expect(own.map((c) => [c.command, c.available])).toEqual([
      ['plan-project', true],
      ['status', true],
      ['kit:review', false],
    ]);
    expect(own[2]!.note).toContain('Add kit@kit-market');

    await api('PATCH', `/api/projects/${projectId}`, {
      harness: { enabled: true, mcpServers: [], plugins: ['kit'] },
    });
    expect((await commands()).every((c) => c.available)).toBe(true);
  });

  it('runs a /command with the skills loaded, and still only reads', async () => {
    // Without the harness the chat can't run skills, and is told to say so.
    expect(await ask('/plan-project')).toBe(
      'Skill tool: false. Write denied: true. Sources: none. Plugins: none. Runs skills: false',
    );

    await api('PATCH', `/api/projects/${projectId}`, {
      harness: { enabled: true, mcpServers: [], plugins: ['kit'] },
    });
    expect(await ask('/kit:review the export')).toBe(
      'Skill tool: true. Write denied: true. Sources: project,local. Plugins: kit@kit-market. Runs skills: true',
    );
  });
});
