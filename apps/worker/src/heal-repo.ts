import { existsSync } from 'node:fs';
import { open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/*
 * Repair after a power cut (D256). When a computer loses power or crashes, files that were just
 * written can come back empty or full of zeros. In a git folder that is HEAD, the config, the
 * index or a branch, and from then on every git command says "not a git repository" or "bad
 * object", so the project could never be worked on again. Worklyn's own copies (the server
 * mirror and each machine's cache) are put right here, from git's own log of each branch. They
 * hold work that is nowhere else yet, so they are never just made anew.
 */

type Git = (cwd: string, args: string[]) => Promise<string>;

const SHA = /^[0-9a-f]{40,64}$/;

/** Empty, or only zeros at the start: no git file is ever written like that. */
async function isBlank(path: string): Promise<boolean> {
  const file = await open(path, 'r').catch(() => null);
  if (!file) return false;
  try {
    const { bytesRead, buffer } = await file.read(Buffer.alloc(64), 0, 64, 0);
    return buffer.subarray(0, bytesRead).every((b) => b === 0);
  } finally {
    await file.close();
  }
}

async function filesIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  return entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
}

/** The blank files among those that git can't work without, or that name a commit. */
async function damaged(gitDir: string): Promise<string[]> {
  const names = ['HEAD', 'config', 'index', 'packed-refs', 'ORIG_HEAD'];
  const files = names.map((n) => join(gitDir, n));
  files.push(...(await filesIn(join(gitDir, 'refs'))));
  for (const w of await readdir(join(gitDir, 'worktrees')).catch(() => [])) {
    for (const n of ['HEAD', 'index', 'ORIG_HEAD', 'gitdir', 'commondir']) {
      files.push(join(gitDir, 'worktrees', w, n));
    }
  }
  const found: string[] = [];
  for (const f of files) {
    // A lock is not a branch, and stale ones have their own cleaning (D193).
    if (!f.endsWith('.lock') && (await isBlank(f))) found.push(f);
  }
  // A missing HEAD or config is as bad as a blank one.
  for (const n of ['HEAD', 'config']) {
    if (!existsSync(join(gitDir, n))) found.push(join(gitDir, n));
  }
  return found;
}

/**
 * Put a repository right again after a power cut. Costs a few small reads when all is well.
 * Returns what was damaged, relative to the git folder; empty when nothing was.
 */
export async function healRepo(repo: string, repoUrl: string, git: Git): Promise<string[]> {
  const gitDir = join(repo, '.git');
  if (!existsSync(gitDir)) return [];
  const bad = await damaged(gitDir);
  if (!bad.length) return [];

  // Blank files go first; a branch gets its last good commit back below.
  for (const f of bad) await rm(f, { force: true });
  for (const f of await filesIn(join(gitDir, 'objects'))) {
    if (!f.endsWith('.keep') && (await isBlank(f))) await rm(f, { force: true });
  }

  // `git init` in a repository only makes what is missing. The clone's default branch is known
  // from origin/HEAD; without it, main.
  const origin = await readFile(join(gitDir, 'refs/remotes/origin/HEAD'), 'utf8').catch(() => '');
  const main = /^ref: refs\/remotes\/origin\/(.+)$/m.exec(origin)?.[1]?.trim() ?? 'main';
  await git(repo, ['init', '--quiet', '-b', main]);
  await git(repo, ['config', 'remote.origin.url', repoUrl]);
  await git(repo, ['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*']);

  // Whole: the commit and all it leads to are here.
  const whole = (ref: string) =>
    git(repo, ['rev-list', '--objects', '--quiet', ref, '--']).then(
      () => true,
      () => false,
    );
  /** The newest commit in a log that is still whole. */
  const lastGood = async (log: string): Promise<string | null> => {
    const lines = (await readFile(log, 'utf8').catch(() => '')).split('\n').reverse();
    for (const line of lines) {
      const sha = line.split(' ')[1] ?? '';
      if (SHA.test(sha) && !/^0+$/.test(sha) && (await whole(sha))) return sha;
    }
    return null;
  };

  // Every branch, also one whose commit didn't reach the disk; and one that only has a log left.
  const refs = new Set(
    (await git(repo, ['for-each-ref', '--format=%(refname)']).catch(() => ''))
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
  );
  const logs = join(gitDir, 'logs');
  for (const f of bad) {
    const name = f.slice(gitDir.length + 1).replaceAll('\\', '/');
    if (name.startsWith('refs/') && existsSync(join(logs, name))) refs.add(name);
  }
  if (bad.includes(join(gitDir, 'packed-refs'))) {
    for (const f of await filesIn(join(logs, 'refs'))) {
      refs.add(f.slice(logs.length + 1).replaceAll('\\', '/'));
    }
  }
  const allWhole = await whole('--all');
  for (const ref of refs) {
    if (allWhole && existsSync(join(gitDir, ref))) continue;
    if (ref === 'refs/remotes/origin/HEAD' || (await whole(ref))) continue;
    const sha = await lastGood(join(logs, ref));
    if (sha) {
      await rm(join(gitDir, ref), { force: true });
      await git(repo, ['update-ref', ref, sha]).catch(() => undefined);
    } else {
      // Nothing of it is left here. A fetch brings back what the other side has.
      await rm(join(gitDir, ref), { force: true });
      await git(repo, ['update-ref', '-d', ref]).catch(() => undefined);
    }
  }

  // The list of files is made again from the commit; the files themselves stay as they are.
  await git(repo, ['reset', '--quiet']).catch(() => undefined);
  const worktrees = join(gitDir, 'worktrees');
  for (const w of await readdir(worktrees).catch(() => [])) {
    const own = join(worktrees, w);
    const at = (await readFile(join(own, 'gitdir'), 'utf8').catch(() => '')).trim();
    if (!existsSync(join(own, 'commondir')) && at)
      await writeFile(join(own, 'commondir'), '../..\n');
    if (!existsSync(join(own, 'HEAD')) && at) {
      // Back on the branch it was on, so the unfinished work in it is found and kept (D94).
      const log = await readFile(join(own, 'logs/HEAD'), 'utf8').catch(() => '');
      const on = [...log.matchAll(/checkout: moving from \S+ to (\S+)$/gm)].at(-1)?.[1];
      let head = on && (await whole(`refs/heads/${on}`)) ? `ref: refs/heads/${on}` : null;
      if (!head) {
        // Made with its branch, so nothing was logged: the branch that stands where it stood.
        const sha = await lastGood(join(own, 'logs/HEAD'));
        const args = ['for-each-ref', '--format=%(refname)', `--points-at=${sha}`, 'refs/heads'];
        const at = sha ? (await git(repo, args)).split('\n').filter(Boolean) : [];
        head = at.length === 1 ? `ref: ${at[0]!.trim()}` : sha;
      }
      if (head) await writeFile(join(own, 'HEAD'), `${head}\n`);
    }
    if (at && !existsSync(join(own, 'index'))) {
      await git(dirname(at), ['reset', '--quiet']).catch(() => undefined);
    }
  }
  return bad.map((f) => f.slice(gitDir.length + 1).replaceAll('\\', '/'));
}
