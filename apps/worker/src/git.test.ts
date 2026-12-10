import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWorktree, prepareRepo } from './git.js';

const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/** A bare "mirror" with one commit on main, like the server's. */
function mirror(): string {
  const src = mkdtempSync(join(tmpdir(), 'worklyn-src-'));
  run(src, 'init', '--quiet', '-b', 'main');
  writeFileSync(join(src, 'README.md'), '# Demo\n');
  run(src, 'add', '-A');
  run(src, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  const bare = mkdtempSync(join(tmpdir(), 'worklyn-mirror-'));
  run(bare, 'clone', '--quiet', '--bare', src, '.');
  return bare;
}

describe('work left by an interrupted run (D94)', () => {
  it('is committed and published before the next attempt starts', async () => {
    const origin = mirror();
    const data = mkdtempSync(join(tmpdir(), 'worklyn-worker-'));
    const repo = join(data, 'repo');
    const worktree = join(data, 'wt');
    const opts = {
      repo,
      path: worktree,
      branch: 'task/x',
      defaultBranch: 'main',
      goalBranch: null,
    };

    await prepareRepo(repo, origin);
    expect(await createWorktree(opts)).toEqual({ salvaged: false });
    // The agent wrote a file, then the machine lost power: nothing committed or pushed.
    writeFileSync(join(worktree, 'half-done.txt'), 'progress\n');

    await prepareRepo(repo, origin);
    expect(await createWorktree(opts)).toEqual({ salvaged: true });
    expect(readFileSync(join(worktree, 'half-done.txt'), 'utf8').trim()).toBe('progress');
    // It's on the mirror too, so any machine can carry on from it.
    expect(run(origin, 'log', '-1', '--format=%s', 'task/x')).toBe(
      'Work saved after an interrupted run',
    );

    // Nothing left over: nothing to save.
    await prepareRepo(repo, origin);
    expect(await createWorktree(opts)).toEqual({ salvaged: false });
  });

  it('gives way when the branch moved on elsewhere', async () => {
    const origin = mirror();
    const data = mkdtempSync(join(tmpdir(), 'worklyn-worker-'));
    const repo = join(data, 'repo');
    const worktree = join(data, 'wt');
    const opts = {
      repo,
      path: worktree,
      branch: 'task/y',
      defaultBranch: 'main',
      goalBranch: null,
    };
    await prepareRepo(repo, origin);
    await createWorktree(opts);
    writeFileSync(join(worktree, 'stale.txt'), 'old\n');

    // Another machine carried on and published newer work in the meantime.
    const other = mkdtempSync(join(tmpdir(), 'worklyn-other-'));
    run(other, 'clone', '--quiet', origin, '.');
    run(other, 'checkout', '--quiet', '-b', 'task/y');
    writeFileSync(join(other, 'newer.txt'), 'new\n');
    run(other, 'add', '-A');
    run(other, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'newer');
    run(other, 'push', '--quiet', 'origin', 'task/y');

    await prepareRepo(repo, origin);
    expect(await createWorktree(opts)).toEqual({ salvaged: false });
    expect(readFileSync(join(worktree, 'newer.txt'), 'utf8').trim()).toBe('new');
    expect(run(origin, 'log', '-1', '--format=%s', 'task/y')).toBe('newer');
  });
});
