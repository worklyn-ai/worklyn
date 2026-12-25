import { createHash, randomBytes } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { CreatedShareLink, ShareLink, SharedTask, SharedView, Task } from '@worklyn/shared';
import { HttpError, notFound } from '../http/errors.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { getGoal } from './goals.js';
import type { ServerRepos } from '../live/server-repos.js';
import { readTaskDiff } from './task-files.js';
import { getTask } from './tasks.js';

/**
 * Read-only guest links (D150): show one work task or goal to someone without an account, until
 * the link expires or is removed. Only a hash of the link is kept. Chats are never shared.
 */
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const MAX_PATCH = 200_000;
export type ShareKind = 'task' | 'goal';

/** The subject exists, this person can see it, and it may be shared. */
async function checkSubject(scope: Scope, kind: ShareKind, id: string) {
  if (kind === 'task') {
    const task = await getTask(scope, id);
    if (task.kind !== 'work')
      throw new HttpError(400, 'not_shareable', 'Only work tasks can be shared');
  } else {
    await getGoal(scope, id);
  }
}

export async function listShareLinks(
  scope: Scope,
  kind: ShareKind,
  id: string,
): Promise<ShareLink[]> {
  await checkSubject(scope, kind, id);
  const rows = await scope.db
    .selectFrom('share_links')
    .leftJoin('users', 'users.id', 'share_links.created_by')
    .select([
      'share_links.id',
      'share_links.created_at',
      'share_links.expires_at',
      'share_links.views',
      'users.name as by',
    ])
    .where('share_links.organization_id', '=', scope.orgId)
    .where('share_links.kind', '=', kind)
    .where('share_links.subject_id', '=', id)
    .where('share_links.expires_at', '>', nowIso())
    .orderBy('share_links.created_at', 'desc')
    .execute();
  return rows.map((r) => ({
    id: r.id,
    createdBy: r.by ?? null,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    views: Number(r.views),
  }));
}

export async function createShareLink(
  scope: Scope,
  kind: ShareKind,
  id: string,
  days: number,
): Promise<CreatedShareLink> {
  await checkSubject(scope, kind, id);
  const token = randomBytes(24).toString('base64url');
  const now = nowIso();
  const row = {
    id: newId(),
    organization_id: scope.orgId,
    kind,
    subject_id: id,
    token_hash: hash(token),
    created_by: scope.actor.id,
    created_at: now,
    expires_at: new Date(Date.now() + days * 86_400_000).toISOString(),
  };
  await scope.db.insertInto('share_links').values(row).execute();
  await audit(scope, 'share_link.created', { type: kind, id }, { days });
  return {
    id: row.id,
    createdBy: null,
    createdAt: now,
    expiresAt: row.expires_at,
    views: 0,
    token,
  };
}

export async function deleteShareLink(scope: Scope, linkId: string): Promise<void> {
  const res = await scope.db
    .deleteFrom('share_links')
    .where('id', '=', linkId)
    .where('organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!res.numDeletedRows) throw notFound('Link');
  await audit(scope, 'share_link.deleted', { type: 'share_link', id: linkId });
}

async function sharedTask(
  scope: Scope,
  repos: ServerRepos,
  t: Task,
  withPatch: boolean,
): Promise<SharedTask> {
  const e = t.latestExecution;
  let patch: string | null = null;
  if (withPatch && e?.headSha) {
    try {
      const diff = await readTaskDiff(scope, repos, t.id);
      patch =
        diff.files
          .map((f) => f.patch)
          .join('\n')
          .slice(0, MAX_PATCH) || null;
    } catch {
      patch = null;
    }
  }
  return {
    title: t.title,
    description: t.description,
    status: t.status,
    summary: e?.summary ?? null,
    changes: (e?.changes ?? []).map((c) => ({
      path: c.path,
      additions: c.additions,
      deletions: c.deletions,
    })),
    patch,
  };
}

/** What a guest link shows, or a 404 when it's unknown, removed or expired. */
export async function openShareLink(
  db: Kysely<Database>,
  repos: ServerRepos,
  token: string,
): Promise<SharedView> {
  const row = await db
    .selectFrom('share_links')
    .innerJoin('organizations', 'organizations.id', 'share_links.organization_id')
    .select([
      'share_links.id',
      'share_links.kind',
      'share_links.subject_id',
      'share_links.expires_at',
      'share_links.organization_id',
      'organizations.name as workspace',
    ])
    .where('share_links.token_hash', '=', hash(token))
    .executeTakeFirst();
  if (!row || row.expires_at <= nowIso()) throw notFound('Link');
  await db
    .updateTable('share_links')
    .set((eb) => ({ views: eb('views', '+', 1) }))
    .where('id', '=', row.id)
    .execute();
  const scope: Scope = {
    db,
    orgId: row.organization_id,
    actor: { type: 'system', id: null },
    projects: null,
  };
  if (row.kind === 'task') {
    const t = await getTask(scope, row.subject_id);
    if (t.kind !== 'work') throw notFound('Link');
    return {
      kind: 'task',
      workspace: row.workspace,
      project: t.projectName,
      title: t.title,
      status: t.status,
      updatedAt: t.updatedAt,
      expiresAt: row.expires_at,
      task: await sharedTask(scope, repos, t, true),
      goal: null,
    };
  }
  const g = await getGoal(scope, row.subject_id);
  const work = g.tasks.filter((t) => t.kind === 'work');
  return {
    kind: 'goal',
    workspace: row.workspace,
    project: g.projectName,
    title: g.title,
    status: g.status,
    updatedAt: g.updatedAt,
    expiresAt: row.expires_at,
    task: null,
    goal: {
      prompt: g.prompt,
      progress: g.progress,
      tasks: await Promise.all(work.map((t) => sharedTask(scope, repos, t, false))),
    },
  };
}
