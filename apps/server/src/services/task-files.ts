import { existsSync } from 'node:fs';
import type { TaskDiff, TaskFile } from '@worklyn/shared';
import { git } from '@worklyn/worker';
import { HttpError, notFound } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import type { Scope } from './context.js';
import { getProject } from './projects.js';
import { getTask } from './tasks.js';

/** Files larger than this aren't shown in the viewer. */
const MAX_BYTES = 1024 * 1024;

/**
 * A repository-relative path, or null: no absolute paths, drive letters, `..` or `.git`.
 * Backslashes become slashes, so a Windows agent's paths work too.
 */
export function safeRepoPath(raw: string): string | null {
  const path = raw.trim().replaceAll('\\', '/').replace(/^\.\//, '');
  if (!path || path.length > 500) return null;
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.includes('\0')) return null;
  const parts = path.split('/');
  if (parts.some((p) => p === '..' || p === '' || p === '.git')) return null;
  return path;
}

/** The project file whose path ends with `tail` (shortest first), e.g. a Java package path. */
export function fileEndingWith(files: string[], tail: string): string | null {
  return (
    files
      .filter((f) => f.endsWith(`/${tail}`))
      .sort((a, b) => a.length - b.length || a.localeCompare(b))[0] ?? null
  );
}

/** The 1-based lines of `path` that the diff from base to head added or changed. */
export function changedLinesFrom(diff: string): number[] {
  const lines: number[] = [];
  for (const m of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    for (let i = 0; i < count; i++) lines.push(start + i);
  }
  return lines;
}

