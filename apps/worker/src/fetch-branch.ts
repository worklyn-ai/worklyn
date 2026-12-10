import { existsSync } from 'node:fs';
import type { FetchBranchRequest } from '@worklyn/shared';
import { git } from './git.js';

/* ---------- "Put it in my folder" (D127) ---------- */

type Outcome = { ok: boolean; error: string | null; folder: string | null };

const fail = (error: string, folder: string | null = null): Outcome => ({
  ok: false,
  error,
  folder,
});

async function quiet(cwd: string, args: string[]): Promise<string | null> {
  try {
    return (await git(cwd, args)).trim();
  } catch {
    return null;
  }
}

/**
 * Brings a task or goal branch from the Worklyn server into the person's own clone, so they can
 * check it out and run it. Their work is never overwritten:
 * - not on that branch: the local branch is set to the server's (refused if it has commits of
 *   its own that the server's branch doesn't);
 * - on that branch with no uncommitted changes: fast-forward only;
 * - on that branch with uncommitted changes: nothing is touched.
 * The fetched copy also stays at refs/remotes/worklyn/<branch>.
 */
export async function runFetchBranch(
  req: FetchBranchRequest,
  deps: { repoUrlFor: (projectId: string) => string },
): Promise<Outcome> {
  if (!existsSync(req.folder)) return fail(`There is no folder ${req.folder} on this computer.`);
  const top = await quiet(req.folder, ['rev-parse', '--show-toplevel']);
  if (!top) return fail(`${req.folder} isn't a git clone of the project.`);
  if (!(await quiet(top, ['check-ref-format', '--branch', req.branch]))) {
    return fail(`${req.branch} isn't a branch name.`, top);
  }
  const remoteRef = `refs/remotes/worklyn/${req.branch}`;
  try {
    // "--" keeps the URL from ever being read as a flag; the server's credential is added by
    // the worker's git setup, and only for the server's address.
    await git(
      top,
      [
        'fetch',
        '--quiet',
        '--no-tags',
        '--',
        deps.repoUrlFor(req.projectId),
        `+refs/heads/${req.branch}:${remoteRef}`,
      ],
      5 * 60_000,
    );
  } catch (err) {
    return fail(`Couldn't get ${req.branch} from Worklyn: ${(err as Error).message}`, top);
  }

  const current = await quiet(top, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const local = await quiet(top, ['rev-parse', '--verify', '-q', `refs/heads/${req.branch}`]);
  // Commits of their own on that branch that the server's doesn't have are never dropped.
  if (local && (await quiet(top, ['merge-base', '--is-ancestor', local, remoteRef])) === null) {
    return fail(
      `Your ${req.branch} in ${top} has commits the agent's branch doesn't. The agent's version is at worklyn/${req.branch}: compare or merge it yourself.`,
      top,
    );
  }
  if (current === req.branch) {
    const dirty = await quiet(top, ['status', '--porcelain', '--untracked-files=no']);
    if (dirty) {
      return fail(
        `You have uncommitted changes on ${req.branch} in ${top}. Commit or stash them, then try again.`,
        top,
      );
    }
    if ((await quiet(top, ['merge', '--ff-only', '--quiet', remoteRef])) === null) {
      return fail(`Couldn't update ${req.branch} in ${top}.`, top);
    }
    return { ok: true, error: null, folder: top };
  }
  if ((await quiet(top, ['branch', '--force', '--no-track', req.branch, remoteRef])) === null) {
    return fail(`Couldn't create ${req.branch} in ${top}.`, top);
  }
  return { ok: true, error: null, folder: top };
}
