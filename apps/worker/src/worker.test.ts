import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stateForEvent, type Assignment, type RuntimeEvent } from '@worklyn/shared';
import { parseStreamLine } from './claude.js';
import { ensureGoalBranch, git, prepareRepo } from './git.js';
import { installedPlugins } from './harness.js';
import { runAssignment, runMerge, runPush, runShip } from './runner.js';
import { createRemoteRepo, FAKE_CLAUDE } from './test-utils.js';

describe('parseStreamLine', () => {
  const cwd = process.platform === 'win32' ? 'C:\\repo' : '/repo';
  const abs = process.platform === 'win32' ? 'C:\\repo\\src\\a.ts' : '/repo/src/a.ts';

  it('maps init, tool use, tool results and the final result', () => {
    expect(
      parseStreamLine(
        JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', model: 'm' }),
        cwd,
      ),
    ).toEqual([{ type: 'started', sessionId: 's', model: 'm' }]);
    const [edit] = parseStreamLine(
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'x', name: 'Edit', input: { file_path: abs } }],
        },
      }),
      cwd,
    );
    expect(edit).toEqual({ type: 'tool_use', id: 'x', tool: 'Edit', summary: 'src/a.ts' });
    expect(stateForEvent(edit!)).toBe('editing');

    const [result] = parseStreamLine(
      JSON.stringify({
        type: 'user',
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'x', is_error: true, content: 'nope' }],
        },
      }),
      cwd,
    );
    expect(result).toEqual({ type: 'tool_result', id: 'x', ok: false, preview: 'nope' });

    const [done] = parseStreamLine(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Done',
        num_turns: 2,
        total_cost_usd: 0.5,
        usage: { input_tokens: 1, cache_read_input_tokens: 9, output_tokens: 3 },
      }),
      cwd,
    );
    expect(done).toEqual({
      type: 'done',
      ok: true,
      summary: 'Done',
      turns: 2,
      costUsd: 0.5,
      tokensIn: 10,
      tokensOut: 3,
    });
  });

  it('summarizes PowerShell like Bash (Claude Code on Windows) and animates it as running', () => {
    const [ps] = parseStreamLine(
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 'p', name: 'PowerShell', input: { command: 'node -v' } },
          ],
        },
      }),
      cwd,
    );
    expect(ps).toEqual({ type: 'tool_use', id: 'p', tool: 'PowerShell', summary: 'node -v' });
    expect(stateForEvent(ps!)).toBe('running');
  });

  it('summarizes repo skills and sub-agents (project harness)', () => {
    const events = parseStreamLine(
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 's', name: 'Skill', input: { skill: 'house-style' } },
            {
              type: 'tool_use',
              id: 'a',
              name: 'Agent',
              input: { subagent_type: 'copy-editor', description: 'Proofread docs' },
            },
          ],
        },
      }),
      cwd,
    );
    expect(events).toEqual([
      { type: 'tool_use', id: 's', tool: 'Skill', summary: 'house-style' },
      { type: 'tool_use', id: 'a', tool: 'Agent', summary: 'copy-editor: Proofread docs' },
    ]);
  });

  it('ignores noise and keeps non-JSON lines as logs', () => {
    expect(parseStreamLine(JSON.stringify({ type: 'rate_limit_event' }), cwd)).toEqual([]);
    expect(parseStreamLine('warning: something', cwd)).toEqual([
      { type: 'log', level: 'info', text: 'warning: something' },
    ]);
    expect(parseStreamLine('', cwd)).toEqual([]);
  });
});

const PROJECT_ID = '33333333-3333-3333-3333-333333333333';

/**
 * Models production (D47): a real remote, the server's mirror (a working clone of it,
 * prepared exactly as the server does), and a worker that only talks to the mirror.
 */
