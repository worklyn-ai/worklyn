import { existsSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

/*
 * Stale git locks (D193). Git writes a `*.lock` file (and `packed-refs.new` while repacking)
 * for the few moments it changes something, and removes it when done. A git command that is
 * stopped half-way (Worklyn closed during a fetch, a crash, a reboot) leaves them behind, and
 * from then on every git command in that copy fails with "File exists … another git process
 * seems to be running". Worklyn's own copies (the server mirror and each machine's cache) are
 * only touched by Worklyn, so a lock far older than any git command takes is safe to remove.
 */

/** Older than this, a lock is left over: git holds one for seconds, not minutes. */
export const STALE_LOCK_MS = 15 * 60_000;

const isLeftover = (name: string) => name.endsWith('.lock') || name === 'packed-refs.new';

/** The folder that holds a repository's git data: `.git`, or the repository itself if bare. */
function gitDirOf(repo: string): string | null {
  const dotGit = join(repo, '.git');
  if (existsSync(dotGit)) return dotGit;
  return existsSync(join(repo, 'HEAD')) && existsSync(join(repo, 'refs')) ? repo : null;
}

/**
 * Remove git's lock files older than `olderThanMs` from a repository (its refs, worktrees and
 * own files; never its objects). Returns what was removed, relative to the git folder.
 */
export async function clearStaleGitLocks(
  repo: string,
  olderThanMs: number = STALE_LOCK_MS,
): Promise<string[]> {
  const gitDir = gitDirOf(repo);
  if (!gitDir) return [];
  const removed: string[] = [];
  const cutoff = Date.now() - olderThanMs;
  const walk = async (dir: string, rel: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const path = join(dir, e.name);
      const name = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        // Objects hold the history itself and never have these locks worth clearing.
        if (!rel && e.name === 'objects') continue;
        await walk(path, name);
      } else if (isLeftover(e.name)) {
        const info = await stat(path).catch(() => null);
        if (info && info.mtimeMs < cutoff) {
          await rm(path, { force: true }).catch(() => undefined);
          removed.push(name);
        }
      }
    }
  };
  await walk(gitDir, '');
  return removed;
}

/** A git error that a left-over lock causes. */
export function isLockError(message: string): boolean {
  return /\.lock'?:? File exists|packed-refs\.new'?:? File exists|cannot lock ref|another git process seems to be running/i.test(
    message,
  );
}
