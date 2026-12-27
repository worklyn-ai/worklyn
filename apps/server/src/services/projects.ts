import { canOpen, idsIn } from './access.js';
import type { Project as ProjectRow } from '@worklyn/db';
import {
  brandIsEmpty,
  brandSchema,
  projectScriptsSchema,
  type AiChoice,
  type Brand,
  type EngineId,
  type Project,
  type ProjectHarness,
  type ProjectScripts,
  type ProjectUpdateInput,
  type PushPolicy,
} from '@worklyn/shared';
import { HttpError, notFound } from '../http/errors.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { localFolderOf, normalizeRepoUrl } from './local-repos.js';

export interface ProjectData {
  name: string;
  description: string;
  repoUrl: string;
  defaultBranch: string;
  pushPolicy: PushPolicy;
  flowProjectId: string | null;
  harness: ProjectHarness;
  ai?: AiChoice;
  connectors?: string[] | null;
  workers?: string[] | null;
  /** Reference projects (D163). */
  references?: string[];
  /** Only read by other projects' agents (D164). */
  referenceOnly?: boolean;
  brand?: Brand | null;
}

const list = (json: string | null) => (json ? (JSON.parse(json) as string[]) : null);

/** Approved commands (D144), or null when there are none or they can't be read. */
const parseScripts = (json: string | null): ProjectScripts | null => {
  if (!json) return null;
  try {
    const parsed = projectScriptsSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/** The brand guide (D248), or null when there is none or it can't be read. */
export const parseBrand = (json: string | null): Brand | null => {
  if (!json) return null;
  try {
    return brandSchema.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    return null;
  }
};
const brandJson = (brand: unknown): string | null => {
  const parsed = brandSchema.safeParse(brand);
  return parsed.success && !brandIsEmpty(parsed.data) ? JSON.stringify(parsed.data) : null;
};

const toDto = (row: ProjectRow): Project => ({
  id: row.id,
  name: row.name,
  description: row.description,
  repoUrl: row.repo_url,
  local: row.repo_url.startsWith('file://'),
  folder: localFolderOf(row.repo_url),
  defaultBranch: row.default_branch,
  pushPolicy: row.push_policy,
  flowProjectId: row.flow_project_id,
  harness: {
    enabled: row.harness_enabled === 1,
    mcpServers: JSON.parse(row.harness_mcp_servers) as string[],
    plugins: JSON.parse(row.harness_plugins) as string[],
  },
  ai: {
    engine: (row.ai_engine as EngineId | null) ?? null,
    model: row.ai_engine ? (row.ai_model ?? null) : null,
  },
  connectors: list(row.connector_ids),
  workers: list(row.worker_ids),
  scripts: parseScripts(row.scripts),
  references: list(row.reference_ids) ?? [],
  referenceOnly: Number(row.reference_only) === 1,
  brand: parseBrand(row.brand),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** Reference projects (D163) are other projects of this workspace. */
export async function checkReferences(scope: Scope, selfId: string, ids: string[]) {
  if (ids.includes(selfId)) {
    throw new HttpError(400, 'validation_error', 'A project can’t reference itself', [
      { path: 'references', message: 'Pick other projects' },
    ]);
  }
  if (!ids.length) return;
  const found = await scope.db
    .selectFrom('projects')
    .select('id')
    .where('organization_id', '=', scope.orgId)
    .where('id', 'in', ids)
    .execute();
  if (found.length !== new Set(ids).size) {
    throw new HttpError(400, 'validation_error', 'Unknown project in the references', [
      { path: 'references', message: 'Unknown project' },
    ]);
  }
}

export async function assertNameFree(scope: Scope, name: string, exceptId?: string) {
  let q = scope.db
    .selectFrom('projects')
    .select('id')
    .where('organization_id', '=', scope.orgId)
    .where('name', '=', name);
  if (exceptId) q = q.where('id', '!=', exceptId);
  if (await q.executeTakeFirst()) {
    throw new HttpError(409, 'conflict', `A project named "${name}" already exists`, [
      { path: 'name', message: 'Name already in use' },
    ]);
  }
}

/** A project as this person sees it: references they can't open (D217) aren't named. */
const seenBy = (scope: Scope, row: ProjectRow): Project => {
  const p = toDto(row);
  return { ...p, references: p.references.filter((id) => canOpen(scope, id)) };
};

export async function listProjects(scope: Scope): Promise<Project[]> {
  let q = scope.db
    .selectFrom('projects')
    .selectAll()
    .where('organization_id', '=', scope.orgId)
    .orderBy('updated_at', 'desc');
  if (scope.projects) q = q.where('id', 'in', idsIn(scope.projects));
  return (await q.execute()).map((r) => seenBy(scope, r));
}

export async function getProject(scope: Scope, id: string): Promise<Project> {
  const row = await scope.db
    .selectFrom('projects')
    .selectAll()
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row || !canOpen(scope, id)) throw notFound('Project');
  return seenBy(scope, row);
}

export async function createProject(scope: Scope, data: ProjectData): Promise<Project> {
  await assertNameFree(scope, data.name);
  // A project to read is never written to (D163); a work project folder is put under git (D182).
  data = {
    ...data,
    repoUrl: await normalizeRepoUrl(data.repoUrl, { startTracking: !data.referenceOnly }),
  };
  if (data.references?.length) await checkReferences(scope, '', data.references);
  const now = nowIso();
  const row: ProjectRow = {
    id: newId(),
    organization_id: scope.orgId,
    name: data.name,
    description: data.description,
    repo_url: data.repoUrl,
    default_branch: data.defaultBranch,
    push_policy: data.pushPolicy,
    flow_project_id: data.flowProjectId,
    harness_enabled: data.harness.enabled ? 1 : 0,
    harness_mcp_servers: JSON.stringify(data.harness.mcpServers),
    harness_plugins: JSON.stringify(data.harness.plugins),
    ai_engine: data.ai?.engine ?? null,
    ai_model: data.ai?.engine ? data.ai.model : null,
    connector_ids: null,
    worker_ids: null,
    scripts: null,
    reference_ids: data.references?.length ? JSON.stringify([...new Set(data.references)]) : null,
    reference_only: data.referenceOnly ? 1 : 0,
    brand: brandJson(data.brand),
    study: null,
    study_at: null,
    logo_id: null,
    created_at: now,
    updated_at: now,
  };
  await scope.db.insertInto('projects').values(row).execute();
  await audit(scope, 'project.created', { type: 'project', id: row.id }, { name: row.name });
  return toDto(row);
}

export async function updateProject(
  scope: Scope,
  id: string,
  data: Partial<ProjectData> & ProjectUpdateInput,
): Promise<Project> {
  const existing = await getProject(scope, id);
  if (data.repoUrl !== undefined) {
    const startTracking = !(data.referenceOnly ?? existing.referenceOnly);
    data = { ...data, repoUrl: await normalizeRepoUrl(data.repoUrl, { startTracking }) };
  }
  if (data.name !== undefined && data.name !== existing.name) {
    await assertNameFree(scope, data.name, id);
  }
  // Only this workspace's connectors and machines can be picked.
  const own = async (table: 'connectors' | 'workers', ids: string[] | null | undefined) => {
    if (!ids?.length) return;
    const found = await scope.db
      .selectFrom(table)
      .select('id')
      .where('organization_id', '=', scope.orgId)
      .where('id', 'in', ids)
      .execute();
    if (found.length !== new Set(ids).size) {
      throw new HttpError(400, 'validation_error', `Unknown ${table.slice(0, -1)} in the list`);
    }
  };
  await own('connectors', data.connectors);
  await own('workers', data.workers);
  if (data.references !== undefined) await checkReferences(scope, id, data.references);
  await scope.db
    .updateTable('projects')
    .set({
      ...(data.name !== undefined && { name: data.name }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.repoUrl !== undefined && { repo_url: data.repoUrl }),
      ...(data.defaultBranch !== undefined && { default_branch: data.defaultBranch }),
      ...(data.pushPolicy !== undefined && { push_policy: data.pushPolicy }),
      ...(data.flowProjectId !== undefined && { flow_project_id: data.flowProjectId }),
      ...(data.harness !== undefined && {
        harness_enabled: data.harness.enabled ? 1 : 0,
        harness_mcp_servers: JSON.stringify(data.harness.mcpServers),
        harness_plugins: JSON.stringify(data.harness.plugins ?? []),
      }),
      ...(data.ai !== undefined && {
        ai_engine: data.ai.engine,
        ai_model: data.ai.engine ? data.ai.model : null,
      }),
      ...(data.connectors !== undefined && {
        connector_ids: data.connectors && JSON.stringify([...new Set(data.connectors)]),
      }),
      ...(data.workers !== undefined && {
        worker_ids: data.workers && JSON.stringify([...new Set(data.workers)]),
      }),
      ...(data.scripts !== undefined && {
        scripts: data.scripts && JSON.stringify(data.scripts),
      }),
      ...(data.brand !== undefined && { brand: brandJson(data.brand) }),
      ...(data.referenceOnly !== undefined && { reference_only: data.referenceOnly ? 1 : 0 }),
      ...(data.references !== undefined && {
        reference_ids: data.references.length
          ? JSON.stringify([...new Set(data.references)])
          : null,
      }),
      updated_at: nowIso(),
    })
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', id)
    .execute();
  await audit(scope, 'project.updated', { type: 'project', id }, { fields: Object.keys(data) });
  return getProject(scope, id);
}

export async function deleteProject(scope: Scope, id: string): Promise<void> {
  const existing = await getProject(scope, id);
  await scope.db
    .deleteFrom('projects')
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', id)
    .execute();
  // Projects that read it (D163) stop doing so.
  const readers = await scope.db
    .selectFrom('projects')
    .select(['id', 'reference_ids'])
    .where('organization_id', '=', scope.orgId)
    .where('reference_ids', 'like', `%"${id}"%`)
    .execute();
  for (const r of readers) {
    const left = (list(r.reference_ids) ?? []).filter((x) => x !== id);
    await scope.db
      .updateTable('projects')
      .set({ reference_ids: left.length ? JSON.stringify(left) : null })
      .where('id', '=', r.id)
      .execute();
  }
  await audit(scope, 'project.deleted', { type: 'project', id }, { name: existing.name });
}