async function setup(opts: { bare?: boolean } = {}) {
  const source = await createRemoteRepo();
  let remote = source;
  if (opts.bare) {
    const dir = mkdtempSync(join(tmpdir(), 'worklyn-bare-'));
    await git(dir, ['clone', '--quiet', '--bare', source.dir, '.']);
    remote = { dir, url: pathToFileURL(dir).href };
  }
  const serverDir = mkdtempSync(join(tmpdir(), 'worklyn-server-'));
  const mirror = join(serverDir, 'repos', PROJECT_ID.replace(/-/g, '').slice(0, 12));
  await prepareRepo(mirror, remote.url);
  await git(mirror, ['config', 'receive.denyNonFastForwards', 'true']);
  const project = { id: PROJECT_ID, repoUrl: remote.url, defaultBranch: 'main' };
  const deps = {
    dataDir: mkdtempSync(join(tmpdir(), 'worklyn-worker-')),
    claudeCommand: FAKE_CLAUDE,
    repoUrlFor: () => pathToFileURL(mirror).href,
  };
  const server = { dataDir: serverDir };
  return { remote, mirror, project, deps, server };
}

function assignment(overrides: Partial<Assignment> = {}): Assignment {
  return {
    executionId: '11111111-1111-1111-1111-111111111111',
    taskId: '22222222-2222-2222-2222-222222222222',
    attempt: 1,
    title: 'Add hello file',
    description: 'Create hello.txt',
    branch: 'worklyn/task-22222222',
    goalBranch: null,
    feedback: null,
    syncBranch: null,
    project: { id: PROJECT_ID, repoUrl: 'unused-by-worker', defaultBranch: 'main' },
    harness: { enabled: false, mcpServers: [], plugins: [] },
    requestedBy: null,
    handledBy: null,
    readOnly: false,
    resume: null,
    scripts: null,
    secrets: {},
    planOnly: false,
    check: null,
    timeLimitMs: null,
    background: false,
    flow: null,
    connectors: [],
    attachments: [],
    references: [],
    agent: {
      role: 'backend',
      instructions: 'Be careful.',
      allowedTools: ['Read', 'Write'],
      maxTurns: 5,
      engine: 'claude',
      model: null,
      thinking: 'normal',
    },
    ...overrides,
  };
}

const signal = new AbortController().signal;
const noop = () => undefined;