async function commitExists(repo: string, ref: string) {
  try {
    await git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/** The branch a task or its goal started from (D226). */
async function startedFrom(
  scope: Scope,
  task: { goalId: string | null; baseBranch: string | null },
  main: string,
): Promise<string> {
  if (!task.goalId) return task.baseBranch ?? main;
  const goal = await scope.db
    .selectFrom('goals')
    .select('base_branch')
    .where('id', '=', task.goalId)
    .where('organization_id', '=', scope.orgId)
    .executeTakeFirst();
  return goal?.base_branch ?? main;
}

/**
 * A file as the task's agent left it (D125): read from the commit its last run pushed, or
 * its branch, in the server's copy of the project. Anyone who may see the task may read it.
 */
export async function readTaskFile(
  scope: Scope,
  repos: ServerRepos,
  taskId: string,
  rawPath: string,
): Promise<TaskFile> {
  const path = safeRepoPath(rawPath);
  if (!path) throw new HttpError(400, 'bad_path', 'That is not a file path in this project');
  const task = await getTask(scope, taskId);
  const project = await getProject(scope, task.projectId);
  const repo = repos.repoDir(project.id);
  if (!existsSync(repo)) throw notFound('Project copy');

  const main = await startedFrom(scope, task, project.defaultBranch);
  const candidates = [
    task.latestExecution?.headSha,
    task.branch ? `refs/heads/${task.branch}` : null,
    main ? `origin/${main}` : null,
  ].filter((r): r is string => Boolean(r));
  let head: string | null = null;
  for (const ref of candidates) {
    if (await commitExists(repo, ref)) {
      head = ref;
      break;
    }
  }
  if (!head) throw notFound('The task’s code');

  const sizeOf = async (p: string) => {
    try {
      return Number((await git(repo, ['cat-file', '-s', `${head}:${p}`])).trim());
    } catch {
      return null;
    }
  };
  // Agents often name a file relative to the folder a command ran in (`cd backend && grep`)
  // or by its package path (Java stack traces): then take the file whose path ends with it.
  let found = path;
  let size = await sizeOf(path);
  if (size === null) {
    const files = (await git(repo, ['ls-tree', '-r', '--name-only', head])).split('\n');
    const match = fileEndingWith(files, path);
    if (match) {
      found = match;
      size = await sizeOf(match);
    }
  }
  if (size === null) {
    const running = task.latestExecution?.status === 'running';
    throw new HttpError(
      404,
      'not_found',
      running
        ? `${path} isn’t in this task’s code yet: what the agent writes arrives when this run finishes.`
        : `${path} isn’t in this task’s code.`,
    );
  }
  if (size > MAX_BYTES) {
    throw new HttpError(413, 'too_large', `${path} is too large to show here (over 1 MB)`);
  }
  const raw = await git(repo, ['show', `${head}:${found}`]);
  const binary = raw.includes('\0');
  const ref = (await git(repo, ['rev-parse', '--short', head])).trim();

  let changedLines: number[] = [];
  if (!binary && main) {
    try {
      const base = await startOf(repo, `origin/${main}`, head);
      if (base) {
        changedLines = changedLinesFrom(
          await git(repo, ['diff', '-U0', '--no-color', base, head, '--', found]),
        );
      }
    } catch {
      /* no common history: show the file without highlights */
    }
  }
  return { path: found, ref, content: binary ? '' : raw, binary, changedLines };
}

/**
 * Where work began, seen from the branch it goes into. Once merged, all of it is in that branch
 * and the two "meet" at the work's own end, so its changes looked empty (D258): then it is where
 * they met just before that merge.
 */
async function startOf(repo: string, into: string, head: string): Promise<string | null> {
  const meet = async (a: string) => (await git(repo, ['merge-base', a, head])).trim() || null;
  const base = await meet(into);
  if (!base || base !== (await git(repo, ['rev-parse', `${head}^{commit}`])).trim()) return base;
  const later = await git(repo, [
    'rev-list',
    '--first-parent',
    '--ancestry-path',
    `${base}..${into}`,
  ]);
  const merge = later.trim().split('\n').pop();
  return merge ? await meet(`${merge}^1`) : base;
}

/** At most this much diff text is sent to the page (the rest is counted as omitted). */
const MAX_DIFF_CHARS = 400_000;

/**
 * The task's changes as a diff (D145), from where it started: the goal branch for a task in a
 * goal (so earlier merged tasks don't show), else the project's default branch.
 */
export async function readTaskDiff(
  scope: Scope,
  repos: ServerRepos,
  taskId: string,
): Promise<TaskDiff> {
  const task = await getTask(scope, taskId);
  const project = await getProject(scope, task.projectId);
  const repo = repos.repoDir(project.id);
  if (!existsSync(repo)) throw notFound('Project copy');
  const head = [task.latestExecution?.headSha, `refs/heads/${task.branch}`].filter(
    (r): r is string => Boolean(r),
  );
  let headRef: string | null = null;
  for (const ref of head) {
    if (await commitExists(repo, ref)) {
      headRef = ref;
      break;
    }
  }
  if (!headRef) throw notFound('The task’s code');

  const goal = task.goalId
    ? await scope.db
        .selectFrom('goals')
        .select(['branch', 'base_branch'])
        .where('id', '=', task.goalId)
        .where('organization_id', '=', scope.orgId)
        .executeTakeFirst()
    : undefined;
  const main = task.baseBranch ?? goal?.base_branch ?? project.defaultBranch;
  const starts = [
    goal?.branch ? `refs/heads/${goal.branch}` : null,
    main ? `origin/${main}` : null,
  ].filter((r): r is string => Boolean(r));
  let base: string | null = null;
  for (const ref of starts) {
    if (!(await commitExists(repo, ref))) continue;
    try {
      base = await startOf(repo, ref, headRef);
    } catch {
      base = null;
    }
    if (base) break;
  }
  if (!base) throw notFound('Where the task started');

  const names = (await git(repo, ['diff', '--name-only', '--no-renames', base, headRef]))
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const files: TaskDiff['files'] = [];
  let used = 0;
  let omitted = 0;
  for (const path of names) {
    const patch = await git(repo, [
      'diff',
      '--no-color',
      '--no-renames',
      base,
      headRef,
      '--',
      path,
    ]);
    const binary = /^Binary files /m.test(patch);
    if (used + patch.length > MAX_DIFF_CHARS) {
      omitted += 1;
      continue;
    }
    used += patch.length;
    files.push({ path, patch: binary ? '' : patch, binary });
  }
  const short = async (ref: string) => (await git(repo, ['rev-parse', '--short', ref])).trim();
  return { base: await short(base), head: await short(headRef), files, omitted };
}
