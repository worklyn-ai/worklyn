import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createWorktree, prepareRepo, prepareTaskCheckout } from './git.js';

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
    expect(await createWorktree(opts)).toEqual({ salvaged: false, kept: null });
    // The agent wrote a file, then the machine lost power: nothing committed or pushed.
    writeFileSync(join(worktree, 'half-done.txt'), 'progress\n');

    await prepareRepo(repo, origin);
    expect(await createWorktree(opts)).toEqual({ salvaged: true, kept: null });
    expect(readFileSync(join(worktree, 'half-done.txt'), 'utf8').trim()).toBe('progress');
    // It's on the mirror too, so any machine can carry on from it.
    expect(run(origin, 'log', '-1', '--format=%s', 'task/x')).toBe(
      'Work saved after an interrupted run',
    );

    // Nothing left over: nothing to save.
    await prepareRepo(repo, origin);
    expect(await createWorktree(opts)).toEqual({ salvaged: false, kept: null });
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
    expect(await createWorktree(opts)).toEqual({ salvaged: false, kept: null });
    expect(readFileSync(join(worktree, 'newer.txt'), 'utf8').trim()).toBe('new');
    expect(run(origin, 'log', '-1', '--format=%s', 'task/y')).toBe('newer');
  });

  it('is moved aside, never deleted, when it cannot be saved (D256)', async () => {
    const origin = mirror();
    const data = mkdtempSync(join(tmpdir(), 'worklyn-worker-'));
    const repo = join(data, 'repo');
    const path = join(data, 'checkouts', 'p-0');
    const opts = { repo, path, branch: 'task/z', defaultBranch: 'main', goalBranch: null };
    await prepareRepo(repo, origin);
    await prepareTaskCheckout(opts);
    writeFileSync(join(path, 'hours.txt'), 'hours of work\n');
    // Publishing it fails.
    run(repo, 'remote', 'set-url', '--push', 'origin', join(data, 'nowhere'));
    const first = await prepareTaskCheckout(opts);
    expect(first).toMatchObject({ salvaged: false, reused: false });
    expect(readFileSync(join(first.kept!, 'hours.txt'), 'utf8').trim()).toBe('hours of work');
    // The task itself can go on in a clean folder.
    expect(existsSync(join(path, 'README.md'))).toBe(true);
    expect(existsSync(join(path, 'hours.txt'))).toBe(false);

    // Git can't read the folder at all any more.
    writeFileSync(join(path, 'more.txt'), 'more work\n');
    rmSync(join(path, '.git')); // hidden on Windows: it can't be written over
    writeFileSync(join(path, '.git'), '');
    const second = await prepareTaskCheckout(opts);
    expect(readFileSync(join(second.kept!, 'more.txt'), 'utf8').trim()).toBe('more work');
    expect(existsSync(join(path, 'README.md'))).toBe(true);
  });
});
