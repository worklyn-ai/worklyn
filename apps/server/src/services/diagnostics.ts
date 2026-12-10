import { readdir, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { sql, type Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { WORKLYN_VERSION, type CleanupResult, type Diagnostics } from '@worklyn/shared';
import { audit, nowIso, type Scope } from './context.js';

/**
 * Storage and health (D151), for owners: what the server keeps and where, and a cleanup that
 * drops what is no longer useful. The data itself (tasks, summaries, changes, memory) stays.
 */
const FINISHED = ['merged', 'accepted', 'cancelled'];

/** Folder size, walking at most `budget` entries so a huge folder can't stall the page. */
async function folderSize(path: string, budget: { left: number }) {
  let bytes = 0;
  let partial = false;
  const walk = async (p: string): Promise<void> => {
    if (budget.left-- <= 0) {
      partial = true;
      return;
    }
    const s = await stat(p).catch(() => null);
    if (!s) return;
    if (!s.isDirectory()) {
      bytes += s.size;
      return;
    }
    for (const name of await readdir(p).catch(() => [] as string[])) await walk(join(p, name));
  };
  await walk(path);
  return { bytes, partial };
}

/** sqlite or postgres, asked of the database itself. */
export async function detectDialect(db: Kysely<Database>): Promise<'sqlite' | 'postgres'> {
  try {
    await sql`select sqlite_version()`.execute(db);
    return 'sqlite';
  } catch {
    return 'postgres';
  }
}

async function sqliteFile(db: Kysely<Database>): Promise<string | null> {
  try {
    const rows = await sql<{ name: string; file: string }>`PRAGMA database_list`.execute(db);
    return rows.rows.find((r) => r.name === 'main')?.file || null;
  } catch {
    return null;
  }
}

async function dbBytes(db: Kysely<Database>, dialect: string): Promise<number | null> {
  if (dialect !== 'sqlite') return null;
  const file = await sqliteFile(db);
  if (!file) return null;
  let total = 0;
  for (const f of [file, `${file}-wal`]) total += (await stat(f).catch(() => null))?.size ?? 0;
  return total;
}

const count = async (
  db: Kysely<Database>,
  table: 'tasks' | 'executions' | 'execution_events' | 'audit_logs',
) => {
  const r = await db
    .selectFrom(table)
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .executeTakeFirstOrThrow();
  return Number(r.n);
};

export async function readDiagnostics(
  db: Kysely<Database>,
  dialect: string,
  dataDir: string,
): Promise<Diagnostics> {
  const budget = { left: 50_000 };
  const folders: Diagnostics['folders'] = [];
  for (const name of (await readdir(dataDir).catch(() => [] as string[])).sort()) {
    const s = await stat(join(dataDir, name)).catch(() => null);
    if (!s?.isDirectory()) continue;
    folders.push({ name, ...(await folderSize(join(dataDir, name), budget)) });
  }
  folders.sort((a, b) => b.bytes - a.bytes);
  const free = await statfs(dataDir).catch(() => null);
  const freeBytes = free ? Number(free.bavail) * Number(free.bsize) : null;
  return {
    version: WORKLYN_VERSION,
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    uptimeSec: Math.round(process.uptime()),
    dataDir,
    database: { dialect, bytes: await dbBytes(db, dialect) },
    freeBytes,
    folders,
    counts: {
      tasks: await count(db, 'tasks'),
      executions: await count(db, 'executions'),
      events: await count(db, 'execution_events'),
      auditLogs: await count(db, 'audit_logs'),
    },
  };
}

/**
 * Drops the step-by-step logs of runs that ended more than `eventsDays` ago on finished tasks
 * (their summaries and changes stay), expired sign-ins and guest links, then compacts SQLite.
 */
export async function cleanupStorage(
  scope: Scope,
  dialect: string,
  eventsDays: number,
): Promise<CleanupResult> {
  const { db } = scope;
  const bytesBefore = await dbBytes(db, dialect);
  const cutoff = new Date(Date.now() - eventsDays * 86_400_000).toISOString();
  const old = db
    .selectFrom('executions')
    .innerJoin('tasks', 'tasks.id', 'executions.task_id')
    .select('executions.id')
    .where('tasks.organization_id', '=', scope.orgId)
    .where('tasks.status', 'in', FINISHED)
    .where('executions.ended_at', 'is not', null)
    .where('executions.ended_at', '<', cutoff);
  const events = await db
    .deleteFrom('execution_events')
    .where('execution_id', 'in', old)
    .executeTakeFirst();
  const now = nowIso();
  const sessions = await db
    .deleteFrom('sessions')
    .where('expires_at', '<=', now)
    .executeTakeFirst();
  const shareLinks = await db
    .deleteFrom('share_links')
    .where('organization_id', '=', scope.orgId)
    .where('expires_at', '<=', now)
    .executeTakeFirst();
  if (dialect === 'sqlite') {
    await sql`PRAGMA wal_checkpoint(TRUNCATE)`.execute(db).catch(() => undefined);
    await sql`VACUUM`.execute(db).catch(() => undefined);
  }
  const result: CleanupResult = {
    events: Number(events.numDeletedRows),
    sessions: Number(sessions.numDeletedRows),
    shareLinks: Number(shareLinks.numDeletedRows),
    bytesBefore,
    bytesAfter: await dbBytes(db, dialect),
  };
  await audit(
    scope,
    'storage.cleaned',
    { type: 'workspace', id: scope.orgId },
    { ...result, eventsDays },
  );
  return result;
}
