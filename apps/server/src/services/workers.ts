import type { EngineId } from '@worklyn/shared';
import { storedEngines } from './ai.js';
import { createHash, randomBytes } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database, WorkerRow } from '@worklyn/db';
import type { Worker } from '@worklyn/shared';
import { HttpError } from '../http/errors.js';
import { newId, nowIso, type Scope } from './context.js';

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newWorkerToken = () => `wkr_${randomBytes(32).toString('base64url')}`;

/**
 * Ensure the built-in local worker exists for the organization and give it a fresh
 * credential (rotated on every server start; only its hash is stored).
 */
export async function ensureLocalWorker(
  db: Kysely<Database>,
  orgId: string,
): Promise<{ workerId: string; token: string }> {
  const token = newWorkerToken();
  const existing = await db
    .selectFrom('workers')
    .select('id')
    .where('organization_id', '=', orgId)
    .where('kind', '=', 'local')
    .executeTakeFirst();
  if (existing) {
    await db
      .updateTable('workers')
      .set({ token_hash: hashToken(token), revoked_at: null })
      .where('id', '=', existing.id)
      .execute();
    // Workers from before D68 have no owner: the built-in one belongs to the first owner.
    const firstOwner = await db
      .selectFrom('users')
      .select('id')
      .where('organization_id', '=', orgId)
      .where('role', '=', 'owner')
      .orderBy('created_at')
      .executeTakeFirst();
    if (firstOwner) {
      await db
        .updateTable('workers')
        .set({ owner_user_id: firstOwner.id })
        .where('id', '=', existing.id)
        .where('owner_user_id', 'is', null)
        .execute();
    }
    return { workerId: existing.id, token };
  }
  const id = newId();
  await db
    .insertInto('workers')
    .values({
      id,
      organization_id: orgId,
      name: 'This machine',
      kind: 'local',
      token_hash: hashToken(token),
      os: null,
      claude_version: null,
      max_concurrency: 2,
      // The built-in worker belongs to the workspace's first owner.
      owner_user_id:
        (
          await db
            .selectFrom('users')
            .select('id')
            .where('organization_id', '=', orgId)
            .where('role', '=', 'owner')
            .orderBy('created_at')
            .executeTakeFirst()
        )?.id ?? null,
      last_seen_at: null,
      revoked_at: null,
      created_at: nowIso(),
    })
    .execute();
  return { workerId: id, token };
}

export async function findWorkerByToken(
  db: Kysely<Database>,
  token: string,
): Promise<WorkerRow | null> {
  const row = await db
    .selectFrom('workers')
    .selectAll()
    .where('token_hash', '=', hashToken(token))
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  if (!row) return null;
  // The computer of someone no longer on the team (D209): it must not get the team's work.
  if (row.kind === 'remote' && row.owner_user_id) {
    const owner = await db
      .selectFrom('users')
      .select('id')
      .where('id', '=', row.owner_user_id)
      .executeTakeFirst();
    if (!owner) return null;
  }
  return row;
}

export async function listWorkers(
  scope: Scope,
  live: {
    isOnline: (id: string) => boolean;
    runningCount: (id: string) => number;
    pauseOf?: (id: string) => { until: string; reason: string } | null;
    enginePauses?: (id: string) => Map<EngineId, string>;
  },
): Promise<Worker[]> {
  const rows = await scope.db
    .selectFrom('workers')
    .leftJoin('users', 'users.id', 'workers.owner_user_id')
    .selectAll('workers')
    .select('users.name as owner_name')
    .where('workers.organization_id', '=', scope.orgId)
    .where('workers.revoked_at', 'is', null)
    .orderBy('workers.created_at')
    .execute();
  return rows.map((w) => ({
    id: w.id,
    name: w.name,
    kind: w.kind,
    online: live.isOnline(w.id),
    os: w.os,
    claudeVersion: w.claude_version,
    engines: storedEngines(w.engines, w.claude_version).map((e) => ({
      // Not the account: only the machine's owner sees who it is signed in as (D97).
      id: e.id,
      version: e.version,
      pausedUntil: live.enginePauses?.(w.id).get(e.id) ?? null,
    })),
    maxConcurrency: w.max_concurrency,
    plugins: JSON.parse(w.plugins) as string[],
    owner: w.owner_user_id && w.owner_name ? { id: w.owner_user_id, name: w.owner_name } : null,
    onlyOwnerTasks: w.only_owner === 1,
    pausedUntil: live.pauseOf?.(w.id)?.until ?? null,
    pauseReason: live.pauseOf?.(w.id)?.reason ?? null,
    running: live.runningCount(w.id),
    lastSeenAt: w.last_seen_at,
  }));
}

