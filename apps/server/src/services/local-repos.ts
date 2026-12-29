import { existsSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import type { FolderListing } from '@worklyn/shared';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FolderError, git, listFolders as listFoldersHere } from '@worklyn/worker';
import { gitProblem, HttpError } from '../http/errors.js';

/** A folder path typed by a person: C:\work\repo, D:/work/repo, \\server\share\repo or /home/me/repo. */
export function looksLikeLocalPath(input: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(input) || input.startsWith('\\\\') || input.startsWith('/');
}

/** The folder behind a file:// URL, or null for remote URLs. */
export function localFolderOf(repoUrl: string): string | null {
  if (!repoUrl.startsWith('file://')) return null;
  try {
    return fileURLToPath(repoUrl);
  } catch {
    return null;
  }
}

/** A folder typed or picked by a person, checked to exist on the Worklyn PC. */
function existingFolder(value: string): string {
  const folder = value.startsWith('file://') ? localFolderOf(value) : value;
  if (!folder || !isAbsolute(folder) || !existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new HttpError(400, 'invalid', 'That folder does not exist on the Worklyn PC', [
      { path: 'repoUrl', message: 'Folder not found on the PC that runs Worklyn' },
    ]);
  }
  return folder;
}

/**
 * A question to git about a folder: its answer, or null when git says no. A git that never
 * answers (a very busy computer) is not a no (D256): taken as one, a healthy folder was called
 * damaged, and one with commits could have looked empty and got a commit of unfinished edits.
 */
export async function askGit(
  folder: string,
  args: string[],
  waits: number[] = [15_000, 60_000],
): Promise<string | null> {
  for (const wait of waits) {
    try {
      return (await git(folder, args, wait)).trim();
    } catch (err) {
      const why = (err as Error).cause as { code?: unknown; killed?: boolean } | undefined;
      if (typeof why?.code === 'number' && !why.killed) return null;
      // Not a matter of time: git is missing, or can't be started here.
      if (!why?.killed) throw err;
    }
  }
  throw new HttpError(
    503,
    'git_slow',
    `Git did not answer in time for ${folder}: the computer may be very busy. Try again in a moment.`,
  );
}

/** The repository a folder belongs to: its top folder, or null when it isn't in git. */
async function repositoryOf(folder: string): Promise<string | null> {
  const top = await askGit(folder, ['rev-parse', '--show-toplevel']);
  return top === null ? null : resolve(top);
}

async function isBare(folder: string): Promise<boolean> {
  return (await askGit(folder, ['rev-parse', '--is-bare-repository'])) === 'true';
}

/**
 * A local project's folder must still be a git repository before Worklyn commits to it: a
 * folder that was moved, emptied, or whose .git was deleted or damaged (by a cleanup tool, a
 * sync app or by hand) gets a plain explanation, never git's own "not a git repository".
 */
export async function assertUsableRepository(folder: string): Promise<void> {
  if (!existsSync(folder)) {
    throw new HttpError(
      409,
      'folder_missing',
      `The project folder ${folder} no longer exists. Put it back, or change the project's folder in its settings.`,
    );
  }
  if ((await askGit(folder, ['rev-parse', '--git-dir'])) !== null) return;
  throw new HttpError(
    409,
    'not_a_repository',
    existsSync(join(folder, '.git'))
      ? `The git data of ${folder} is damaged: its .git folder is missing files (HEAD, config), often after a cleanup or sync tool removed them. Restore the folder from a backup, or clone the repository there again.`
      : `${folder} is no longer a git repository: its .git folder was removed. Restore it, or clone the repository there again.`,
  );
}

async function hasCommits(repo: string): Promise<boolean> {
  return (await askGit(repo, ['rev-parse', '--verify', '--quiet', 'HEAD'])) !== null;
}

/* ---------- Plain folders become git repositories (D182) ---------- */

const WORKLYN = ['-c', 'user.name=Worklyn', '-c', 'user.email=worklyn@worklyn.local'];

/** Set in a folder Worklyn put under git: it saves the person's edits before work starts. */
const AUTOSAVE = 'worklyn.autosave';

