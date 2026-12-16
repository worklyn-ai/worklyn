import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { git, prepareRepo } from './git.js';
import { clearStaleGitLocks, isLockError } from './stale-locks.js';

/** A source repository with a few branches, and a cache cloned from it. */
async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'worklyn-locks-'));
  const source = join(root, 'source');
  mkdirSync(source);
  await git(source, ['init', '--quiet', '-b', 'main']);
  writeFileSync(join(source, 'README.md'), '# Demo\n');
  await git(source, ['add', '-A']);
  await git(source, ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  for (const b of ['feature/top-nav', 'pr-306']) await git(source, ['branch', b]);
  const url = pathToFileURL(source).href;
  const cache = join(root, 'cache');
  await prepareRepo(cache, url);
  return { source, url, cache };
}

/** Leave a file behind as an interrupted git command would, `ageMs` ago. */
function leave(path: string, ageMs: number) {
  writeFileSync(path, '');
  const when = new Date(Date.now() - ageMs);
  utimesSync(path, when, when);
}

const HOUR = 60 * 60_000;

describe('stale git locks (D193)', () => {
  it('removes old locks and packed-refs.new, and keeps fresh ones', async () => {
    const { cache } = await setup();
    const dir = join(cache, '.git');
    mkdirSync(join(dir, 'refs', 'remotes', 'origin', 'feature'), { recursive: true });
    leave(join(dir, 'packed-refs.lock'), 12 * 24 * HOUR);
    leave(join(dir, 'packed-refs.new'), 12 * 24 * HOUR);
    leave(join(dir, 'refs', 'remotes', 'origin', 'feature', 'top-nav.lock'), 12 * 24 * HOUR);
    leave(join(dir, 'index.lock'), 60_000);
    const removed = await clearStaleGitLocks(cache);
    expect(removed.sort()).toEqual([
      'packed-refs.lock',
      'packed-refs.new',
      'refs/remotes/origin/feature/top-nav.lock',
    ]);
    // A lock a minute old may belong to git running right now: it stays.
    expect(existsSync(join(dir, 'index.lock'))).toBe(true);
  });

  it('lets a fetch run again in a copy an interrupted git command left locked', async () => {
    const { source, url, cache } = await setup();
    const dir = join(cache, '.git');
    leave(join(dir, 'packed-refs.lock'), 7 * 24 * HOUR);
    leave(join(dir, 'packed-refs.new'), 7 * 24 * HOUR);
    // A branch is deleted upstream, so the fetch has to prune (and rewrite packed-refs).
    await git(source, ['branch', '-D', 'pr-306']);
    await git(source, ['branch', 'pr-400']);
    await prepareRepo(cache, url);
    const refs = await git(cache, ['for-each-ref', '--format=%(refname)', 'refs/remotes']);
    expect(refs).toContain('refs/remotes/origin/pr-400');
    expect(refs).not.toContain('refs/remotes/origin/pr-306');
  });

  it('knows the errors a left-over lock causes', () => {
    expect(
      isLockError(
        "error: cannot lock ref 'refs/remotes/origin/x': Unable to create '/r/.git/refs/remotes/origin/x.lock': File exists.",
      ),
    ).toBe(true);
    expect(
      isLockError(
        'fatal: unable to write new packed-refs: unable to create file /r/.git/packed-refs.new: File exists',
      ),
    ).toBe(true);
    expect(isLockError('fatal: repository not found')).toBe(false);
  });
});
