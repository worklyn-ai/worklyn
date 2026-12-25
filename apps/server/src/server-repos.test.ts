import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { git } from '@worklyn/worker';
import { ServerRepos } from './live/server-repos.js';

/** A "real remote" with one commit on main. */
async function remote() {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-remote-'));
  await git(dir, ['init', '--quiet', '-b', 'main']);
  const commit = async (file: string) => {
    writeFileSync(join(dir, file), `${file}\n`);
    await git(dir, ['add', '-A']);
    await git(dir, ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-qm', file]);
  };
  await commit('README.md');
  return { dir, commit, url: pathToFileURL(dir).href };
}

describe('server mirror refreshes (D105)', () => {
  it('shares one fetch between tasks starting together, and reuses a recent one when asked', async () => {
    const origin = await remote();
    const repos = new ServerRepos(mkdtempSync(join(tmpdir(), 'worklyn-data-')));
    const project = { id: 'p1', repoUrl: origin.url, defaultBranch: 'main' };

    // Two tasks dispatched at once wait for the same refresh.
    const a = repos.prepare(project);
    const b = repos.prepare(project);
    expect(b).toBe(a);
    await Promise.all([a, b]);

    // A new commit upstream: a recent mirror is used as is when that is allowed…
    await origin.commit('new.txt');
    await repos.prepare(project, { maxAgeMs: 60_000 });
    const head = () => git(repos.repoDir('p1'), ['log', '-1', '--format=%s']).then((s) => s.trim());
    expect(await head()).toBe('README.md');
    // …and fetched when work must start from the latest.
    await repos.prepare(project);
    expect(await head()).toBe('new.txt');
  });

  it('knows which goal branches the mirror already has', async () => {
    const origin = await remote();
    const repos = new ServerRepos(mkdtempSync(join(tmpdir(), 'worklyn-data-')));
    const project = { id: 'p2', repoUrl: origin.url, defaultBranch: 'main' };
    expect(await repos.hasBranch('p2', 'worklyn/goal-1')).toBe(false);
    await repos.prepare(project);
    await repos.ensureGoalBranch(project, 'worklyn/goal-1');
    expect(await repos.hasBranch('p2', 'worklyn/goal-1')).toBe(true);
    expect(await repos.hasBranch('p2', 'worklyn/goal-2')).toBe(false);
  });
});

describe('work that goes on from earlier work (D228)', () => {
  it('has both, whatever became of the earlier branch', async () => {
    const origin = await remote();
    const repos = new ServerRepos(mkdtempSync(join(tmpdir(), 'worklyn-data-')));
    const project = { id: 'p-start', repoUrl: origin.url, defaultBranch: 'main' };
    const repo = repos.repoDir(project.id);
    const files = async (ref: string) =>
      (await git(repo, ['ls-tree', '-r', '--name-only', ref])).trim().split('\n').sort();
    const branch = async (name: string, file: string, text = file) => {
      await git(origin.dir, ['checkout', '-q', '-b', name, 'main']);
      writeFileSync(join(origin.dir, file), `${text}\n`);
      await origin.commit(`${name}.txt`);
      await git(origin.dir, ['checkout', '-q', 'main']);
    };
    await branch('old', 'old-work.txt');
    await branch('clash', 'README.md', 'mine');
    writeFileSync(join(origin.dir, 'README.md'), 'theirs\n');
    await origin.commit('new-on-main.txt');
    await repos.prepare(project);

    // Two tasks of one goal at once: made once, whole.
    const start = () => repos.startWith(project, 'worklyn/a', 'main', 'old');
    await Promise.all([start(), start()]);
    const both = ['README.md', 'new-on-main.txt', 'old-work.txt', 'old.txt'];
    expect(await files('worklyn/a')).toEqual(both);
    // One that is there keeps what was done on it.
    const before = await git(repo, ['rev-parse', 'worklyn/a']);
    await repos.startWith(project, 'worklyn/a', 'main', 'clash');
    expect(await git(repo, ['rev-parse', 'worklyn/a'])).toBe(before);

    // They don't fit together: the earlier work as it is.
    await repos.startWith(project, 'worklyn/b', 'main', 'clash');
    expect(await git(repo, ['rev-parse', 'worklyn/b'])).toBe(
      await git(repo, ['rev-parse', 'origin/clash']),
    );
    // Gone, or merged already: nothing to add.
    await repos.startWith(project, 'worklyn/c', 'main', 'gone');
    await repos.startWith(project, 'worklyn/c', 'worklyn/a', 'old');
    expect(await repos.hasBranch(project.id, 'worklyn/c')).toBe(false);

    // Nothing is left behind, and the server's copy stays clean and on main.
    expect((await git(repo, ['worktree', 'list'])).trim().split('\n')).toHaveLength(1);
    expect((await git(repo, ['status', '--porcelain'])).trim()).toBe('');
    expect((await git(repo, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
  });
});

describe('another branch to start from (D226)', () => {
  it('follows the real remote, keeps what is not pushed yet, and says when it is gone', async () => {
    const origin = await remote();
    await git(origin.dir, ['checkout', '-q', '-b', 'release']);
    await origin.commit('one.txt');
    const repos = new ServerRepos(mkdtempSync(join(tmpdir(), 'worklyn-data-')));
    const project = { id: 'p3', repoUrl: origin.url, defaultBranch: 'main' };
    const mirror = repos.repoDir('p3');
    const head = (ref: string) => git(mirror, ['log', '-1', '--format=%s', ref]);
    await repos.prepare(project);
    await repos.ensureBase(project, 'release');
    expect((await head('refs/heads/release')).trim()).toBe('one.txt');
    await origin.commit('two.txt');
    await repos.prepare(project);
    await repos.ensureBase(project, 'release');
    expect((await head('refs/heads/release')).trim()).toBe('two.txt');

    // A goal merged into it here only: still there afterwards, and main stays checked out.
    await repos.ensureGoalBranch({ ...project, defaultBranch: 'release' }, 'worklyn/goal-9');
    await git(mirror, ['checkout', '-q', 'worklyn/goal-9']);
    writeFileSync(join(mirror, 'goal.txt'), 'x\n');
    await git(mirror, ['add', '-A']);
    await git(mirror, ['-c', 'user.name=A', '-c', 'user.email=a@a', 'commit', '-qm', 'goal']);
    await git(mirror, ['checkout', '-q', 'main']);
    const into = { ...project, defaultBranch: 'release' };
    expect(await repos.ship(into, 'worklyn/goal-9', 'Merge goal', false)).toMatchObject({
      ok: true,
    });
    expect((await git(mirror, ['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('main');
    await repos.ensureBase(project, 'release');
    expect((await head('refs/heads/release')).trim()).toBe('Merge goal');

    await expect(repos.ensureBase(project, 'nope')).rejects.toThrow('no longer in the project');
  });
});

describe('local folders get the work (D182)', () => {
  /** A person's folder with main checked out, as Worklyn would track it. */
  async function folder(autosave: boolean) {
    const origin = await remote();
    if (autosave) await git(origin.dir, ['config', 'worklyn.autosave', 'true']);
    const repos = new ServerRepos(mkdtempSync(join(tmpdir(), 'worklyn-data-')));
    const project = {
      id: `p${Math.random()}`.replace('.', ''),
      repoUrl: origin.url,
      defaultBranch: 'main',
    };
    await repos.prepare(project);
    const mirror = repos.repoDir(project.id);
    // A finished goal: one commit on its branch in the mirror.
    await git(mirror, ['checkout', '-q', '-b', 'worklyn/goal-1']);
    writeFileSync(join(mirror, 'feature.txt'), 'done\n');
    await git(mirror, ['add', '-A']);
    await git(mirror, ['-c', 'user.name=A', '-c', 'user.email=a@a', 'commit', '-qm', 'feature']);
    await git(mirror, ['checkout', '-q', 'main']);
    return { origin, repos, project };
  }

  it('brings a shipped goal into the folder that has main checked out', async () => {
    const { origin, repos, project } = await folder(false);
    const result = await repos.ship(project, 'worklyn/goal-1', 'Merge goal', false);
    expect(result).toMatchObject({ ok: true, error: null });
    expect(existsSync(join(origin.dir, 'feature.txt'))).toBe(true);
    const head = await git(origin.dir, ['log', '-1', '--format=%s']);
    expect(head.trim()).toBe('Merge goal');
  });

  it('saves the edits in a folder Worklyn tracks before work starts, and still delivers', async () => {
    const { origin, repos, project } = await folder(true);
    writeFileSync(join(origin.dir, 'README.md'), 'my own edit\n');
    const result = await repos.ship(project, 'worklyn/goal-1', 'Merge goal', false);
    expect(result.ok).toBe(true);
    const log = await git(origin.dir, ['log', '--format=%s', '-3']);
    expect(log).toContain('Your changes, saved by Worklyn');
    expect(readFileSync(join(origin.dir, 'README.md'), 'utf8')).toBe('my own edit\n');
    expect(existsSync(join(origin.dir, 'feature.txt'))).toBe(true);
  });

  it('never commits in a folder people manage themselves, and says how to finish', async () => {
    const { origin, repos, project } = await folder(false);
    // An uncommitted file in the way of the goal's own file.
    writeFileSync(join(origin.dir, 'feature.txt'), 'mine\n');
    const result = await repos.ship(project, 'worklyn/goal-1', 'Merge goal', false);
    expect(result.ok).toBe(false);
    expect(result.headSha).toBeTruthy();
    expect(result.error).toMatch(/^Merged in Worklyn, but your folder wasn't updated/);
    expect(readFileSync(join(origin.dir, 'feature.txt'), 'utf8')).toBe('mine\n');
  });
});

describe('a local project folder that is no longer a repository', () => {
  it('says the .git data is damaged instead of failing on git add', async () => {
    const origin = await remote();
    const repos = new ServerRepos(mkdtempSync(join(tmpdir(), 'worklyn-data-')));
    const project = { id: 'p-broken', repoUrl: origin.url, defaultBranch: 'main' };
    // What a cleanup tool leaves behind: the folders of .git, without its files.
    rmSync(join(origin.dir, '.git', 'HEAD'));
    rmSync(join(origin.dir, '.git', 'config'));
    await expect(repos.prepare(project)).rejects.toThrow(/git data of .* is damaged/);
  });

  it('says so when the .git folder is gone', async () => {
    const origin = await remote();
    const repos = new ServerRepos(mkdtempSync(join(tmpdir(), 'worklyn-data-')));
    rmSync(join(origin.dir, '.git'), { recursive: true, force: true });
    await expect(
      repos.prepare({ id: 'p-plain', repoUrl: origin.url, defaultBranch: 'main' }),
    ).rejects.toThrow(/no longer a git repository/);
  });
});
