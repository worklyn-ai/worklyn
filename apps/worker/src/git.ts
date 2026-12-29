import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { FileChange } from '@worklyn/shared';
import { healRepo } from './heal-repo.js';
import { clearStaleGitLocks, isLockError } from './stale-locks.js';

/**
 * HTTP headers sent only to specific URL prefixes (e.g. the worker credential for the
 * Worklyn mirror). Passed via GIT_CONFIG_* environment variables, so the secret never
 * appears in process arguments and is never sent to other hosts such as GitHub.
 */
const scopedHeaders = new Map<string, string>();
export function setGitHttpHeader(urlPrefix: string, header: string | null) {
  if (header) scopedHeaders.set(urlPrefix, header);
  else scopedHeaders.delete(urlPrefix);
}

function gitEnv(extra: [string, string][] = []): NodeJS.ProcessEnv {
  // Never block on credential prompts in a background process.
  // GIT_TERMINAL_PROMPT stops terminal prompts; GCM_INTERACTIVE stops Git Credential
  // Manager's sign-in window on Windows.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    // Only real transports: no ext:: (runs a command) or fd:: remotes, also in submodules.
    GIT_ALLOW_PROTOCOL: process.env.GIT_ALLOW_PROTOCOL ?? 'file:git:http:https:ssh',
  };
  const config: [string, string][] = [...scopedHeaders].flatMap(
    ([prefix, header]): [string, string][] => [
      [`http.${prefix}.extraHeader`, header],
      // The Worklyn mirror only takes the worker credential: no credential helper for it.
      [`credential.${prefix}.helper`, ''],
    ],
  );
  // Deep source trees (e.g. Java packages) exceed Windows' 260-character path limit once
  // they sit under a data dir; let git use long paths for every repo it touches.
  if (process.platform === 'win32') config.push(['core.longpaths', 'true']);
  config.push(...extra);
  config.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  if (config.length > 0) env.GIT_CONFIG_COUNT = String(config.length);
  return env;
}

/**
 * When git failed because this computer isn't signed in to the repository's host (a private
 * repository read over HTTPS without saved credentials, or SSH without a key), say how to fix
 * it, in words a person can act on (D138). Other errors are returned as they are.
 */
export function withSignInHint(message: string): string {
  const https =
    /could not read (?:Username|Password) for '(https?:\/\/[^']+)'|Authentication failed for '(https?:\/\/[^/']+)/i.exec(
      message,
    );
  const ssh = /Permission denied \(publickey\)|Host key verification failed/i.test(message);
  const notFound = /Repository not found|remote: Not Found/i.test(message);
  if (!https && !ssh && !notFound) return message;
  let host = 'the git host';
  try {
    if (https) host = new URL(https[1] ?? https[2]!).host;
  } catch {
    /* keep the generic name */
  }
  const fix = ssh
    ? `This computer has no SSH key that ${host} accepts. Add this computer's key to your account there, or use the project's HTTPS address.`
    : `${notFound ? `The address may be wrong, or this computer's git isn't signed in to ${host}` : `This computer's git isn't signed in to ${host}`}, so it can't read a private repository. Sign it in once on this computer: run "git ls-remote <the project's address>" in a terminal and log in when asked (Git Credential Manager)${/gitlab|bitbucket|azure/i.test(host) ? '' : ', or run "gh auth login" then "gh auth setup-git" for GitHub'}. Then try again.`;
  return `${message}\n\n${fix}`;
}

/**
 * Run git without a shell; arguments are passed as an array. `extraConfig` adds config for
 * this one command through the environment (e.g. a per-person auth header), so secrets never
 * appear in process arguments.
 */
export function git(
  cwd: string,
  args: string[],
  timeoutMs = 5 * 60_000,
  extraConfig: [string, string][] = [],
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
        env: gitEnv(extraConfig),
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(
            new Error(
              withSignInHint(
                `git ${args[0]} failed: ${(stderr || err.message).trim().slice(0, 500)}`,
              ),
              // Tells "git said no" from "git never answered".
              { cause: { code: err.code, killed: err.killed } },
            ),
          );
        } else if (child.killed) {
          // Its time was up just as it finished: Node reports success, but the output is lost.
          reject(
            new Error(`git ${args[0]} failed: it took too long`, {
              cause: { code: null, killed: true },
            }),
          );
        } else {
          resolve(stdout);
        }
      },
    );
  });
}