/** What a folder Worklyn starts tracking leaves out, unless it already has a .gitignore. */
const GITIGNORE = [
  '# Added by Worklyn when it started tracking this folder. Edit it freely.',
  'node_modules/',
  'bower_components/',
  '.venv/',
  'venv/',
  '__pycache__/',
  '*.pyc',
  'dist/',
  'build/',
  'out/',
  'target/',
  'bin/',
  'obj/',
  '.next/',
  '.nuxt/',
  '.gradle/',
  '.idea/',
  '.vs/',
  '*.log',
  '.env',
  '.env.*',
  '.DS_Store',
  'Thumbs.db',
  '',
].join('\n');

/** A drive or the home folder is never a project: everything in it would be committed. */
function assertProjectSized(folder: string) {
  const full = resolve(folder);
  const root = parse(full).root;
  if (full === root || full === resolve(homedir())) {
    throw new HttpError(400, 'invalid', 'Pick the project’s own folder', [
      {
        path: 'repoUrl',
        message: `${full} is a whole ${full === root ? 'drive' : 'home folder'}: pick the folder of one project inside it`,
      },
    ]);
  }
  if (isSystemFolder(full)) {
    throw new HttpError(400, 'invalid', 'Pick the project’s own folder', [
      { path: 'repoUrl', message: `${full} belongs to the system: pick a project’s own folder` },
    ]);
  }
}

/** Folders of the system itself (D256): Worklyn never starts tracking those. */
export function isSystemFolder(folder: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const same = (p: string | undefined) => !!p && relative(p, folder) === '';
  if (same(dirname(homedir()))) return true;
  if (process.platform !== 'win32') {
    return ['/etc', '/usr', '/bin', '/sbin', '/lib', '/var', '/opt', '/tmp', '/dev', '/proc']
      .concat('/System', '/Library', '/Applications')
      .some(same);
  }
  const windows = env.SystemRoot ?? 'C:\\Windows';
  const inside = relative(windows, folder);
  if (!inside.startsWith('..') && !isAbsolute(inside)) return true;
  return [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramData].some(same);
}

/** The first commit of whatever the folder holds, by Worklyn (also for "git init" with no commits). */
async function firstCommit(repo: string, message: string) {
  await git(repo, ['add', '-A'], 10 * 60_000);
  await git(repo, [...WORKLYN, 'commit', '--quiet', '--allow-empty', '-m', message], 10 * 60_000);
}

/**
 * A plain folder becomes a git repository so agents can work in it (D182): a hidden .git
 * folder, a .gitignore if it has none, and one commit of what is there. The files themselves
 * are not changed. Worklyn then saves the person's later edits before work starts.
 */
