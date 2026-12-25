import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { ProjectBranches } from '@worklyn/shared';
import { HttpError } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import type { Scope } from './context.js';
import { getProject } from './projects.js';

/* Which branch work starts from and goes back into (D226). */

/** A form opened twice in a minute doesn't ask the git host twice. */
const FRESH_MS = 60_000;

/** The project's branches, the newest work first, without the ones Worklyn makes. */
export async function projectBranches(
  scope: Scope,
  repos: ServerRepos,
  projectId: string,
): Promise<ProjectBranches> {
  const project = await getProject(scope, projectId);
  await repos.prepare(project, { maxAgeMs: FRESH_MS });
  return { defaultBranch: project.defaultBranch, branches: await repos.branches(project.id) };
}

/** The chosen branch, checked; null when it is the project's default. */
export async function checkBase(
  scope: Scope,
  repos: ServerRepos,
  projectId: string,
  branch: string | null | undefined,
): Promise<string | null> {
  if (!branch) return null;
  const project = await getProject(scope, projectId);
  if (branch === project.defaultBranch) return null;
  await repos.prepare(project, { maxAgeMs: FRESH_MS });
  if (!(await repos.branches(project.id)).includes(branch)) {
    throw new HttpError(400, 'validation_error', `There is no branch “${branch}”`, [
      { path: 'baseBranch', message: 'This branch is not in the project' },
    ]);
  }
  return branch;
}

/**
 * Earlier work a run goes on with (D228): the branch that gets it, and the branch it is on. A
 * goal's tasks and its plan have it from the goal's branch.
 */
export async function earlierWorkOf(
  db: Kysely<Database>,
  run: { taskId: string; goalBranch: string | null; project: { id: string } },
): Promise<{ into: string; from: string } | null> {
  const tasks = db
    .selectFrom('tasks')
    .leftJoin('goals', 'goals.id', 'tasks.goal_id')
    .select([
      'tasks.kind',
      'tasks.branch',
      'tasks.start_branch',
      'goals.branch as goal_branch',
      'goals.start_branch as goal_start',
    ]);
  const own = await tasks.where('tasks.id', '=', run.taskId).executeTakeFirst();
  if (own && own.kind !== 'chat') {
    if (own.goal_branch)
      return own.goal_start ? { into: own.goal_branch, from: own.goal_start } : null;
    return own.start_branch ? { into: own.branch, from: own.start_branch } : null;
  }
  // A chat about a task that has not started yet makes its branch too.
  if (!run.goalBranch) return null;
  const about = await tasks
    .where('tasks.project_id', '=', run.project.id)
    .where('tasks.branch', '=', run.goalBranch)
    .executeTakeFirst();
  const from = about?.goal_start ?? about?.start_branch;
  return about && from ? { into: about.branch, from } : null;
}

/**
 * The branch a run's work starts from, when it isn't the default: its own, its goal's, or for a
 * chat about a task, that task's (it may be asked about before it started).
 */
export async function baseOfRun(
  db: Kysely<Database>,
  run: { taskId: string; goalBranch: string | null; project: { id: string } },
): Promise<string | null> {
  if (!run.goalBranch) return null;
  const own = await db
    .selectFrom('tasks')
    .leftJoin('goals', 'goals.id', 'tasks.goal_id')
    .select(['tasks.kind', 'tasks.base_branch', 'goals.base_branch as goal_base'])
    .where('tasks.id', '=', run.taskId)
    .executeTakeFirst();
  if (own && own.kind !== 'chat') return own.goal_base ?? own.base_branch;
  const about = await db
    .selectFrom('tasks')
    .leftJoin('goals', 'goals.id', 'tasks.goal_id')
    .select(['tasks.base_branch', 'goals.base_branch as goal_base'])
    .where('tasks.project_id', '=', run.project.id)
    .where('tasks.branch', '=', run.goalBranch)
    .executeTakeFirst();
  return about?.goal_base ?? about?.base_branch ?? null;
}