/** Register a remote worker. The credential is returned once and only its hash is stored. */
export async function createRemoteWorker(
  scope: Scope,
  input: { name: string; maxConcurrency: number; ownerUserId?: string | null | undefined },
): Promise<{ workerId: string; token: string }> {
  const owner = input.ownerUserId === undefined ? scope.actor.id : input.ownerUserId;
  if (owner) await assertMember(scope, owner);
  const token = newWorkerToken();
  const id = newId();
  await scope.db
    .insertInto('workers')
    .values({
      id,
      organization_id: scope.orgId,
      name: input.name,
      kind: 'remote',
      token_hash: hashToken(token),
      os: null,
      claude_version: null,
      max_concurrency: input.maxConcurrency,
      owner_user_id: owner ?? null,
      only_owner: 0,
      last_seen_at: null,
      revoked_at: null,
      created_at: nowIso(),
    })
    .execute();
  return { workerId: id, token };
}

/** Rename a worker or change how many agents it runs at once (any worker, incl. local). */
async function assertMember(scope: Scope, userId: string) {
  const u = await scope.db
    .selectFrom('users')
    .select('id')
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', userId)
    // Business people (D218) and clients (D224) get no code: no computer of theirs runs work.
    .where('role', 'in', ['owner', 'member'])
    .executeTakeFirst();
  if (!u) {
    throw new HttpError(400, 'invalid', 'That person is not on this team', [
      { path: 'ownerUserId', message: 'Pick someone on the team' },
    ]);
  }
}

export async function updateWorker(
  scope: Scope,
  workerId: string,
  input: {
    name?: string;
    maxConcurrency?: number;
    ownerUserId?: string | null;
    onlyOwnerTasks?: boolean;
  },
): Promise<boolean> {
  if (
    input.name === undefined &&
    input.maxConcurrency === undefined &&
    input.ownerUserId === undefined &&
    input.onlyOwnerTasks === undefined
  ) {
    return true;
  }
  if (input.ownerUserId) await assertMember(scope, input.ownerUserId);
  const res = await scope.db
    .updateTable('workers')
    .set({
      ...(input.name !== undefined && { name: input.name }),
      ...(input.maxConcurrency !== undefined && { max_concurrency: input.maxConcurrency }),
      ...(input.ownerUserId !== undefined && { owner_user_id: input.ownerUserId }),
      ...(input.onlyOwnerTasks !== undefined && { only_owner: input.onlyOwnerTasks ? 1 : 0 }),
    })
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', workerId)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  return Number(res.numUpdatedRows) === 1;
}

export async function revokeWorker(scope: Scope, workerId: string): Promise<boolean> {
  const res = await scope.db
    .updateTable('workers')
    .set({ revoked_at: nowIso() })
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', workerId)
    .where('kind', '=', 'remote')
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  return Number(res.numUpdatedRows) === 1;
}

/**
 * Someone leaves the team (D209): their computers stop being workers, and work waiting for
 * them can run elsewhere. The server's built-in worker stays, as a Shared one.
 */
export async function releaseWorkersOf(
  db: Kysely<Database>,
  orgId: string,
  userId: string,
): Promise<{ revoked: string[]; shared: string[] }> {
  const theirs = await db
    .selectFrom('workers')
    .select(['id', 'kind'])
    .where('organization_id', '=', orgId)
    .where('owner_user_id', '=', userId)
    .where('revoked_at', 'is', null)
    .execute();
  const idsOf = (kind: 'local' | 'remote') =>
    theirs.filter((w) => w.kind === kind).map((w) => w.id);
  const revoked = idsOf('remote');
  const shared = idsOf('local');
  if (revoked.length) {
    await db
      .updateTable('workers')
      .set({ revoked_at: nowIso() })
      .where('id', 'in', revoked)
      .execute();
  }
  if (shared.length) {
    await db
      .updateTable('workers')
      .set({ owner_user_id: null, only_owner: 0 })
      .where('id', 'in', shared)
      .execute();
  }
  await db
    .updateTable('executions')
    .set({ pinned_user_id: null })
    .where('organization_id', '=', orgId)
    .where('pinned_user_id', '=', userId)
    .execute();
  for (const table of ['tasks', 'goals'] as const) {
    await db
      .updateTable(table)
      .set({ assignee_id: null })
      .where('organization_id', '=', orgId)
      .where('assignee_id', '=', userId)
      .execute();
  }
  return { revoked, shared };
}

/**
 * Why a person's own worker can't be reached (D141), said plainly: no machine is theirs on the
 * Workers page (it is Shared or someone else's), or theirs is there but not connected.
 * `then` says what it was for, e.g. "to browse its folders".
 */
export async function noOwnWorker(scope: Scope, then: string): Promise<HttpError> {
  const mine = scope.actor.id
    ? await scope.db
        .selectFrom('workers')
        .select('name')
        .where('organization_id', '=', scope.orgId)
        .where('owner_user_id', '=', scope.actor.id)
        .where('revoked_at', 'is', null)
        .execute()
    : [];
  const message = mine.length
    ? `Your machine (${mine.map((m) => m.name).join(', ')}) isn't connected right now. Start its worker on your computer, then try again ${then}.`
    : `No machine on the Workers page is yours yet, so Worklyn can't reach your computer ${then}. If your computer is listed as Shared or under someone else, a workspace owner sets it to you on its card; otherwise add it with Add machine.`;
  return new HttpError(409, 'no_worker', message);
}
