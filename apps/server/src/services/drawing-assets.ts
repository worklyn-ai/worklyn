import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { ServerRepos } from '../live/server-repos.js';
import { nowIso } from './context.js';

/*
 * The project's own logo and fonts in a drawing (D254). The AI names the file; Worklyn reads it
 * and keeps it once, and the drawing carries only a short name. So the logo is the real one, the
 * AI never reads or writes it, and the locked frame still loads nothing from anywhere.
 */

const TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};
const MOST = 10;
const MAX_BYTES = 1024 * 1024;

const NAMED = /\bfile:([\w@()[\]. +/-]{1,300}\.[a-z\d]{2,5})(?=["')])/gi;
const KEPT = /\basset:([\da-f]{24})\b/g;

/** Reads pictures and fonts of a project; null for anything else, and outside of it. */
export type ReadProjectFile = (projectId: string, path: string) => Promise<Buffer | null>;

export function projectFileReader(db: Kysely<Database>, repos: ServerRepos): ReadProjectFile {
  return async (projectId, path) => {
    try {
      const row = await db
        .selectFrom('projects')
        .select(['repo_url', 'default_branch'])
        .where('id', '=', projectId)
        .executeTakeFirstOrThrow();
      const project = { id: projectId, repoUrl: row.repo_url, defaultBranch: row.default_branch };
      await repos.prepare(project, { maxAgeMs: 60_000 });
      const root = await realpath(repos.repoDir(projectId));
      // A link in the repository must not lead out of it.
      const file = await realpath(join(root, path));
      if (!file.startsWith(root + sep) || file.startsWith(join(root, '.git') + sep)) return null;
      return (await stat(file)).size <= MAX_BYTES ? await readFile(file) : null;
    } catch {
      return null;
    }
  };
}

/** Keep the files a drawing names, and name them by what is in them. */
export async function keepAssets(
  db: Kysely<Database>,
  project: { id: string; orgId: string },
  html: string,
  read: ReadProjectFile,
): Promise<string> {
  const names = new Map<string, string>();
  for (const path of [...new Set([...html.matchAll(NAMED)].map((m) => m[1]!))].slice(0, MOST)) {
    const mime = TYPES[extname(path).toLowerCase()];
    const bytes = mime ? await read(project.id, path) : null;
    if (!bytes?.length) continue;
    const hash = createHash('sha256').update(project.orgId).update(bytes).digest('hex');
    const id = hash.slice(0, 24);
    await db
      .insertInto('drawing_assets')
      .values({
        id,
        organization_id: project.orgId,
        mime: mime!,
        data: bytes.toString('base64'),
        created_at: nowIso(),
      })
      .onConflict((c) => c.column('id').doNothing())
      .execute();
    names.set(path, `asset:${id}`);
  }
  return html.replace(NAMED, (all, path: string) => names.get(path) ?? all);
}

/** The drawing as it is shown: each kept file in its place. */
export async function withAssets(
  db: Kysely<Database>,
  orgId: string,
  html: string,
): Promise<string> {
  const ids = [...new Set([...html.matchAll(KEPT)].map((m) => m[1]!))].slice(0, 2 * MOST);
  const rows = ids.length
    ? await db
        .selectFrom('drawing_assets')
        .select(['id', 'mime', 'data'])
        .where('organization_id', '=', orgId)
        .where('id', 'in', ids)
        .execute()
    : [];
  const kept = new Map(rows.map((r) => [r.id, `data:${r.mime};base64,${r.data}`]));
  return html.replace(KEPT, (_, id: string) => kept.get(id) ?? 'data:,');
}
