import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { ATTACHMENT_MAX_BYTES, type Attachment } from '@worklyn/shared';
import { HttpError, notFound } from '../http/errors.js';
import { newId, nowIso, type Scope } from './context.js';

/* ---------- Attachments (D71) ---------- */

/** Where files live: <dataDir>/attachments/<id>. Names are never used as paths. */
const fileOf = (dataDir: string, id: string) => join(dataDir, 'attachments', id);

export async function saveAttachment(
  scope: Scope,
  dataDir: string,
  input: { name: string; mime: string; data: string },
): Promise<Attachment> {
  const bytes = Buffer.from(input.data, 'base64');
  if (bytes.length === 0) throw new HttpError(400, 'invalid', 'The file is empty');
  if (bytes.length > ATTACHMENT_MAX_BYTES) {
    throw new HttpError(413, 'too_large', 'Files can be up to 8 MB');
  }
  const id = newId();
  await mkdir(join(dataDir, 'attachments'), { recursive: true });
  await writeFile(fileOf(dataDir, id), bytes, { flush: true });
  await scope.db
    .insertInto('attachments')
    .values({
      id,
      organization_id: scope.orgId,
      name: input.name,
      mime: input.mime || 'application/octet-stream',
      size: bytes.length,
      created_by: scope.actor.id,
      created_at: nowIso(),
    })
    .execute();
  return { id, name: input.name, mime: input.mime, size: bytes.length };
}

/** Attachments by id, only those in this organization, in the given order. */
export async function attachmentsByIds(
  db: Kysely<Database>,
  orgId: string,
  ids: string[],
): Promise<Attachment[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .selectFrom('attachments')
    .select(['id', 'name', 'mime', 'size'])
    .where('organization_id', '=', orgId)
    .where('id', 'in', ids)
    .execute();
  return ids.flatMap((id) => rows.filter((r) => r.id === id));
}

/** Check that every id is one of this organization's attachments. */
export async function assertAttachments(scope: Scope, ids: string[]): Promise<void> {
  const found = await attachmentsByIds(scope.db, scope.orgId, ids);
  if (found.length !== new Set(ids).size) throw notFound('Attachment');
}

export async function openAttachment(scope: Scope, dataDir: string, id: string) {
  const [meta] = await attachmentsByIds(scope.db, scope.orgId, [id]);
  const path = fileOf(dataDir, id);
  if (!meta || !existsSync(path)) throw notFound('Attachment');
  return { meta, stream: createReadStream(path) };
}

/** Files to hand to an agent with its assignment. */
export async function attachmentFiles(
  db: Kysely<Database>,
  dataDir: string,
  orgId: string,
  ids: string[],
): Promise<{ name: string; mime: string; data: string }[]> {
  const metas = await attachmentsByIds(db, orgId, ids);
  const files: { name: string; mime: string; data: string }[] = [];
  for (const m of metas) {
    const path = fileOf(dataDir, m.id);
    if (!existsSync(path)) continue;
    files.push({ name: m.name, mime: m.mime, data: (await readFile(path)).toString('base64') });
  }
  return files;
}

/** All of a task's files together: they travel to its machine in one message. */
const TASK_FILES_MAX_BYTES = 64 * 1024 * 1024;

export function assertFilesFit(files: Attachment[]): void {
  if (files.reduce((n, f) => n + f.size, 0) > TASK_FILES_MAX_BYTES) {
    throw new HttpError(413, 'too_large', 'One task can have up to 64 MB of files');
  }
}

/**
 * Files sent with a change request (D213): kept on the task, so this attempt and later ones get
 * them. Returns the line that tells the agent about them ('' without files).
 */
export async function attachToTask(scope: Scope, taskId: string, ids: string[]): Promise<string> {
  if (!ids.length) return '';
  await assertAttachments(scope, ids);
  const row = await scope.db
    .selectFrom('tasks')
    .select('attachments')
    .where('id', '=', taskId)
    .where('organization_id', '=', scope.orgId)
    .executeTakeFirst();
  if (!row) throw notFound('Task');
  const all = [...new Set([...parseIds(row.attachments), ...ids])];
  const metas = await attachmentsByIds(scope.db, scope.orgId, all);
  assertFilesFit(metas);
  await scope.db
    .updateTable('tasks')
    .set({ attachments: JSON.stringify(all) })
    .where('id', '=', taskId)
    .execute();
  return attachedNote(metas.filter((m) => ids.includes(m.id)).map((m) => m.name));
}

/** Names the files in the text, so the agent knows which ones came with it. */
export const attachedNote = (names: string[]): string =>
  names.length ? `\n\n(Attached: ${names.join(', ')}; see "Attached files".)` : '';

export const parseIds = (json: string | null): string[] =>
  json ? (JSON.parse(json) as string[]) : [];