async function startTracking(folder: string) {
  assertProjectSized(folder);
  await git(folder, ['init', '--quiet'], 60_000);
  await git(folder, ['symbolic-ref', 'HEAD', 'refs/heads/main'], 15_000);
  const ignore = join(folder, '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, GITIGNORE);
  await git(folder, ['config', AUTOSAVE, 'true'], 15_000);
  await firstCommit(folder, 'Start tracking this folder with Worklyn');
}

/**
 * Before work starts in a folder Worklyn put under git (D182): the person's own edits are
 * committed, so agents start from what is really there and results land without conflicts.
 * Folders people manage with git themselves are never committed to.
 */
export async function saveFolderChanges(folder: string, branch: string): Promise<void> {
  if ((await askGit(folder, ['config', '--get', AUTOSAVE])) !== 'true') return;
  const current = await askGit(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (current !== branch) return;
  const changes = (await git(folder, ['status', '--porcelain'], 60_000)).trim();
  if (!changes) return;
  await git(folder, ['add', '-A'], 10 * 60_000);
  await git(
    folder,
    [...WORKLYN, 'commit', '--quiet', '-m', 'Your changes, saved by Worklyn'],
    10 * 60_000,
  );
}

/**
 * A local project folder whose repository has no commits yet gets a first one, so it has a
 * branch to work from (D182).
 */
export async function ensureFirstCommit(folder: string): Promise<void> {
  await assertUsableRepository(folder);
  if (await isBare(folder)) return;
  if (!(await hasCommits(folder))) await firstCommit(folder, 'First commit, made by Worklyn');
}

/**
 * Local projects (D67): a folder on the Worklyn PC becomes a file:// URL. With startTracking
 * (adding or editing a project, D182) a plain folder is put under git and a repository with no
 * commits gets its first one, instead of an error. Remote URLs pass through unchanged.
 */
export async function normalizeRepoUrl(
  input: string,
  options: { startTracking?: boolean } = {},
): Promise<string> {
  const value = input.trim();
  if (!looksLikeLocalPath(value) && !value.startsWith('file://')) return value;
  const folder = existingFolder(value);
  // A bare repository (no working folder) is used as it is.
  if (await isBare(folder)) return pathToFileURL(folder).href;
  let top = await repositoryOf(folder);
  if (!top) {
    if (!options.startTracking) {
      throw new HttpError(400, 'invalid', 'That folder is not a git repository', [
        { path: 'repoUrl', message: 'Not a git repository yet' },
      ]);
    }
    await startTracking(folder);
    top = resolve(folder);
  } else if (options.startTracking && !(await hasCommits(top))) {
    await firstCommit(top, 'First commit, made by Worklyn');
  }
  return pathToFileURL(top).href;
}

export interface RepoInspection {
  /** The URL Worklyn will store (folders become file:// URLs). */
  repoUrl: string;
  local: boolean;
  /** Folder on the Worklyn PC for local projects. */
  folder: string | null;
  /** The local repo's "origin" remote (where pull requests go), if any. */
  upstreamUrl: string | null;
  /** Branch to suggest: the folder's current branch, or the remote's default. */
  defaultBranch: string | null;
  branches: string[];
  /**
   * Local folders (D182): ready, a plain folder Worklyn will put under git, or a repository
   * with no commits that gets a first one.
   */
  git: 'ready' | 'none' | 'no-commits';
  /** The picked folder sits inside this bigger repository, which is what gets used. */
  insideRepo: string | null;
  /** Files changed but not committed in the folder (agents start from the last commit). */
  uncommitted: number;
  /** Why it can't be read from here (D258); null = it can. */
  problem: string | null;
}

/** Look at a repository before adding it, to fill in the form (D67, D182). Changes nothing. */
export async function inspectRepo(input: string): Promise<RepoInspection> {
  const value = input.trim();
  if (looksLikeLocalPath(value) || value.startsWith('file://')) {
    const picked = resolve(existingFolder(value));
    const base = {
      local: true,
      upstreamUrl: null,
      branches: [],
      insideRepo: null,
      uncommitted: 0,
      problem: null,
    };
    if (await isBare(picked)) {
      return {
        ...base,
        repoUrl: pathToFileURL(picked).href,
        folder: picked,
        defaultBranch: null,
        git: 'ready',
      };
    }
    const top = await repositoryOf(picked);
    if (!top) {
      assertProjectSized(picked);
      return {
        ...base,
        repoUrl: pathToFileURL(picked).href,
        folder: picked,
        defaultBranch: 'main',
        git: 'none',
      };
    }
    const current = (
      await git(top, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 15_000).catch(() => '')
    ).trim();
    const branches = (
      await git(top, ['branch', '--format=%(refname:short)'], 15_000).catch(() => '')
    )
      .split('\n')
      .map((b) => b.trim())
      .filter(Boolean);
    const upstream = (
      await git(top, ['remote', 'get-url', 'origin'], 15_000).catch(() => '')
    ).trim();
    const status = await git(top, ['status', '--porcelain'], 60_000).catch(() => '');
    // Real paths: git reports long names, while a picked path may be a short or linked one.
    const real = (x: string) => {
      let r: string;
      try {
        r = realpathSync.native(x);
      } catch {
        r = resolve(x);
      }
      return process.platform === 'win32' ? r.toLowerCase() : r;
    };
    return {
      repoUrl: pathToFileURL(top).href,
      local: true,
      folder: top,
      upstreamUrl: upstream || null,
      defaultBranch: current || branches[0] || null,
      branches,
      git: (await hasCommits(top)) ? 'ready' : 'no-commits',
      insideRepo: real(top) === real(picked) ? null : top,
      uncommitted: status.split('\n').filter((l) => l.trim()).length,
      problem: null,
    };
  }
  const repoUrl = value;
  // Remote: ask for its default branch without cloning (uses this PC's git credentials).
  let problem: string | null = null;
  const out = await git(
    process.cwd(),
    ['ls-remote', '--symref', '--', repoUrl, 'HEAD'],
    30_000,
  ).catch((err: Error) => {
    problem = gitProblem(err, 'owner') ?? err.message;
    return '';
  });
  const head = /ref: refs\/heads\/(\S+)\s+HEAD/.exec(out)?.[1] ?? null;
  return {
    repoUrl,
    local: false,
    folder: null,
    upstreamUrl: null,
    defaultBranch: head,
    branches: [],
    git: 'ready',
    insideRepo: null,
    uncommitted: 0,
    problem,
  };
}

/** A local project's working folder (not a bare repository), or null. */
export async function workingFolderOf(repoUrl: string): Promise<string | null> {
  const folder = localFolderOf(repoUrl);
  if (!folder || !existsSync(folder) || (await isBare(folder))) return null;
  return folder;
}

/**
 * Brings a shipped branch from the mirror into the person's own folder (D182), the way
 * "git pull" would: fast-forward only, and git itself refuses to overwrite edits that aren't
 * committed. Pushing can't do it: git refuses to update the branch a folder has checked out.
 */
export async function deliverToFolder(
  folder: string,
  mirror: string,
  branch: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await git(folder, ['fetch', '--quiet', '--', mirror, `refs/heads/${branch}`], 10 * 60_000);
    const target = (await git(folder, ['rev-parse', 'FETCH_HEAD'], 15_000)).trim();
    const current = (
      await git(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD'], 15_000).catch(() => '')
    ).trim();
    if (current === branch) {
      await git(folder, ['merge', '--ff-only', '--quiet', target], 10 * 60_000);
      return { ok: true };
    }
    const old = (
      await git(folder, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], 15_000).catch(
        () => '',
      )
    ).trim();
    if (old) {
      await git(folder, ['merge-base', '--is-ancestor', old, target], 15_000);
      await git(folder, ['update-ref', `refs/heads/${branch}`, target, old], 15_000);
    } else {
      await git(folder, ['update-ref', `refs/heads/${branch}`, target], 15_000);
    }
    return { ok: true };
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    const why = /would be overwritten|local changes/i.test(text)
      ? `you have changes to the same files that aren't committed. Commit or stash them, then run in ${folder}: git pull "${mirror}" ${branch}`
      : /not possible to fast-forward|is-ancestor|Not possible/i.test(text) || !text
        ? `${branch} in your folder has commits Worklyn doesn't have yet. Run in ${folder}: git pull "${mirror}" ${branch}`
        : text.split('\n')[0];
    return { ok: false, error: `Merged in Worklyn, but your folder wasn't updated: ${why}` };
  }
}

/** Where pull requests for a project go: the local folder's origin, or the project URL. */
export async function upstreamOf(repoUrl: string): Promise<string> {
  const folder = localFolderOf(repoUrl);
  if (!folder) return repoUrl;
  const origin = (
    await git(folder, ['remote', 'get-url', 'origin'], 15_000).catch(() => '')
  ).trim();
  return origin || repoUrl;
}

/* ---------- Folder browser (D79) ---------- */

/**
 * Lists the folders in a folder on the Worklyn PC (owners only), so people can pick a local
 * project instead of typing its path. The same listing a worker gives for its own computer
 * (D128).
 */
export async function listFolders(input: string | null): Promise<FolderListing> {
  try {
    return await listFoldersHere(input);
  } catch (err) {
    if (err instanceof FolderError) {
      throw new HttpError(
        err.status,
        err.status === 400 ? 'invalid' : 'forbidden',
        err.status === 400
          ? 'That folder does not exist on the Worklyn PC'
          : 'Worklyn cannot open that folder',
      );
    }
    throw err;
  }
}
