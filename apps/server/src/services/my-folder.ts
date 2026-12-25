import { canOpen } from './access.js';
import type { MyFolder, ProjectSource } from '@worklyn/shared';
import { git } from '@worklyn/worker';
import { HttpError } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import type { WorkerHub } from '../live/worker-hub.js';
import type { Scope } from './context.js';
import { localFolderOf, upstreamOf } from './local-repos.js';
import { getProject } from './projects.js';
import { noOwnWorker } from './workers.js';

/* ---------- Set a project up on your own computer (D132) ---------- */

/**
 * A remote people can clone or push to, never with a password or token in it: `null` for a
 * folder on the Worklyn PC (nobody else can reach it) or anything that isn't a git remote.
 */
export function safeUpstream(url: string): string | null {
  const u = url.trim();
  if (!u || localFolderOf(u) || u.startsWith('file:')) return null;
  // git@host:group/repo.git and ssh://… carry keys, not passwords: shown as they are.
  if (/^[\w.-]+@[\w.-]+:/.test(u)) return u;
  try {
    const parsed = new URL(u);
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(parsed.protocol)) return null;
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

/** A folder name from a project name: "my app!" → "my-app". */
export const folderNameFor = (name: string) =>
  name
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'project';

/** The project's first commits: any clone of it holds one of them. */
async function rootsOf(
  repos: ServerRepos,
  project: { id: string; repoUrl: string; defaultBranch: string },
) {
  await repos.prepare(project, { maxAgeMs: 10 * 60_000 });
  const repo = repos.repoDir(project.id);
  for (const ref of [`origin/${project.defaultBranch}`, 'HEAD']) {
    try {
      const out = await git(repo, ['rev-list', '--max-parents=0', ref]);
      return out
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 20);
    } catch {
      /* try the next */
    }
  }
  return [];
}

export async function projectSource(scope: Scope, projectId: string): Promise<ProjectSource> {
  const project = await getProject(scope, projectId);
  return {
    upstream: safeUpstream(await upstreamOf(project.repoUrl)),
    defaultBranch: project.defaultBranch,
    name: folderNameFor(project.name),
  };
}

const noWorker = (scope: Scope) => noOwnWorker(scope, 'to set the project up there');

/** "I already have it": your worker checks the folder is a clone of this project. */
export async function checkMyFolder(
  scope: Scope,
  repos: ServerRepos,
  hub: Pick<WorkerHub, 'setupProjectOn'>,
  projectId: string,
  folder: string,
): Promise<MyFolder> {
  const project = await getProject(scope, projectId);
  if (!scope.actor.id) throw await noWorker(scope);
  const result = await hub.setupProjectOn(scope.actor.id, {
    projectId,
    action: 'check',
    folder,
    name: null,
    roots: await rootsOf(repos, project),
    upstream: null,
    branch: project.defaultBranch,
  });
  if (!result) throw await noWorker(scope);
  if (!result.ok) throw new HttpError(409, 'not_this_project', result.error ?? 'Not this project');
  const checked = result.folder ?? folder;
  await saveMyFolder(scope, projectId, checked);
  return { folder: checked };
}

/** "Get a copy here": your worker clones the project from this server into a new folder. */
export async function cloneMyFolder(
  scope: Scope,
  repos: ServerRepos,
  hub: Pick<WorkerHub, 'setupProjectOn'>,
  projectId: string,
  parent: string,
  name: string,
): Promise<MyFolder> {
  const project = await getProject(scope, projectId);
  if (!scope.actor.id) throw await noWorker(scope);
  await repos.prepare(project, { maxAgeMs: 10 * 60_000 });
  const result = await hub.setupProjectOn(scope.actor.id, {
    projectId,
    action: 'clone',
    folder: parent,
    name,
    roots: [],
    upstream: safeUpstream(await upstreamOf(project.repoUrl)),
    branch: project.defaultBranch,
  });
  if (!result) throw await noWorker(scope);
  if (!result.ok) throw new HttpError(409, 'clone_failed', result.error ?? 'Could not get a copy');
  const made = result.folder ?? parent;
  await saveMyFolder(scope, projectId, made);
  return { folder: made };
}

/* ---------- Where each person has the project (D134) ---------- */

/** Remember where this person has the project, for every browser and address they use. */
export async function saveMyFolder(scope: Scope, projectId: string, folder: string | null) {
  if (!scope.actor.id) return;
  await getProject(scope, projectId);
  const userId = scope.actor.id;
  if (folder === null) {
    await scope.db
      .deleteFrom('project_folders')
      .where('user_id', '=', userId)
      .where('project_id', '=', projectId)
      .execute();
    return;
  }
  const now = new Date().toISOString();
  await scope.db
    .insertInto('project_folders')
    .values({ user_id: userId, project_id: projectId, folder, updated_at: now })
    .onConflict((oc) =>
      oc.columns(['user_id', 'project_id']).doUpdateSet({ folder, updated_at: now }),
    )
    .execute();
}

/** This person's project folders in this workspace. */
export async function myFolders(scope: Scope): Promise<Record<string, string>> {
  if (!scope.actor.id) return {};
  const rows = await scope.db
    .selectFrom('project_folders')
    .innerJoin('projects', 'projects.id', 'project_folders.project_id')
    .select(['project_folders.project_id', 'project_folders.folder'])
    .where('project_folders.user_id', '=', scope.actor.id)
    .where('projects.organization_id', '=', scope.orgId)
    .execute();
  return Object.fromEntries(
    rows.filter((r) => canOpen(scope, r.project_id)).map((r) => [r.project_id, r.folder]),
  );
}
