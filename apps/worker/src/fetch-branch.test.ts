import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runFetchBranch } from './fetch-branch.js';

const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const commit = (cwd: string, file: string, text: string) => {
  writeFileSync(join(cwd, file), text);
  run(cwd, 'add', '-A');
  run(cwd, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', file);
};

/**
 * The server's copy (with an agent branch on top of main) and a person's own clone of the
 * project, made before the agent's branch existed.
 */
function setup() {
  const server = mkdtempSync(join(tmpdir(), 'worklyn-server-'));
  run(server, 'init', '--quiet', '-b', 'main');
  commit(server, 'README.md', '# Demo\n');
  const mine = mkdtempSync(join(tmpdir(), 'worklyn-mine-'));
  run(mine, 'clone', '--quiet', server, '.');
  run(server, 'checkout', '--quiet', '-b', 'worklyn/goal-1');
  commit(server, 'feature.txt', 'from the agent\n');
  run(server, 'checkout', '--quiet', 'main');
  const fetch = (folder = mine) =>
    runFetchBranch(
      { requestId: 'r', projectId: 'p', branch: 'worklyn/goal-1', folder },
      { repoUrlFor: () => server },
    );
  return { server, mine, fetch };
}

describe('put a branch in my folder (D127)', () => {
  it('creates the branch in my clone, ready to check out', async () => {
    const { mine, fetch } = setup();
    expect(await fetch()).toMatchObject({ ok: true, error: null });
    run(mine, 'checkout', '--quiet', 'worklyn/goal-1');
    // trim(): git may check files out with Windows line endings.
    expect(readFileSync(join(mine, 'feature.txt'), 'utf8').trim()).toBe('from the agent');
  });

  it("fast-forwards when I'm on the branch with nothing uncommitted", async () => {
    const { server, mine, fetch } = setup();
    await fetch();
    run(mine, 'checkout', '--quiet', 'worklyn/goal-1');
    // The agent adds more to the branch.
    run(server, 'checkout', '--quiet', 'worklyn/goal-1');
    commit(server, 'more.txt', 'more\n');
    run(server, 'checkout', '--quiet', 'main');
    expect(await fetch()).toMatchObject({ ok: true });
    expect(readFileSync(join(mine, 'more.txt'), 'utf8').trim()).toBe('more');
  });

  it('never touches uncommitted changes on that branch', async () => {
    const { mine, fetch } = setup();
    await fetch();
    run(mine, 'checkout', '--quiet', 'worklyn/goal-1');
    writeFileSync(join(mine, 'feature.txt'), 'my edit\n');
    const r = await fetch();
    expect(r.ok).toBe(false);
    expect(r.error).toContain('uncommitted changes');
    expect(readFileSync(join(mine, 'feature.txt'), 'utf8')).toBe('my edit\n');
  });

  it('never drops commits of my own on that branch', async () => {
    const { mine, fetch } = setup();
    await fetch();
    run(mine, 'checkout', '--quiet', 'worklyn/goal-1');
    commit(mine, 'mine.txt', 'mine\n');
    run(mine, 'checkout', '--quiet', 'main');
    const r = await fetch();
    expect(r.ok).toBe(false);
    expect(r.error).toContain("has commits the agent's branch doesn't");
    expect(run(mine, 'log', '--format=%s', '-1', 'worklyn/goal-1')).toBe('mine.txt');
  });

  it('says so when the folder is not a clone', async () => {
    const { fetch } = setup();
    const empty = mkdtempSync(join(tmpdir(), 'worklyn-empty-'));
    expect((await fetch(empty)).error).toContain("isn't a git clone");
    expect((await fetch(join(empty, 'missing'))).error).toContain('There is no folder');
  });
});
