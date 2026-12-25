import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { Assignment } from '@worklyn/shared';
import type { ServerRepos } from '../live/server-repos.js';
import { opens, projectsOf } from './access.js';
import { refreshSnapshot } from './folder-snapshots.js';

/*
 * Reference projects (D163): other projects of the workspace that agents may read, read only,
 * while they work on a project, e.g. the legacy system it replaces. Only the server needs the
 * reference repository (its mirror, like any project); each machine keeps one read-only copy,
 * fetched from the mirror the first time and then only when the reference's branch moved.
 */

/** How stale the server's copy of a reference may be when work starts. */
const MAX_AGE_MS = 5 * 60_000;
/** Work never waits longer than this for a reference: the machine uses what the mirror has. */
const HEAD_WAIT_MS = 15_000;

const ids = (json: string | null): string[] => {
  try {
    const parsed: unknown = json ? JSON.parse(json) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

/** The commit a reference's mirror is at, refreshed at most every few minutes; null if slow. */
function headWithin(
  repos: ServerRepos,
  ref: { id: string; repoUrl: string; defaultBranch: string },
) {
  return Promise.race([
    // A plain folder's copy first (D163); when it changed, the mirror fetches it right away.
    refreshSnapshot(repos, ref.repoUrl).then((changed) =>
      repos.headOf(ref, changed ? 1 : MAX_AGE_MS),
    ),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), HEAD_WAIT_MS).unref()),
  ]);
}

/** A project's references, for a run: who they are and which commit to show. */
export async function referencesFor(
  db: Kysely<Database>,
  repos: ServerRepos,
  projectId: string,
  /** Whose machine reads them; null: a shared one. */
  ownerUserId: string | null = null,
): Promise<Assignment['references']> {
  const project = await db
    .selectFrom('projects')
    .select(['organization_id', 'reference_ids'])
    .where('id', '=', projectId)
    .executeTakeFirst();
  // Not those the machine's owner can't open (D217): they would be on their disk.
  const open = await projectsOf(db, ownerUserId);
  const wanted = ids(project?.reference_ids ?? null).filter((id) => opens(open, id));
  if (!project || !wanted.length) return [];
  const rows = await db
    .selectFrom('projects')
    .select(['id', 'name', 'repo_url', 'default_branch'])
    .where('organization_id', '=', project.organization_id)
    .where('id', 'in', wanted)
    .execute();
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      name: r.name,
      defaultBranch: r.default_branch,
      head: await headWithin(repos, {
        id: r.id,
        repoUrl: r.repo_url,
        defaultBranch: r.default_branch,
      }).catch(() => null),
    })),
  );
}

/** Get the server's copies of new references ready, so the first run doesn't wait on them. */
export function warmReferences(
  db: Kysely<Database>,
  repos: ServerRepos,
  orgId: string,
  referenceIds: string[],
): void {
  if (!referenceIds.length) return;
  void db
    .selectFrom('projects')
    .select(['id', 'repo_url', 'default_branch'])
    .where('organization_id', '=', orgId)
    .where('id', 'in', referenceIds)
    .execute()
    .then((rows) =>
      Promise.all(
        rows.map((r) =>
          repos
            .prepare({ id: r.id, repoUrl: r.repo_url, defaultBranch: r.default_branch })
            .catch(() => undefined),
        ),
      ),
    )
    .catch(() => undefined);
}
