import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import type { ProjectSecret } from '@worklyn/shared';
import { notFound } from '../http/errors.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { getProject } from './projects.js';
import type { SecretBox } from './secrets.js';

/**
 * A project's secrets (D147): sealed with the server key, shown to people by name only, and
 * given to the project's agents as environment variables (never put in prompts; the worker
 * hides their values from the live log).
 */
export async function listProjectSecrets(
  scope: Scope,
  projectId: string,
): Promise<ProjectSecret[]> {
  await getProject(scope, projectId);
  const rows = await scope.db
    .selectFrom('project_secrets')
    .leftJoin('users', 'users.id', 'project_secrets.updated_by')
    .select(['project_secrets.name', 'project_secrets.updated_at', 'users.name as by'])
    .where('project_secrets.organization_id', '=', scope.orgId)
    .where('project_secrets.project_id', '=', projectId)
    .orderBy('project_secrets.name')
    .execute();
  return rows.map((r) => ({ name: r.name, updatedAt: r.updated_at, updatedBy: r.by ?? null }));
}

export async function setProjectSecret(
  scope: Scope,
  box: SecretBox,
  projectId: string,
  name: string,
  value: string,
): Promise<void> {
  await getProject(scope, projectId);
  const now = nowIso();
  const sealed = box.seal(value);
  await scope.db
    .insertInto('project_secrets')
    .values({
      id: newId(),
      organization_id: scope.orgId,
      project_id: projectId,
      name,
      value_sealed: sealed,
      updated_by: scope.actor.id,
      created_at: now,
      updated_at: now,
    })
    .onConflict((oc) =>
      oc.columns(['project_id', 'name']).doUpdateSet({
        value_sealed: sealed,
        updated_by: scope.actor.id,
        updated_at: now,
      }),
    )
    .execute();
  await audit(scope, 'project_secret.set', { type: 'project', id: projectId }, { name });
}

export async function deleteProjectSecret(
  scope: Scope,
  projectId: string,
  name: string,
): Promise<void> {
  const res = await scope.db
    .deleteFrom('project_secrets')
    .where('organization_id', '=', scope.orgId)
    .where('project_id', '=', projectId)
    .where('name', '=', name)
    .executeTakeFirst();
  if (!res.numDeletedRows) throw notFound('Secret');
  await audit(scope, 'project_secret.deleted', { type: 'project', id: projectId }, { name });
}

/** The values for a run (D147); a value that no longer opens (new server key) is left out. */
export async function projectSecretsEnv(
  db: Kysely<Database>,
  box: SecretBox,
  projectId: string,
): Promise<Record<string, string>> {
  const rows = await db
    .selectFrom('project_secrets')
    .select(['name', 'value_sealed'])
    .where('project_id', '=', projectId)
    .execute();
  const env: Record<string, string> = {};
  for (const r of rows) {
    try {
      env[r.name] = box.open(r.value_sealed);
    } catch {
      // skipped: it can't be read with this server's key
    }
  }
  return env;
}
