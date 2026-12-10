import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { SetupProjectRequest } from '@worklyn/shared';
import { git } from './git.js';

/* ---------- Set a project up on this computer (D132) ---------- */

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

/** Whether a git clone holds one of the project's first commits, i.e. is that project. */
async function sharesHistory(top: string, roots: string[]): Promise<boolean> {
  if (!roots.length) return true; // nothing to compare with: any clone will do
  for (const root of roots) {
    if ((await quiet(top, ['cat-file', '-e', `${root}^{commit}`])) !== null) return true;
  }
  return false;
}

/** "I already have it": the folder is a git clone of this very project. */
async function check(req: SetupProjectRequest): Promise<Outcome> {
  if (!existsSync(req.folder)) return fail(`There is no folder ${req.folder} on this computer.`);
  const top = await quiet(req.folder, ['rev-parse', '--show-toplevel']);
  if (!top)
    return fail(`${req.folder} isn't a git clone. Choose the project's folder, or get a copy.`);
  if (!(await sharesHistory(top, req.roots))) {
    return fail(
      `${top} is a git clone of another project: it doesn't share this project's history.`,
      top,
    );
  }
  return { ok: true, error: null, folder: top };
}

/**
 * "Get a copy here": clone the project from the Worklyn server (fast, on the local network, no
 * GitHub/GitLab sign-in needed), then point `origin` at the project's real remote so pull, push
 * and pull requests go there with this person's own account. Never writes into a folder that
 * already holds files.
 */
async function clone(
  req: SetupProjectRequest,
  deps: { repoUrlFor: (projectId: string) => string },
): Promise<Outcome> {
  if (!req.name) return fail('A name for the new folder is needed.');
  const parent = resolve(req.folder);
  if (!existsSync(parent) || !statSync(parent).isDirectory()) {
    return fail(`There is no folder ${req.folder} on this computer.`);
  }
  // The name is one folder name, nothing that climbs out of the parent.
  if (basename(req.name) !== req.name || req.name === '.' || req.name === '..') {
    return fail('That is not a folder name.');
  }
  const target = join(parent, req.name);
  if (existsSync(target) && (!statSync(target).isDirectory() || readdirSync(target).length > 0)) {
    return fail(`${target} already exists and isn't empty. Pick another name or folder.`);
  }
  try {
    // "--" keeps the URL from being read as a flag; the server's credential is added by the
    // worker's git setup, for the server's address only.
    await git(
      parent,
      [
        'clone',
        '--quiet',
        ...(req.branch ? ['--branch', req.branch] : []),
        '--',
        deps.repoUrlFor(req.projectId),
        target,
      ],
      30 * 60_000,
    );
  } catch (err) {
    return fail(`Couldn't get a copy from Worklyn: ${(err as Error).message}`);
  }
  // The server's copy needs Worklyn's credential, so it is no use as `origin` afterwards.
  if (req.upstream) {
    await quiet(target, ['remote', 'set-url', 'origin', req.upstream]);
  } else {
    await quiet(target, ['remote', 'remove', 'origin']);
  }
  return { ok: true, error: null, folder: target };
}

export function runSetupProject(
  req: SetupProjectRequest,
  deps: { repoUrlFor: (projectId: string) => string },
): Promise<Outcome> {
  return req.action === 'check' ? check(req) : clone(req, deps);
}