/**
 * The Worklyn mirror needs the worker credential, which only Worklyn's own git calls carry.
 * Tell git in this repo (and its worktrees) not to ask anyone for it, so an IDE or terminal
 * opened on an agent's folder fails quietly instead of showing a sign-in window.
 */
async function noPromptFor(repo: string, repoUrl: string) {
  if (!/^https?:\/\//.test(repoUrl)) return;
  // http://host:5690/git/<project>.git → http://host:5690/git/ (every project's mirror).
  const prefix = repoUrl.replace(/\/[^/]*$/, '/');
  await git(repo, ['config', '--local', `credential.${prefix}.helper`, '']).catch(() => undefined);
}

/** Caches whose remote this process already set, so each task skips those git calls (D105). */
const pointedAt = new Map<string, string>();

/** Clone the project once into the cache, or fetch updates (decision D25). */
export async function prepareRepo(cacheDir: string, repoUrl: string): Promise<void> {
  if (existsSync(cacheDir)) {
    // Keep the cache pointed at the current source (e.g. after moving to the server mirror).
    if (pointedAt.get(cacheDir) !== repoUrl) {
      // Once after each start: a power cut may have left it damaged (D256).
      await healRepo(cacheDir, repoUrl, git);
      // Written only when it differs: a file that isn't written can't be lost in a power cut.
      const url = await git(cacheDir, ['config', '--get', 'remote.origin.url']).catch(() => '');
      if (url.trim() !== repoUrl) {
        await git(cacheDir, ['remote', 'set-url', 'origin', repoUrl]);
        await noPromptFor(cacheDir, repoUrl);
      }
      pointedAt.set(cacheDir, repoUrl);
    }
    // Locks left by an interrupted git command would fail every fetch from now on (D193).
    await clearStaleGitLocks(cacheDir);
    try {
      await git(cacheDir, ['fetch', '--quiet', '--prune', 'origin']);
    } catch (err) {
      if (!isLockError(err instanceof Error ? err.message : String(err))) throw err;
      // Still locked: clear what is more than two minutes old, and try once more.
      await clearStaleGitLocks(cacheDir, 2 * 60_000);
      await git(cacheDir, ['fetch', '--quiet', '--prune', 'origin']);
    }
    await git(cacheDir, ['worktree', 'prune']);
    return;
  }
  pointedAt.delete(cacheDir);
  await mkdir(dirname(cacheDir), { recursive: true });
  try {
    // "--" ends options so a URL can never be read as a git flag.
    await git(dirname(cacheDir), ['clone', '--quiet', '--', repoUrl, cacheDir], 30 * 60_000);
    await noPromptFor(cacheDir, repoUrl);
  } catch (err) {
    // A clone can fail after creating the folder (e.g. checkout errors). Don't leave a
    // half-made copy behind, or every later attempt would "fetch" into a broken repo.
    await rm(cacheDir, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }
}

/** Git answered with this exit code; false when it never answered or couldn't start. */
function gitSaid(err: unknown, code?: number): boolean {
  const why = (err as Error).cause as { code?: unknown; killed?: boolean } | undefined;
  if (typeof why?.code !== 'number' || why.killed) return false;
  return code === undefined || why.code === code;
}

const branchExists = (repo: string, branch: string) => refExists(repo, `refs/heads/${branch}`);

/** Serialize git operations per repository (worktree add, merges) to avoid index lock races. */
const repoLocks = new Map<string, Promise<unknown>>();
export function withRepoLock<T>(repo: string, fn: () => Promise<T>): Promise<T> {
  const previous = repoLocks.get(repo) ?? Promise.resolve();
  const next = previous.then(fn, fn);
  repoLocks.set(
    repo,
    next.catch(() => undefined),
  );
  return next;
}

/** The ref a task branches from and is diffed against (as seen from the mirror). */
export function baseRefFor(defaultBranch: string, goalBranch: string | null): string {
  return `origin/${goalBranch ?? defaultBranch}`;
}

async function refExists(repo: string, ref: string): Promise<boolean> {
  try {
    await git(repo, ['rev-parse', '--verify', '--quiet', ref]);
    return true;
  } catch (err) {
    if (gitSaid(err)) return false;
    throw err;
  }
}

/** Whether `later` holds everything `earlier` does. A git that fails is not a no. */
async function isAncestor(repo: string, earlier: string, later: string): Promise<boolean> {
  try {
    await git(repo, ['merge-base', '--is-ancestor', earlier, later]);
    return true;
  } catch (err) {
    if (gitSaid(err, 1)) return false;
    throw err;
  }
}

/** Create the goal integration branch from origin/<default> the first time it is needed. */
export async function ensureGoalBranch(repo: string, goalBranch: string, defaultBranch: string) {
  if (!(await branchExists(repo, goalBranch))) {
    await git(repo, ['branch', '--quiet', goalBranch, `origin/${defaultBranch}`]);
  }
}

/**
 * Create the task's worktree from the mirror (D47). Rework attempts continue from the
 * branch as stored on the mirror, whichever worker produced it; new branches start from the
 * goal branch (or the default branch for standalone tasks).
 */
export async function createWorktree(opts: {
  repo: string;
  path: string;
  branch: string;
  defaultBranch: string;
  goalBranch: string | null;
}): Promise<Leftover> {
  const { repo, path, branch, defaultBranch, goalBranch } = opts;
  let left: Leftover = { salvaged: false, kept: null };
  if (existsSync(path)) {
    left = await secureLeftoverWork(repo, path, branch);
    if (!left.kept) {
      await git(repo, ['worktree', 'remove', '--force', path]).catch(() => undefined);
    }
  }
  await git(repo, ['worktree', 'prune']);
  await mkdir(dirname(path), { recursive: true });
  const start = (await refExists(repo, `refs/remotes/origin/${branch}`))
    ? `origin/${branch}`
    : baseRefFor(defaultBranch, goalBranch);
  // -B (re)points the local branch at the start ref, discarding stale local state.
  await git(repo, ['worktree', 'add', '--quiet', '-B', branch, path, start]);
  return left;
}

/** What became of work an interrupted run left behind. */
export interface Leftover {
  /** It was committed and published. */
  salvaged: boolean;
  /** It couldn't be saved: the folder was moved here, with everything in it. */
  kept: string | null;
}

/**
 * Save what an interrupted run left, before its folder is used again. When that fails (a file in
 * use, a full disk, a damaged folder) the folder is moved aside, never deleted (D256): it can be
 * the only copy of hours of work.
 */
export async function secureLeftoverWork(
  repo: string,
  path: string,
  branch: string,
): Promise<Leftover> {
  for (let tries = 0; tries < 2; tries++) {
    try {
      return { salvaged: await saveLeftoverWork(repo, path, branch), kept: null };
    } catch {
      // Once more: a virus scanner or an editor often lets go of a file in a moment.
    }
  }
  return { salvaged: false, kept: await setAside(repo, path) };
}

/** Move a checkout out of the way with all that is in it. Null when there was nothing in it. */
async function setAside(repo: string, path: string): Promise<string | null> {
  const names = await readdir(path);
  if (!names.some((n) => n !== '.git')) {
    await rm(path, { recursive: true, force: true });
    return null;
  }
  const kept = join(dirname(path), `kept-${basename(path)}-${Date.now()}`);
  try {
    await rename(path, kept);
  } catch (err) {
    throw new Error(
      `Unfinished work in ${path} could not be saved or moved, so it was left as it is. Close the programs that use this folder, then try again (${(err as Error).message})`,
      { cause: err },
    );
  }
  await git(repo, ['worktree', 'prune']).catch(() => undefined);
  return kept;
}

/**
 * A run on this machine was cut off (crash, power loss, restart) and left work in the task's
 * worktree that never reached the mirror (D94). Commit it and publish it, so the next
 * attempt, here or on any machine, starts from it. Skipped when the branch moved on
 * elsewhere in the meantime: that newer work wins. Returns whether anything was saved.
 */
export async function saveLeftoverWork(
  repo: string,
  worktree: string,
  branch: string,
): Promise<boolean> {
  const current = (await git(worktree, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  if (current !== branch) return false;
  const before = (await git(worktree, ['rev-parse', 'HEAD'])).trim();
  const head = await commitAll(worktree, 'Work saved after an interrupted run');
  const remote = `refs/remotes/origin/${branch}`;
  if (await refExists(repo, remote)) {
    const published = (await git(repo, ['rev-parse', remote])).trim();
    if (published === head) return false;
    if (!(await isAncestor(repo, published, head))) return false;
  } else if (head === before && !(await hasOwnCommits(worktree))) {
    return false;
  }
  await pushBranchToOrigin(worktree, branch);
  return true;
}

/** Whether the branch has commits of its own (not only its starting point). */
async function hasOwnCommits(worktree: string): Promise<boolean> {
  const out = await git(worktree, ['log', '--oneline', '-1', 'HEAD', '--not', '--remotes=origin']);
  return out.trim().length > 0;
}

/* ---------- Reusable task checkouts (D105) ---------- */

/**
 * Files whose change means installed dependencies may be out of date. Matched by name in any
 * folder, so monorepo packages count too.
 */
const LOCKFILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'requirements.txt',
  'Cargo.lock',
  'go.sum',
  'Gemfile.lock',
  'composer.lock',
  'packages.lock.json',
  'pubspec.lock',
  'mix.lock',
]);

/** The branch a checkout is on, or null when it is detached (free for any task). */
export async function checkoutBranch(path: string): Promise<string | null> {
  const name = (await git(path, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  return name === 'HEAD' ? null : name;
}

/**
 * Whether a checkout holds work that never reached the mirror: uncommitted changes, or
 * commits ahead of the published branch. Work the branch already moved past elsewhere
 * doesn't count (newer work wins, as in saveLeftoverWork).
 */
export async function hasUnsavedWork(repo: string, path: string, branch: string) {
  if ((await git(path, ['status', '--porcelain'])).trim()) return true;
  const remote = `refs/remotes/origin/${branch}`;
  if (!(await refExists(repo, remote))) return hasOwnCommits(path);
  const head = (await git(path, ['rev-parse', 'HEAD'])).trim();
  const published = (await git(repo, ['rev-parse', remote])).trim();
  if (head === published) return false;
  return isAncestor(repo, published, head);
}

/**
 * Get a task checkout ready on its branch. A checkout kept from an earlier task is moved to
 * the branch instead of made from scratch: only changed files are written, and ignored files
 * (installed packages, build caches) stay, so the agent doesn't install everything again.
 * Work an interrupted run of this same task left in it is saved first (D94). Returns the
 * lockfiles that changed since the checkout was last used, so the agent knows to reinstall.
 */
export async function prepareTaskCheckout(opts: {
  repo: string;
  path: string;
  branch: string;
  defaultBranch: string;
  goalBranch: string | null;
}): Promise<Leftover & { reused: boolean; changedLockfiles: string[] }> {
  const { repo, path, branch, defaultBranch, goalBranch } = opts;
  let left: Leftover = { salvaged: false, kept: null };
  if (existsSync(join(path, '.git'))) {
    // Never take over another task's unsaved work: it stays until that task runs again.
    // Undefined: git can't say, so nobody knows what is in it.
    const holder = await checkoutBranch(path).catch(() => undefined);
    if (
      holder &&
      holder !== branch &&
      (await hasUnsavedWork(repo, path, holder).catch(() => true))
    ) {
      throw new Error(`This checkout holds unsaved work of ${holder}`);
    }
    if (holder === undefined || holder === branch) {
      left = await secureLeftoverWork(repo, path, branch);
    }
  }
  if (existsSync(join(path, '.git'))) {
    try {
      const before = (await git(path, ['rev-parse', 'HEAD'])).trim();
      // Drop whatever an earlier run left half done (a merge, edits), then switch.
      await git(path, ['merge', '--abort']).catch(() => undefined);
      await git(path, ['reset', '--hard', '--quiet']);
      const start = (await refExists(repo, `refs/remotes/origin/${branch}`))
        ? `origin/${branch}`
        : baseRefFor(defaultBranch, goalBranch);
      await git(path, ['checkout', '--quiet', '--force', '-B', branch, start]);
      // Untracked files go; ignored ones (node_modules, .venv, target/…) stay.
      await git(path, ['clean', '-fdq']);
      const changed = await git(path, ['diff', '--name-only', before, 'HEAD']);
      const changedLockfiles = changed
        .split('\n')
        .map((f) => f.trim())
        .filter((f) => f && LOCKFILES.has(f.split('/').pop()!));
      return { ...left, reused: true, changedLockfiles };
    } catch {
      // Damaged, and nothing in it is needed any more: make it again.
      await git(repo, ['worktree', 'remove', '--force', path]).catch(() => undefined);
      await rm(path, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  const made = await createWorktree({ repo, path, branch, defaultBranch, goalBranch });
  return {
    salvaged: left.salvaged || made.salvaged,
    kept: left.kept ?? made.kept,
    reused: false,
    changedLockfiles: [],
  };
}

/** Let go of the task branch once its work is published, so any task can use the checkout. */
export async function releaseTaskCheckout(path: string): Promise<void> {
  await git(path, ['checkout', '--quiet', '--detach']).catch(() => undefined);
}

/** Worktrees of this repository under a folder, with the branch each is on. */
export async function listWorktrees(
  repo: string,
  under: string,
): Promise<{ path: string; branch: string | null }[]> {
  const out = await git(repo, ['worktree', 'list', '--porcelain']).catch(() => '');
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  // Git reports full paths; the folder may be given in another form (e.g. C:\Users\ABCDEF~1).
  const real = await realpath(under).catch(() => under);
  const prefix = norm(real).replace(/\/?$/, '/');
  const found: { path: string; branch: string | null }[] = [];
  for (const block of out.split(/\n\n+/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1]?.trim();
    if (!path || !norm(path).startsWith(prefix)) continue;
    const ref = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]?.trim() ?? null;
    found.push({ path, branch: ref });
  }
  return found;
}

/**
 * A checkout for chat answers (D95), kept between questions: moved to the latest ref
 * instead of made from scratch each time. Chat agents only read, so nothing in it is ever
 * kept; leftovers are cleaned (ignored files such as installed packages stay).
 */
export async function prepareChatCheckout(repo: string, path: string, ref: string) {
  if (existsSync(join(path, '.git'))) {
    try {
      await git(path, ['checkout', '--quiet', '--force', '--detach', ref]);
      await git(path, ['clean', '-fdq']);
      return;
    } catch {
      // Damaged: make it again.
      await git(repo, ['worktree', 'remove', '--force', path]).catch(() => undefined);
      await rm(path, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  await git(repo, ['worktree', 'prune']);
  await mkdir(dirname(path), { recursive: true });
  await git(repo, ['worktree', 'add', '--quiet', '--detach', path, ref]);
}

/** Publish the task branch to the mirror so the server can merge it. */
export async function pushBranchToOrigin(worktree: string, branch: string): Promise<void> {
  await git(worktree, ['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`], 10 * 60_000);
}

export interface MergeOutcome {
  ok: boolean;
  headSha: string | null;
  conflicts: string[];
  error: string | null;
}

/**
 * Merge an accepted task branch into the goal branch (never into the default branch).
 * Uses a dedicated goal worktree. On conflict the merge is aborted and the files reported.
 */
export async function mergeIntoGoal(opts: {
  repo: string;
  goalWorktree: string;
  goalBranch: string;
  defaultBranch: string;
  taskBranch: string;
  message: string;
}): Promise<MergeOutcome> {
  const { repo, goalWorktree, goalBranch, defaultBranch, taskBranch, message } = opts;
  await ensureGoalBranch(repo, goalBranch, defaultBranch);
  if (!existsSync(goalWorktree)) {
    await git(repo, ['worktree', 'prune']);
    await mkdir(dirname(goalWorktree), { recursive: true });
    await git(repo, ['worktree', 'add', '--quiet', goalWorktree, goalBranch]);
  }
  const identity = ['-c', 'user.name=Worklyn', '-c', 'user.email=worklyn@worklyn.local'];
  try {
    await git(goalWorktree, [
      ...identity,
      'merge',
      '--no-ff',
      '--quiet',
      '-m',
      message,
      taskBranch,
    ]);
  } catch (err) {
    const unmerged = await git(goalWorktree, ['diff', '--name-only', '--diff-filter=U']).catch(
      () => '',
    );
    const conflicts = unmerged
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    await git(goalWorktree, ['merge', '--abort']).catch(() => undefined);
    return {
      ok: false,
      headSha: null,
      conflicts,
      error: conflicts.length ? null : err instanceof Error ? err.message : String(err),
    };
  }
  const headSha = (await git(goalWorktree, ['rev-parse', 'HEAD'])).trim();
  return { ok: true, headSha, conflicts: [], error: null };
}

/** Commit everything the agent changed. Returns the new HEAD sha. */
export async function commitAll(worktree: string, message: string): Promise<string> {
  await git(worktree, ['add', '-A']);
  const status = await git(worktree, ['status', '--porcelain']);
  if (status.trim()) {
    await git(worktree, [
      '-c',
      'user.name=Worklyn Agent',
      '-c',
      'user.email=agent@worklyn.local',
      'commit',
      '--quiet',
      '-m',
      message,
    ]);
  }
  return (await git(worktree, ['rev-parse', 'HEAD'])).trim();
}

/** Files changed on the branch relative to where it forked from its base ref. */
export async function branchChanges(worktree: string, baseRef: string): Promise<FileChange[]> {
  const base = (await git(worktree, ['merge-base', baseRef, 'HEAD'])).trim();
  const out = await git(worktree, ['diff', '--numstat', '-z', base, 'HEAD']);
  // -z: "adds\tdels\tpath\0" (renames use extra NUL-separated paths; keep the new path).
  const changes: FileChange[] = [];
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry) continue;
    const [adds, dels, path] = entry.split('\t');
    let file = path ?? '';
    if (file === '') {
      // rename: next two parts are old and new path
      i += 2;
      file = parts[i] ?? '';
    }
    changes.push({
      path: file,
      additions: adds === '-' ? 0 : Number(adds),
      deletions: dels === '-' ? 0 : Number(dels),
    });
  }
  return changes;
}

const AGENT_IDENTITY = ['-c', 'user.name=Worklyn Agent', '-c', 'user.email=agent@worklyn.local'];
const WORKLYN_IDENTITY = ['-c', 'user.name=Worklyn', '-c', 'user.email=worklyn@worklyn.local'];

async function unmergedFiles(cwd: string): Promise<string[]> {
  const out = await git(cwd, ['diff', '--name-only', '--diff-filter=U']).catch(() => '');
  return out
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Merge the latest goal branch into a task worktree before a conflict-resolution attempt.
 * Clean merges are committed; on conflict the markers stay in the files (and MERGE_HEAD is
 * kept) for the agent to resolve. Returns the conflicting files.
 */
export async function syncWithBranch(worktree: string, branch: string): Promise<string[]> {
  try {
    await git(worktree, [
      ...AGENT_IDENTITY,
      'merge',
      '--no-ff',
      '--quiet',
      '-m',
      `Sync with ${branch}`,
      branch,
    ]);
    return [];
  } catch (err) {
    const conflicts = await unmergedFiles(worktree);
    if (conflicts.length === 0) throw err;
    return conflicts;
  }
}

/** Files (from the list) that still contain git conflict markers. */
export async function filesWithConflictMarkers(
  worktree: string,
  files: string[],
): Promise<string[]> {
  const { readFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const marked: string[] = [];
  for (const file of files) {
    const text = await readFile(join(worktree, file), 'utf8').catch(() => '');
    if (/^(<<<<<<<|>>>>>>>) /m.test(text) || /^=======$/m.test(text)) marked.push(file);
  }
  return marked;
}

/**
 * Which files would conflict if `from` were merged into `into`, without touching a branch or a
 * file (D249). Null when git can't tell (before 2.38).
 */
export function previewMerge(repo: string, into: string, from: string): Promise<string[] | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', into, from],
      {
        cwd: repo,
        timeout: 60_000,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
        env: gitEnv([]),
      },
      (err, stdout) => {
        if (!err) return resolve([]);
        // Exit code 1 is a conflict: the tree's id, then the files.
        if (err.code !== 1) return resolve(null);
        const files = [...new Set(stdout.split('\0').slice(1).filter(Boolean))];
        resolve(files.length ? files : null);
      },
    );
  });
}

/**
 * Bring the checked-out branch up to the remote's (D249). When both moved (goals merged here
 * without pushing, and commits on the remote), the remote's are merged in, so a push works
 * again; if those conflict, it stays as it was.
 */
async function catchUp(repo: string, branch: string): Promise<void> {
  const remote = `origin/${branch}`;
  try {
    await git(repo, ['merge', '--ff-only', '--quiet', remote]);
  } catch {
    try {
      await git(repo, [
        ...WORKLYN_IDENTITY,
        'merge',
        '--no-ff',
        '--quiet',
        '-m',
        `Merge ${remote}`,
        remote,
      ]);
    } catch {
      await git(repo, ['merge', '--abort']).catch(() => undefined);
    }
  }
}

/**
 * Final delivery (D29): merge the goal branch into the default branch in the repository
 * cache, then optionally push it. Conflicts abort cleanly and are reported.
 */
export async function shipGoal(opts: {
  repo: string;
  goalBranch: string;
  defaultBranch: string;
  message: string;
  push: boolean;
}): Promise<MergeOutcome> {
  const { repo, goalBranch, defaultBranch, message, push } = opts;
  // Bring in remote changes when possible, but keep earlier goals that were shipped without
  // pushing (policy "never").
  await git(repo, ['checkout', '--quiet', defaultBranch]);
  await catchUp(repo, defaultBranch);
  try {
    await git(repo, [
      ...WORKLYN_IDENTITY,
      'merge',
      '--no-ff',
      '--quiet',
      '-m',
      message,
      goalBranch,
    ]);
  } catch (err) {
    const conflicts = await unmergedFiles(repo);
    await git(repo, ['merge', '--abort']).catch(() => undefined);
    return {
      ok: false,
      headSha: null,
      conflicts,
      error: conflicts.length ? null : err instanceof Error ? err.message : String(err),
    };
  }
  const headSha = (await git(repo, ['rev-parse', 'HEAD'])).trim();
  if (push) {
    try {
      await git(repo, ['push', '--quiet', 'origin', defaultBranch], 10 * 60_000);
    } catch (err) {
      return {
        ok: false,
        headSha,
        conflicts: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
  return { ok: true, headSha, conflicts: [], error: null };
}

/** Push one branch to origin (e.g. the goal branch, to open a pull request). */
export async function pushBranch(repo: string, branch: string): Promise<MergeOutcome> {
  try {
    // The branch checked out here is one people push to as well: take theirs in first (D249).
    const current = await git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '');
    if (current.trim() === branch) {
      await git(repo, ['fetch', '--quiet', 'origin']);
      await catchUp(repo, branch);
    }
    await git(
      repo,
      ['push', '--quiet', 'origin', `refs/heads/${branch}:refs/heads/${branch}`],
      10 * 60_000,
    );
    const headSha = (await git(repo, ['rev-parse', branch])).trim();
    return { ok: true, headSha, conflicts: [], error: null };
  } catch (err) {
    return {
      ok: false,
      headSha: null,
      conflicts: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
