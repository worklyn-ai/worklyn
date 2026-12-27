import { extname, join } from 'node:path';
import { readFile, realpath, stat } from 'node:fs/promises';
import { sep } from 'node:path';
import { projectLook } from '@worklyn/worker';
import { notFound } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import { idsIn } from './access.js';
import { audit, nowIso, type Scope } from './context.js';
import { readPicture, removePicture, savePicture } from './profile.js';
import { getProject } from './projects.js';

/*
 * A project's logo (D249), so projects are told apart wherever one is named. Kept like profile
 * photos: small, with an id that changes every time, so a browser loads each one only once.
 */

const urlOf = (id: string) => `/api/project-logos/${id}`;

/** Logos of the projects this person can open, by project. */
export async function projectLogos(scope: Scope): Promise<Record<string, string>> {
  const rows = await scope.db
    .selectFrom('projects')
    .select(['id', 'logo_id'])
    .where('organization_id', '=', scope.orgId)
    .where('logo_id', 'is not', null)
    .$if(scope.projects !== null, (q) => q.where('id', 'in', idsIn(scope.projects!)))
    .execute();
  return Object.fromEntries(rows.map((r) => [r.id, urlOf(r.logo_id!)]));
}

/** Sets the logo; null goes back to initials. */
export async function setProjectLogo(
  scope: Scope,
  dataDir: string,
  projectId: string,
  image: string | null,
): Promise<void> {
  await getProject(scope, projectId);
  const { logo_id: previous } = await scope.db
    .selectFrom('projects')
    .select('logo_id')
    .where('id', '=', projectId)
    .executeTakeFirstOrThrow();
  const id = image === null ? null : await savePicture(dataDir, image);
  await scope.db
    .updateTable('projects')
    .set({ logo_id: id, updated_at: nowIso() })
    .where('id', '=', projectId)
    .execute();
  if (previous) await removePicture(dataDir, previous);
  await audit(scope, id ? 'project.logo_updated' : 'project.logo_removed', {
    type: 'project',
    id: projectId,
  });
}

export async function readProjectLogo(scope: Scope, dataDir: string, id: string) {
  if (!Object.values(await projectLogos(scope)).includes(urlOf(id))) throw notFound('Picture');
  return readPicture(dataDir, id);
}

/* ---------- Pictures the project has already ---------- */

const TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};
const MAX = 1024 * 1024;

export async function foundLogos(
  scope: Scope,
  repos: ServerRepos,
  projectId: string,
): Promise<string[]> {
  const project = await getProject(scope, projectId);
  try {
    await repos.prepare(project, { maxAgeMs: 60_000 });
    const look = await projectLook(repos.repoDir(projectId));
    return [...new Set(look.apps.flatMap((a) => a.logos))].slice(0, 8);
  } catch {
    return [];
  }
}

/** One of those pictures; nothing else in the repository can be read this way. */
export async function readFoundLogo(
  scope: Scope,
  repos: ServerRepos,
  projectId: string,
  path: string,
) {
  const type = TYPES[extname(path).toLowerCase()];
  if (!type || !(await foundLogos(scope, repos, projectId)).includes(path)) {
    throw notFound('Picture');
  }
  try {
    const root = await realpath(repos.repoDir(projectId));
    // A link in the repository must not lead out of it.
    const file = await realpath(join(root, path));
    if (!file.startsWith(root + sep) || (await stat(file)).size > MAX) throw notFound('Picture');
    return { bytes: await readFile(file), type };
  } catch {
    throw notFound('Picture');
  }
}
