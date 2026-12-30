import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createWorktree, git, prepareRepo, prepareTaskCheckout } from './git.js';
import { healRepo } from './heal-repo.js';

const me = ['-c', 'user.name=T', '-c', 'user.email=t@t'];
const TASK = 'worklyn/sam/task-1';

/** What a power cut leaves: the same size, only zeros. */
const zero = (path: string) => writeFileSync(path, Buffer.alloc(statSync(path).size));

/** A copy with a branch that is nowhere else, and a task's unfinished work. */
async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'worklyn-heal-'));
  const [source, cache, checkout] = ['source', 'cache', 'checkout'].map((d) => join(root, d)) as [
    string,
    string,
    string,
  ];
  await git(root, ['init', '--quiet', '-b', 'main', source]);
  writeFileSync(join(source, 'README.md'), '# Demo\n');
  await git(source, ['add', '-A']);
  await git(source, [...me, 'commit', '-qm', 'init']);
  const url = pathToFileURL(source).href;
  await prepareRepo(cache, url);
  await createWorktree({
    repo: cache,
    path: checkout,
    branch: TASK,
    defaultBranch: 'main',
    goalBranch: null,
  });
  writeFileSync(join(checkout, 'done.txt'), 'done\n');
  await git(checkout, ['add', '-A']);
  await git(checkout, [...me, 'commit', '-qm', 'done']);
  const head = (await git(cache, ['rev-parse', TASK])).trim();
  writeFileSync(join(checkout, 'half.txt'), 'half\n');
  return { source, url, cache, checkout, head, dot: join(cache, '.git') };
}

describe('repair after a power cut (D256)', () => {
  it('leaves a healthy copy alone', async () => {
    const { cache, url } = await setup();
    expect(await healRepo(cache, url, git)).toEqual([]);
  });

  it('brings back HEAD, the config, the index and a branch that is nowhere else', async () => {
    const { cache, url, head, dot, checkout } = await setup();
    const own = join(dot, 'worktrees', 'checkout');
    for (const f of ['HEAD', 'config', 'index', `refs/heads/${TASK}`]) zero(join(dot, f));
    zero(join(own, 'HEAD'));
    zero(join(own, 'index'));
    await expect(git(cache, ['status'])).rejects.toThrow('not a git repository');

    expect((await healRepo(cache, url, git)).length).toBe(6);

    expect((await git(cache, ['rev-parse', TASK])).trim()).toBe(head);
    expect((await git(cache, ['status', '--porcelain', '-b'])).trim()).toContain('## main');
    await git(cache, ['fetch', '--quiet', 'origin']);
    await git(cache, ['fsck', '--no-dangling']);
    // The task goes on with its unfinished work.
    expect((await git(checkout, ['status', '--porcelain'])).trim()).toBe('?? half.txt');
    const next = await prepareTaskCheckout({
      repo: cache,
      path: checkout,
      branch: TASK,
      defaultBranch: 'main',
      goalBranch: null,
    });
    expect(next.reused).toBe(true);
    expect(readFileSync(join(checkout, 'half.txt'), 'utf8')).toBe('half\n');
  });

  it('goes back to the last whole commit when the newest one was lost', async () => {
    const { cache, url, dot, checkout, head } = await setup();
    await git(checkout, ['add', '-A']);
    await git(checkout, [...me, 'commit', '-qm', 'lost']);
    const lost = (await git(checkout, ['rev-parse', 'HEAD'])).trim();
    const object = join(dot, 'objects', lost.slice(0, 2), lost.slice(2));
    rmSync(object, { force: true });
    writeFileSync(object, '');
    zero(join(dot, 'index'));
    await healRepo(cache, url, git);
    expect((await git(cache, ['rev-parse', TASK])).trim()).toBe(head);
  });

  it('works on a missing HEAD', async () => {
    const { cache, url, dot } = await setup();
    rmSync(join(dot, 'HEAD'));
    await healRepo(cache, url, git);
    expect((await git(cache, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
  });
});
