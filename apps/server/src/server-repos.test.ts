import { mkdtempSync, writeFileSync } from 'node:fs';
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
