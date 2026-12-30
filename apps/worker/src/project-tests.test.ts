import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Assignment, RuntimeEvent } from '@worklyn/shared';
import { pathToFileURL } from 'node:url';
import { git, prepareRepo } from './git.js';
import { runProjectTests, worthTesting } from './project-tests.js';
import { runAssignment } from './runner.js';
import { createRemoteRepo, FAKE_CLAUDE } from './test-utils.js';

const PROJECT = '33333333-3333-3333-3333-333333333333';
const signal = new AbortController().signal;

const assignment = (test: string, more: Partial<Assignment> = {}): Assignment => ({
  executionId: '11111111-1111-1111-1111-111111111111',
  taskId: '22222222-2222-2222-2222-222222222222',
  attempt: 1,
  title: 'Add hello file',
  description: 'Create hello.txt',
  branch: 'worklyn/task-22222222',
  goalBranch: null,
  feedback: null,
  syncBranch: null,
  project: { id: PROJECT, repoUrl: 'unused', defaultBranch: 'main' },
  harness: { enabled: false, mcpServers: [], plugins: [] },
  requestedBy: null,
  handledBy: null,
  readOnly: false,
  resume: null,
  scripts: { test },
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
  ...more,
});

/** Runs a task whose agent writes hello.txt, with this as the project's test command. */
async function run(test: string, more: Partial<Assignment> = {}) {
  const remote = await createRemoteRepo();
  const mirror = join(mkdtempSync(join(tmpdir(), 'worklyn-server-')), 'mirror');
  await prepareRepo(mirror, remote.url);
  const events: RuntimeEvent[] = [];
  const outcome = await runAssignment(
    assignment(test, more),
    {
      dataDir: mkdtempSync(join(tmpdir(), 'worklyn-worker-')),
      claudeCommand: FAKE_CLAUDE,
      repoUrlFor: () => pathToFileURL(mirror).href,
    },
    (e) => events.push(e),
    signal,
  );
  const files = outcome.headSha
    ? (await git(mirror, ['ls-tree', '-r', '--name-only', outcome.headSha])).trim().split('\n')
    : [];
  const last = events.findLast((e) => e.type === 'done');
  return { outcome, events, files, last, started: events.filter((e) => e.type === 'started') };
}

/** Fails until repaired.txt is there, and leaves a report behind each time. */
const NEEDS_REPAIR =
  'echo x > report.txt; test -f repaired.txt || { echo "no repaired.txt"; exit 1; }';

describe("the project's tests after an agent's work (D262)", () => {
  afterEach(() => {
    for (const k of ['FAKE_REPAIRS', 'FAKE_LATE_NOTICE', 'FAKE_CLAUDE_MODE']) delete process.env[k];
  });

  it('says they passed, without another turn of the AI, and keeps what they wrote out', async () => {
    const r = await run('echo x > report.txt; echo changed >> hello.txt; test -f hello.txt');
    expect(r.outcome).toMatchObject({ status: 'succeeded', tests: { ok: true, fixes: 0 } });
    expect(r.started).toHaveLength(1);
    expect(r.files).toContain('hello.txt');
    expect(r.files).not.toContain('report.txt');
    // hello.txt as the agent left it, not as the tests changed it.
    expect(r.outcome.changes).toEqual([{ path: 'hello.txt', additions: 2, deletions: 0 }]);
    // The agent's own report stays the result.
    expect(r.last).toMatchObject({ summary: 'Created hello.txt' });
  });

  it('gives the output back to the same agent, which repairs it', async () => {
    process.env.FAKE_REPAIRS = '1';
    const r = await run(NEEDS_REPAIR);
    expect(r.outcome).toMatchObject({ status: 'succeeded', tests: { ok: true, fixes: 1 } });
    // The same session goes on.
    expect(r.started.map((e) => e.type === 'started' && e.sessionId)).toEqual(['sess-1', 'sess-1']);
    expect(r.files).toEqual(expect.arrayContaining(['hello.txt', 'repaired.txt']));
    expect(r.files).not.toContain('report.txt');
    expect(r.last).toMatchObject({
      summary: 'Created hello.txt\n\n**After the tests failed:** Added the missing file.',
      tokensIn: 105,
      tokensOut: 47,
    });
  });

  it('stops asking when a repair changes nothing, and says what fails', async () => {
    const r = await run(NEEDS_REPAIR);
    expect(r.started).toHaveLength(2);
    expect(r.outcome).toMatchObject({ status: 'succeeded', tests: { ok: false, fixes: 1 } });
    expect(r.outcome.tests?.output).toContain('no repaired.txt');
    expect(r.files).toContain('hello.txt');
  });

  it("doesn't spend the AI on a command this computer doesn't have", async () => {
    const r = await run('no-such-program --test');
    expect(r.started).toHaveLength(1);
    expect(r.outcome.tests).toMatchObject({ ok: false, fixes: 0 });
  });

  it('runs nothing when no file changed, or a person has to answer first', async () => {
    process.env.FAKE_CLAUDE_MODE = 'noop';
    expect((await run('exit 1')).outcome.tests).toBeNull();
    process.env.FAKE_CLAUDE_MODE = 'needs-key';
    expect((await run('exit 1')).outcome.tests).toBeNull();
  });

  it("hides the project's secrets in what the tests printed", async () => {
    const r = await run('echo "key is $SHOP_KEY"; exit 1', {
      secrets: { SHOP_KEY: 'made-up-9f8e7d6c' },
    });
    expect(r.outcome.tests?.output).toContain('[secret SHOP_KEY]');
    expect(JSON.stringify([r.outcome, r.events])).not.toContain('made-up-9f8e7d6c');
  });

  it('keeps the report when a late notice follows it', async () => {
    process.env.FAKE_LATE_NOTICE = '1';
    const r = await run('true');
    expect(r.last).toMatchObject({
      summary: 'Created hello.txt\n\nDone.',
      costUsd: 0.02,
      tokensIn: 107,
    });
  });

  it('leaves text-only changes and an almost finished time limit alone', async () => {
    const c = (path: string) => ({ path, additions: 1, deletions: 0 });
    expect(worthTesting([c('README.md'), c('docs/a.rst')])).toBe(false);
    expect(worthTesting([c('README.md'), c('src/a.ts')])).toBe(true);
    expect(worthTesting([c('requirements.txt')])).toBe(true);
    const cwd = mkdtempSync(join(tmpdir(), 'worklyn-t-'));
    writeFileSync(join(cwd, 'a'), '');
    const skipped = await runProjectTests({
      command: 'exit 1',
      cwd,
      signal,
      emit: () => undefined,
      env: {},
      fixes: 0,
      endsAt: Date.now() + 30_000,
    });
    expect(skipped).toMatchObject({ status: 'skipped', run: null });
  });
});