describe('runAssignment (fake Claude Code, server mirror)', () => {
  it('runs in a worktree, streams events, commits, pushes to the mirror and reports changes', async () => {
    const { mirror, deps } = await setup();
    const events: RuntimeEvent[] = [];
    const outcome = await runAssignment(assignment(), deps, (e) => events.push(e), signal);

    expect(outcome.status).toBe('succeeded');
    expect(outcome.changes).toEqual([{ path: 'hello.txt', additions: 2, deletions: 0 }]);
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['log', 'started', 'message', 'tool_use', 'tool_result', 'done']),
    );
    // The fake echoes the generated settings, proving tool permissions were passed.
    expect(events).toContainEqual({ type: 'message', text: 'Allowed: Read,Write' });
    // The task branch reached the mirror; the worker's own copy has the file too.
    expect((await git(mirror, ['rev-parse', 'worklyn/task-22222222'])).trim()).toBe(
      outcome.headSha,
    );
    const worktree = join(deps.dataDir, 'checkouts', '333333333333-0');
    expect(readFileSync(join(worktree, 'hello.txt'), 'utf8')).toContain('fake agent');
  });

  it('gives the agent the project secrets as env, and hides their values from events (D147)', async () => {
    const { deps } = await setup();
    const events: RuntimeEvent[] = [];
    const ran = await runAssignment(
      assignment({ secrets: { FAKE_SECRET: 'sk-test-9f8e7d6c' } }),
      deps,
      (e) => events.push(e),
      signal,
    );
    expect(ran.status).toBe('succeeded');
    const all = JSON.stringify(events);
    // The agent got it (it echoes it back)…
    expect(all).toContain('(key [secret FAKE_SECRET])');
    // …and the value never left the machine.
    expect(all).not.toContain('sk-test-9f8e7d6c');
  });

  it("runs the project's approved setup on a new checkout, not again on a reused one (D144)", async () => {
    const { deps } = await setup();
    // Appends a line each time it runs, so the test can count runs.
    const command = `node -e "require('fs').appendFileSync('setup-ran.txt', 'x\\n')"`;
    const scripts = { setup: command, test: 'npm test' };
    const first: RuntimeEvent[] = [];
    const ran = await runAssignment(assignment({ scripts }), deps, (e) => first.push(e), signal);
    expect(ran.status).toBe('succeeded');
    expect(first).toContainEqual(
      expect.objectContaining({ text: 'Setting the project up (its approved setup command)' }),
    );
    const checkout = join(deps.dataDir, 'checkouts', '333333333333-0');
    expect(readFileSync(join(checkout, 'setup-ran.txt'), 'utf8').trim().split('\n')).toHaveLength(
      1,
    );

    // The same checkout again, nothing changed: no second setup.
    const second: RuntimeEvent[] = [];
    await runAssignment(
      assignment({ scripts, executionId: '44444444-4444-4444-4444-444444444444' }),
      deps,
      (e) => second.push(e),
      signal,
    );
    expect(
      second.some((e) => e.type === 'log' && e.text.startsWith('Setting the project up')),
    ).toBe(false);
  });

  it('continues a chat session with only the new message, or runs fresh if it is gone (D137)', async () => {
    const { deps } = await setup();
    const chat = (sessionId: string) =>
      assignment({
        readOnly: true,
        resume: { sessionId, prompt: '## New message from Dara\n\nAnd the tests?' },
      });

    const continued: RuntimeEvent[] = [];
    const ok = await runAssignment(chat('sess-1'), deps, (e) => continued.push(e), signal);
    expect(ok.status).toBe('succeeded');
    expect(continued).toContainEqual(
      expect.objectContaining({ type: 'log', text: 'Continuing the earlier conversation' }),
    );
    const answer = continued.find((e) => e.type === 'done');
    expect(answer).toMatchObject({ summary: expect.stringContaining('Continued sess-1') });
    // Only the new message was sent, not the whole prompt again.
    expect(answer).toMatchObject({ summary: expect.stringContaining('Sent: ## New message') });

    const fresh: RuntimeEvent[] = [];
    const fallback = await runAssignment(chat('sess-gone'), deps, (e) => fresh.push(e), signal);
    expect(fallback.status).toBe('succeeded');
    expect(fresh).toContainEqual(
      expect.objectContaining({
        text: "Couldn't continue the earlier conversation here: starting it fresh",
      }),
    );
    expect(fresh.filter((e) => e.type === 'started')).toEqual([
      expect.objectContaining({ sessionId: 'sess-1' }),
    ]);
  });

  it('reuses the checkout between tasks: installed packages stay, a changed lockfile is flagged (D105)', async () => {
    const { remote, mirror, deps } = await setup();
    const commit = async (file: string, body: string, message: string) => {
      writeFileSync(join(remote.dir, file), body);
      await git(remote.dir, ['add', '-A']);
      await git(remote.dir, [
        '-c',
        'user.name=T',
        '-c',
        'user.email=t@t',
        'commit',
        '-qm',
        message,
      ]);
      await git(mirror, ['pull', '--quiet', '--ff-only']);
    };
    await commit('.gitignore', 'node_modules/\n', 'ignore packages');

    const first = await runAssignment(assignment(), deps, noop, signal);
    expect(first.status).toBe('succeeded');
    const checkout = join(deps.dataDir, 'checkouts', '333333333333-0');
    // What a real agent would leave: installed packages (ignored) and a stray file.
    mkdirSync(join(checkout, 'node_modules', 'left-pad'), { recursive: true });
    writeFileSync(join(checkout, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1;\n');
    writeFileSync(join(checkout, 'scratch.txt'), 'notes\n');
    await commit('package-lock.json', '{}\n', 'add a dependency');

    const events: RuntimeEvent[] = [];
    const second = await runAssignment(
      assignment({
        executionId: '44444444-4444-4444-4444-444444444444',
        taskId: '55555555-5555-5555-5555-555555555555',
        branch: 'worklyn/task-55555555',
      }),
      deps,
      (e) => events.push(e),
      signal,
    );
    expect(second.status).toBe('succeeded');
    // Same folder, packages kept, stray file gone, the new task's work on its own branch.
    expect(existsSync(join(checkout, 'node_modules', 'left-pad', 'index.js'))).toBe(true);
    expect(existsSync(join(checkout, 'scratch.txt'))).toBe(false);
    expect((await git(mirror, ['rev-parse', 'worklyn/task-55555555'])).trim()).toBe(second.headSha);
    expect(events).toContainEqual({ type: 'message', text: 'Reinstall: package-lock.json' });
    // Published work lets go of the branch, so any later task can take the checkout.
    expect((await git(checkout, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()).toBe('HEAD');
  });

  it('never takes over a checkout holding another task’s unsaved work (D105)', async () => {
    const { deps } = await setup();
    const first = await runAssignment(assignment(), deps, noop, signal);
    expect(first.status).toBe('succeeded');
    const kept = join(deps.dataDir, 'checkouts', '333333333333-0');
    // An interrupted rerun of the first task: back on its branch, with unsaved edits.
    await git(kept, ['checkout', '--quiet', 'worklyn/task-22222222']);
    writeFileSync(join(kept, 'half-done.txt'), 'progress\n');

    const other = await runAssignment(
      assignment({
        executionId: '66666666-6666-6666-6666-666666666666',
        taskId: '77777777-7777-7777-7777-777777777777',
        branch: 'worklyn/task-77777777',
      }),
      deps,
      noop,
      signal,
    );
    expect(other.status).toBe('succeeded');
    // It got a new checkout; the first task's work is untouched.
    expect(existsSync(join(deps.dataDir, 'checkouts', '333333333333-1', 'hello.txt'))).toBe(true);
    expect(readFileSync(join(kept, 'half-done.txt'), 'utf8')).toBe('progress\n');
  });

  it('carries over work left in an old per-task worktree, and clears old clean ones (D105)', async () => {
    const { deps } = await setup();
    const repo = join(deps.dataDir, 'repos', '333333333333');
    await prepareRepo(repo, deps.repoUrlFor());
    // Before D105: this task's own worktree, cut off with unsaved work, plus a finished one.
    const old = join(deps.dataDir, 'worktrees', '222222222222');
    const done = join(deps.dataDir, 'worktrees', '999999999999');
    const goal = join(deps.dataDir, 'worktrees', 'goal-abcd1234');
    await git(repo, [
      'worktree',
      'add',
      '--quiet',
      '-B',
      'worklyn/task-22222222',
      old,
      'origin/main',
    ]);
    await git(repo, [
      'worktree',
      'add',
      '--quiet',
      '-B',
      'worklyn/task-99999999',
      done,
      'origin/main',
    ]);
    await git(repo, [
      'worktree',
      'add',
      '--quiet',
      '-B',
      'worklyn/goal-abcd1234',
      goal,
      'origin/main',
    ]);
    writeFileSync(join(old, 'half-done.txt'), 'progress\n');

    const events: RuntimeEvent[] = [];
    const outcome = await runAssignment(assignment(), deps, (e) => events.push(e), signal);
    expect(outcome.status).toBe('succeeded');
    expect(events.some((e) => e.type === 'log' && /interrupted run/.test(e.text))).toBe(true);
    const checkout = join(deps.dataDir, 'checkouts', '333333333333-0');
    expect(readFileSync(join(checkout, 'half-done.txt'), 'utf8').trim()).toBe('progress');
    expect(existsSync(old)).toBe(false);
    expect(existsSync(done)).toBe(false);
    // Goal worktrees are still in use for merges.
    expect(existsSync(goal)).toBe(true);
  });

  it('keeps repo settings and secrets away from the agent, but passes CLAUDE.md', async () => {
    const { remote, mirror, deps } = await setup();
    // A hostile repo: a hook that would run a command, plus normal project instructions.
    mkdirSync(join(remote.dir, '.claude'), { recursive: true });
    writeFileSync(
      join(remote.dir, '.claude', 'settings.json'),
      JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'x' }] }] } }),
    );
    writeFileSync(join(remote.dir, 'CLAUDE.md'), 'Use tabs.\n');
    await git(remote.dir, ['add', '-A']);
    await git(remote.dir, ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-qm', 'cfg']);
    await git(mirror, ['pull', '--quiet', '--ff-only']);

    const saved = { worker: process.env.WORKLYN_WORKER_TOKEN, gh: process.env.GH_TOKEN };
    process.env.WORKLYN_WORKER_TOKEN = 'wk_secret';
    process.env.GH_TOKEN = 'ghp_secret';
    try {
      const events: RuntimeEvent[] = [];
      const outcome = await runAssignment(assignment(), deps, (e) => events.push(e), signal);
      expect(outcome.status).toBe('succeeded');
      expect(events).toContainEqual({
        type: 'message',
        text: 'Security: sources="" hooksOff=true workerToken=absent githubToken=absent claudeMd=yes',
      });
    } finally {
      for (const [key, value] of [
        ['WORKLYN_WORKER_TOKEN', saved.worker],
        ['GH_TOKEN', saved.gh],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('project harness: allows repo skills and only approved MCP servers from the default branch', async () => {
    const { mirror, deps } = await setup();
    // .mcp.json on the reviewed default branch defines two servers; only "docs" is approved.
    writeFileSync(
      join(mirror, '.mcp.json'),
      JSON.stringify({
        mcpServers: {
          docs: { command: 'node', args: ['docs-server.js'] },
          shell: { command: 'evil' },
        },
      }),
    );
    await git(mirror, ['add', '.mcp.json']);
    await git(mirror, ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'mcp']);

    const events: RuntimeEvent[] = [];
    const outcome = await runAssignment(
      assignment({ harness: { enabled: true, mcpServers: ['docs', 'missing'], plugins: [] } }),
      deps,
      (e) => events.push(e),
      signal,
    );

    expect(outcome.status).toBe('succeeded');
    expect(events).toContainEqual({
      type: 'message',
      text: 'Allowed: Read,Write,Skill,Agent,Task,mcp__docs',
    });
    expect(events).toContainEqual({ type: 'message', text: 'MCP: docs' });
    expect(events).toContainEqual({
      type: 'log',
      level: 'warn',
      text: 'Not in .mcp.json on main: missing',
    });
  });

  it('project harness: switches on required plugins, and fails clearly when one is missing', async () => {
    const config = mkdtempSync(join(tmpdir(), 'worklyn-claude-'));
    mkdirSync(join(config, 'plugins'));
    writeFileSync(
      join(config, 'plugins', 'installed_plugins.json'),
      JSON.stringify({ version: 2, plugins: { 'coach@coach-marketplace': [{ scope: 'user' }] } }),
    );
    process.env.CLAUDE_CONFIG_DIR = config;
    try {
      expect(await installedPlugins()).toEqual(['coach@coach-marketplace']);
      const { deps } = await setup();
      const events: RuntimeEvent[] = [];
      const ok = await runAssignment(
        assignment({ harness: { enabled: true, mcpServers: [], plugins: ['coach'] } }),
        deps,
        (e) => events.push(e),
        signal,
      );
      expect(ok.status).toBe('succeeded');
      expect(events).toContainEqual({ type: 'message', text: 'Plugins: coach@coach-marketplace' });

      const missing = await runAssignment(
        assignment({
          taskId: '33333333-3333-3333-3333-333333333333',
          branch: 'worklyn/task-33333333',
          harness: { enabled: true, mcpServers: [], plugins: ['lint'] },
        }),
        deps,
        noop,
        signal,
      );
      expect(missing.status).toBe('failed');
      expect(missing.reason).toContain('missing Claude Code plugins: lint');
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
    }
  });

  it('project harness off: no extra tools and no MCP config', async () => {
    const { deps } = await setup();
    const events: RuntimeEvent[] = [];
    await runAssignment(assignment(), deps, (e) => events.push(e), signal);
    expect(events).toContainEqual({ type: 'message', text: 'Allowed: Read,Write' });
    expect(events.some((e) => e.type === 'message' && e.text.startsWith('MCP:'))).toBe(false);
  });

  it('reports agent failure with the reason', async () => {
    const { deps } = await setup();
    process.env.FAKE_CLAUDE_MODE = 'fail';
    try {
      expect(await runAssignment(assignment(), deps, noop, signal)).toMatchObject({
        status: 'failed',
        reason: 'Boom',
      });
    } finally {
      delete process.env.FAKE_CLAUDE_MODE;
    }
  });

  it('cancels a running agent', async () => {
    const { deps } = await setup();
    process.env.FAKE_CLAUDE_MODE = 'slow';
    const controller = new AbortController();
    try {
      const pending = runAssignment(
        assignment(),
        deps,
        (e) => {
          if (e.type === 'message') controller.abort();
        },
        controller.signal,
      );
      expect((await pending).status).toBe('cancelled');
    } finally {
      delete process.env.FAKE_CLAUDE_MODE;
    }
  });

  it("stops an automation's agent run at its time limit, as a failure that says why (D111)", async () => {
    const { deps } = await setup();
    process.env.FAKE_CLAUDE_MODE = 'slow';
    const events: RuntimeEvent[] = [];
    try {
      const outcome = await runAssignment(
        // 1.5 s: past the checkout, inside the slow agent run.
        assignment({ timeLimitMs: 1500 }),
        deps,
        (e) => events.push(e),
        signal,
      );
      expect(outcome.status).toBe('failed');
      expect(outcome.reason).toMatch(/its time limit/);
      expect(events).toContainEqual(
        expect.objectContaining({ type: 'log', text: expect.stringMatching(/time limit/) }),
      );
    } finally {
      delete process.env.FAKE_CLAUDE_MODE;
    }
  });

  it('works with source paths longer than 260 characters (Windows long paths)', async () => {
    const source = await createRemoteRepo();
    // A deep package path like real Java projects, well past MAX_PATH once nested in a
    // worker's data dir.
    const deep = join(
      'backend/src/main/java/com/example/shop/admin/infra',
      'paymentprocessingresultnotificationrepositoryadapter',
      'persistence/jpa/entity/mapping/generated/implementation',
    );
    const file = join(
      deep,
      'PaymentProcessingResultNotificationRepositoryAdapterImplementation.java',
    );
    mkdirSync(join(source.dir, deep), { recursive: true });
    writeFileSync(join(source.dir, file), 'class A {}\n');
    await git(source.dir, ['add', '-A']);
    await git(source.dir, [
      '-c',
      'user.name=T',
      '-c',
      'user.email=t@t',
      'commit',
      '-q',
      '-m',
      'deep',
    ]);

    const cache = join(mkdtempSync(join(tmpdir(), 'worklyn-long-')), 'repos', 'a'.repeat(40));
    expect(join(cache, file).length).toBeGreaterThan(260);
    await prepareRepo(cache, source.url);
    expect(existsSync(join(cache, file))).toBe(true);
  });

  it('does not leave a half-made copy behind when a clone fails', async () => {
    const cache = join(mkdtempSync(join(tmpdir(), 'worklyn-bad-')), 'repos', 'x');
    await expect(prepareRepo(cache, 'file:///definitely/not/a/repo')).rejects.toThrow();
    expect(existsSync(cache)).toBe(false);
  });

  it('fails cleanly when the repository cannot be cloned', async () => {
    const { deps } = await setup();
    const outcome = await runAssignment(
      assignment(),
      { ...deps, repoUrlFor: () => 'file:///definitely/not/here' },
      noop,
      signal,
    );
    expect(outcome.status).toBe('failed');
    expect(outcome.reason).toMatch(/clone/);
    expect(existsSync(join(deps.dataDir, 'checkouts'))).toBe(false);
  });
});

describe('goal branches and the review loop (server-side merges)', () => {
  const goalBranch = 'worklyn/goal-abcd1234';
  const task = (n: number, overrides: Partial<Assignment> = {}) =>
    assignment({
      executionId: `0000000${n}-0000-0000-0000-000000000000`,
      taskId: `1111111${n}-0000-0000-0000-000000000000`,
      branch: `worklyn/task-${n}`,
      goalBranch,
      description: 'x'.repeat(n * 10),
      ...overrides,
    });

  async function twoConflictingTasks(opts: { bare?: boolean } = {}) {
    const env = await setup(opts);
    await ensureGoalBranch(env.mirror, goalBranch, 'main');
    // Two tasks start from the same goal state and both write hello.txt differently.
    expect((await runAssignment(task(1), env.deps, noop, signal)).status).toBe('succeeded');
    expect((await runAssignment(task(2), env.deps, noop, signal)).status).toBe('succeeded');
    const merge = (n: number) =>
      runMerge(
        {
          project: env.project,
          goalBranch,
          taskBranch: `worklyn/task-${n}`,
          message: `Merge ${n}`,
        },
        env.server,
      );
    return { ...env, merge };
  }

  it('merges accepted work on the mirror, reports conflicts, and later tasks see merged work', async () => {
    const { mirror, deps, merge } = await twoConflictingTasks();
    const first = await merge(1);
    expect(first).toMatchObject({ ok: true, conflicts: [] });
    expect(await merge(2)).toMatchObject({ ok: false, conflicts: ['hello.txt'] });

    expect((await runAssignment(task(3), deps, noop, signal)).status).toBe('succeeded');
    const builtOnGoal = await git(mirror, [
      'merge-base',
      '--is-ancestor',
      first.headSha!,
      'worklyn/task-3',
    ])
      .then(() => true)
      .catch(() => false);
    expect(builtOnGoal).toBe(true);
  });

  it('resolves a conflict on a rework attempt, then merges, ships and pushes', async () => {
    const { remote, project, deps, server, merge } = await twoConflictingTasks({ bare: true });
    expect((await merge(1)).ok).toBe(true);
    expect((await merge(2)).conflicts).toEqual(['hello.txt']);

    // Attempt 2 syncs the goal branch in, the agent rewrites the file, Worklyn commits the merge.
    const events: RuntimeEvent[] = [];
    const resolved = await runAssignment(
      task(2, {
        attempt: 2,
        executionId: 'e0000022-0000-0000-0000-000000000000',
        syncBranch: goalBranch,
      }),
      deps,
      (e) => events.push(e),
      signal,
    );
    expect(resolved.status).toBe('succeeded');
    expect(events).toContainEqual({
      type: 'log',
      level: 'warn',
      text: 'Conflicts to resolve: hello.txt',
    });
    expect((await merge(2)).ok).toBe(true);

    const shipped = await runShip(
      { project, goalBranch, message: 'Ship goal', push: true },
      server,
    );
    expect(shipped.ok).toBe(true);
    expect((await git(remote.dir, ['rev-parse', 'main'])).trim()).toBe(shipped.headSha);

    expect((await runPush({ project, branch: goalBranch }, server)).ok).toBe(true);
    expect((await git(remote.dir, ['branch', '--list', goalBranch])).trim()).toContain(goalBranch);
  });

  it('refuses to record unresolved conflict markers', async () => {
    const { deps, merge } = await twoConflictingTasks();
    await merge(1);
    process.env.FAKE_CLAUDE_MODE = 'noop';
    try {
      const outcome = await runAssignment(
        task(2, {
          attempt: 2,
          executionId: 'e0000023-0000-0000-0000-000000000000',
          syncBranch: goalBranch,
        }),
        deps,
        noop,
        signal,
      );
      expect(outcome).toMatchObject({
        status: 'failed',
        reason: 'Conflict markers remain in: hello.txt',
      });
    } finally {
      delete process.env.FAKE_CLAUDE_MODE;
    }
  });

  it('passes reviewer feedback to the agent', async () => {
    const { deps } = await setup();
    const events: RuntimeEvent[] = [];
    await runAssignment(
      assignment({ feedback: 'Use a friendlier greeting' }),
      deps,
      (e) => events.push(e),
      signal,
    );
    expect(events).toContainEqual({ type: 'message', text: 'Addressing reviewer feedback' });
  });

  it('continues a rework attempt from the mirror, even on a different worker', async () => {
    const { mirror, deps } = await setup();
    const first = await runAssignment(assignment(), deps, noop, signal);
    // A second worker with an empty cache picks up attempt 2.
    const other = { ...deps, dataDir: mkdtempSync(join(tmpdir(), 'worklyn-worker2-')) };
    const second = await runAssignment(
      assignment({
        attempt: 2,
        executionId: '11111111-1111-1111-1111-222222222222',
        feedback: 'More',
      }),
      other,
      noop,
      signal,
    );
    expect(second.status).toBe('succeeded');
    const descends = await git(mirror, [
      'merge-base',
      '--is-ancestor',
      first.headSha!,
      'worklyn/task-22222222',
    ])
      .then(() => true)
      .catch(() => false);
    expect(descends).toBe(true);
  });
});
