import { canOpen } from './access.js';
import type { Kysely } from 'kysely';
import type { Database, MemoriesTable } from '@worklyn/db';
import {
  AGENT_ROLES,
  MEMORY_KIND_LABELS,
  memoryKindSchema,
  projectScriptsSchema,
  type Memory,
  type MemoryKind,
  type ProjectMap,
  type ProjectScripts,
} from '@worklyn/shared';
import { buildProjectMap, git } from '@worklyn/worker';
import { notFound } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { getProject } from './projects.js';
import { suggestCommands } from './suggest-commands.js';

/* ---------- Project memory (D70) ---------- */

/** How many memories go into a prompt, and how long that section may get. */
const PROMPT_ITEMS = 40;
const PROMPT_CHARS = 6000;

/** Added to agent instructions so they can suggest what the team should remember. */
export const REMEMBER_INSTRUCTION = `- Rarely, if you learned something important and lasting that every future agent on this project must know (a convention, a decision, a pitfall), and it isn't already in CLAUDE.md or the project memory, end your final message with ONE line like:
REMEMBER: [convention] Use the shared ApiError type for HTTP errors
  Kinds: convention, decision, gotcha, preference, fact. Most tasks need none: never note what only concerns this task.`;

const REMEMBER = /^\s*REMEMBER:\s*(?:\[(\w+)\]\s*)?(.+?)\s*$/gim;

/** Pull "REMEMBER:" lines out of an agent's message. */
export function splitRemember(text: string): {
  text: string;
  items: { kind: MemoryKind; text: string }[];
} {
  const items: { kind: MemoryKind; text: string }[] = [];
  for (const m of text.matchAll(REMEMBER)) {
    const kind = memoryKindSchema.safeParse((m[1] ?? 'fact').toLowerCase());
    const body = m[2]!.trim();
    if (body.length >= 3)
      items.push({ kind: kind.success ? kind.data : 'fact', text: body.slice(0, 1000) });
  }
  return {
    text: text
      .replace(REMEMBER, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
    items: items.slice(0, 3),
  };
}

type Row = MemoriesTable & { pinned: number; creator_name: string | null };

const toDto = (r: Row): Memory => ({
  id: r.id,
  projectId: r.project_id,
  kind: r.kind,
  text: r.text,
  status: r.status,
  source: r.source,
  sourceTaskId: r.source_task_id,
  pinned: r.pinned === 1,
  createdBy: r.created_by && r.creator_name ? { id: r.created_by, name: r.creator_name } : null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

function memoryQuery(db: Kysely<Database>) {
  return db
    .selectFrom('memories')
    .leftJoin('users', 'users.id', 'memories.created_by')
    .selectAll('memories')
    .select('users.name as creator_name');
}

export async function listMemories(scope: Scope, projectId: string): Promise<Memory[]> {
  await getProject(scope, projectId);
  await expireSuggestions(scope.db, projectId);
  const rows = await memoryQuery(scope.db)
    .where('memories.organization_id', '=', scope.orgId)
    .where('memories.project_id', '=', projectId)
    .orderBy('memories.pinned', 'desc')
    .orderBy('memories.updated_at', 'desc')
    .execute();
  return (rows as Row[]).map(toDto);
}

async function getMemory(scope: Scope, id: string): Promise<Memory> {
  const row = await memoryQuery(scope.db)
    .where('memories.organization_id', '=', scope.orgId)
    .where('memories.id', '=', id)
    .executeTakeFirst();
  if (!row || !canOpen(scope, row.project_id)) throw notFound('Memory');
  return toDto(row as Row);
}

export async function createMemory(
  db: Kysely<Database>,
  input: {
    orgId: string;
    projectId: string;
    kind: MemoryKind;
    text: string;
    pinned?: boolean;
    status: 'active' | 'suggested';
    source: 'manual' | 'agent' | 'review';
    sourceTaskId?: string | null;
    createdBy: string | null;
  },
): Promise<string | null> {
  // The same note twice is noise.
  const dup = await db
    .selectFrom('memories')
    .select('id')
    .where('project_id', '=', input.projectId)
    .where('text', '=', input.text)
    .executeTakeFirst();
  if (dup) return null;
  const now = nowIso();
  const id = newId();
  await db
    .insertInto('memories')
    .values({
      id,
      organization_id: input.orgId,
      project_id: input.projectId,
      kind: input.kind,
      text: input.text,
      status: input.status,
      source: input.source,
      source_task_id: input.sourceTaskId ?? null,
      pinned: input.pinned ? 1 : 0,
      created_by: input.createdBy,
      created_at: now,
      updated_at: now,
    })
    .execute();
  return id;
}

export async function addMemory(
  scope: Scope,
  projectId: string,
  input: { kind: MemoryKind; text: string; pinned: boolean },
): Promise<Memory> {
  await getProject(scope, projectId);
  const id = await createMemory(scope.db, {
    orgId: scope.orgId,
    projectId,
    ...input,
    status: 'active',
    source: 'manual',
    createdBy: scope.actor.id,
  });
  if (!id) {
    const existing = await scope.db
      .selectFrom('memories')
      .select('id')
      .where('project_id', '=', projectId)
      .where('text', '=', input.text)
      .executeTakeFirstOrThrow();
    return getMemory(scope, existing.id);
  }
  await audit(scope, 'memory.added', { type: 'memory', id }, { projectId, kind: input.kind });
  return getMemory(scope, id);
}

export async function updateMemory(
  scope: Scope,
  id: string,
  input: { kind?: MemoryKind; text?: string; pinned?: boolean; status?: 'active' },
): Promise<Memory> {
  await getMemory(scope, id);
  await scope.db
    .updateTable('memories')
    .set({
      ...(input.kind !== undefined && { kind: input.kind }),
      ...(input.text !== undefined && { text: input.text }),
      ...(input.pinned !== undefined && { pinned: input.pinned ? 1 : 0 }),
      ...(input.status !== undefined && { status: input.status }),
      updated_at: nowIso(),
    })
    .where('id', '=', id)
    .execute();
  return getMemory(scope, id);
}

export async function deleteMemory(scope: Scope, id: string) {
  await getMemory(scope, id);
  await scope.db.deleteFrom('memories').where('id', '=', id).execute();
  await audit(scope, 'memory.deleted', { type: 'memory', id });
}

/** The project's memory as a prompt section; pinned first, newest next. */
export async function memoryBlock(db: Kysely<Database>, projectId: string): Promise<string> {
  const rows = await db
    .selectFrom('memories')
    .select(['kind', 'text'])
    .where('project_id', '=', projectId)
    .where('status', '=', 'active')
    .orderBy('pinned', 'desc')
    .orderBy('updated_at', 'desc')
    .limit(PROMPT_ITEMS)
    .execute();
  if (rows.length === 0) return '';
  let body = '';
  for (const r of rows) {
    const line = `- ${MEMORY_KIND_LABELS[r.kind]}: ${r.text}\n`;
    if (body.length + line.length > PROMPT_CHARS) break;
    body += line;
  }
  return `## Project memory\nWhat this team has learned about the project. Follow it unless the task says otherwise.\n${body.trimEnd()}`;
}

/** Suggestions nobody reviewed in this long are removed (D165). */
const SUGGESTION_DAYS = 30;

/** Old, unreviewed suggestions go: no background job, they're tidied when memory is read. */
async function expireSuggestions(db: Kysely<Database>, projectId: string): Promise<void> {
  await db
    .deleteFrom('memories')
    .where('project_id', '=', projectId)
    .where('status', '=', 'suggested')
    .where('created_at', '<', new Date(Date.now() - SUGGESTION_DAYS * 86_400_000).toISOString())
    .execute();
}

/** The words that carry a note's meaning, for spotting the same note said differently. */
function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2),
  );
}

/** Close enough to say the same thing: most of the words are shared (D165). */
export function similarNote(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / Math.min(x.size, y.size) >= 0.7;
}

/**
 * When a person accepts a task (D165): its agent's "REMEMBER:" line becomes one suggestion for
 * the team to review, unless the project already has a note that says much the same. Chats and
 * runs nobody accepted suggest nothing, so the review list stays short.
 */
export async function harvestMemories(db: Kysely<Database>, taskId: string): Promise<number> {
  const task = await db
    .selectFrom('tasks')
    .select(['organization_id', 'project_id', 'kind'])
    .where('id', '=', taskId)
    .executeTakeFirst();
  if (!task || task.kind !== 'work') return 0;
  await expireSuggestions(db, task.project_id);
  const e = await db
    .selectFrom('executions')
    .select(['summary', 'status'])
    .where('task_id', '=', taskId)
    .orderBy('attempt', 'desc')
    .executeTakeFirst();
  if (!e?.summary || e.status !== 'succeeded') return 0;
  const existing = await db
    .selectFrom('memories')
    .select('text')
    .where('project_id', '=', task.project_id)
    .limit(500)
    .execute();
  let added = 0;
  // One per task at most: the first, which the agent was asked to make its only one.
  for (const item of splitRemember(e.summary).items.slice(0, 1)) {
    if (existing.some((m) => similarNote(m.text, item.text))) continue;
    const id = await createMemory(db, {
      orgId: task.organization_id,
      projectId: task.project_id,
      ...item,
      status: 'suggested',
      source: 'agent',
      sourceTaskId: taskId,
      createdBy: null,
    });
    if (id) added++;
  }
  return added;
}

/* ---------- Project map (D70) ---------- */

/** Whether this person's agents get Flow (D75): their own connection or the team's. */
async function hasFlowAccess(scope: Scope): Promise<boolean> {
  const team = await scope.db
    .selectFrom('integrations')
    .select('kind')
    .where('organization_id', '=', scope.orgId)
    .where('kind', '=', 'flow')
    .executeTakeFirst();
  if (team) return true;
  const mine = await scope.db
    .selectFrom('user_connections')
    .select('user_id')
    .where('user_id', '=', scope.actor.id ?? '')
    .where('kind', '=', 'flow')
    .executeTakeFirst();
  return Boolean(mine);
}

export async function projectMap(
  scope: Scope,
  repos: ServerRepos,
  online: { id: string; name: string }[],
  projectId: string,
): Promise<ProjectMap> {
  const project = await getProject(scope, projectId);

  // What the repo brings, from the reviewed default branch on the server mirror.
  const repo: ProjectMap['repo'] = {
    claudeMd: false,
    skills: [],
    agents: [],
    mcpServers: [],
    brief: '',
    scripts: null,
    scriptsError: null,
    suggested: null,
    error: null,
  };
  try {
    // The map is polled while open: reuse a mirror fetched in the last minute.
    await repos.prepare(project, { maxAgeMs: 60_000 });
    const dir = repos.repoDir(project.id);
    const ref = `origin/${project.defaultBranch}`;
    const files = (await git(dir, ['ls-tree', '-r', '--name-only', ref])).split('\n');
    repo.claudeMd = files.some((f) => /^CLAUDE\.md$/i.test(f));
    repo.skills = files
      .map((f) => /^\.claude\/skills\/([^/]+)\/SKILL\.md$/i.exec(f)?.[1])
      .filter((s): s is string => Boolean(s));
    repo.agents = files
      .map((f) => /^\.claude\/agents\/(.+)\.md$/i.exec(f)?.[1])
      .filter((s): s is string => Boolean(s));
    if (files.includes('.mcp.json')) {
      const raw = await git(dir, ['show', `${ref}:.mcp.json`]);
      repo.mcpServers = Object.keys((JSON.parse(raw) as { mcpServers?: object }).mcpServers ?? {});
    }
    // The project's commands (D144): shown here, run only once an owner approves them.
    if (files.includes('worklyn.json')) {
      const read = readScripts(await git(dir, ['show', `${ref}:worklyn.json`]));
      repo.scripts = read.scripts;
      repo.scriptsError = read.error;
    } else {
      repo.suggested = await suggestCommands(files, (f) => git(dir, ['show', `${ref}:${f}`]));
    }
    // The mirror keeps the default branch checked out: the same map agents get (D106).
    repo.brief = await buildProjectMap(dir).catch(() => '');
  } catch (err) {
    repo.error = err instanceof Error ? err.message : String(err);
  }

  const counts = await scope.db
    .selectFrom('memories')
    .select(['status'])
    .where('project_id', '=', projectId)
    .execute();

  // Running work in this project, by role and by machine.
  const running = await scope.db
    .selectFrom('executions')
    .innerJoin('tasks', 'tasks.id', 'executions.task_id')
    .select(['tasks.role', 'executions.worker_id'])
    .where('tasks.project_id', '=', projectId)
    .where('executions.status', 'in', ['leased', 'running'])
    .execute();
  const imported = await scope.db
    .selectFrom('project_agents')
    .select(['role', 'name'])
    .where('project_id', '=', projectId)
    .execute();

  return {
    repo,
    harness: {
      enabled: project.harness.enabled,
      plugins: project.harness.plugins,
      approvedMcp: project.harness.mcpServers,
      flow: await hasFlowAccess(scope),
    },
    memory: {
      active: counts.filter((c) => c.status === 'active').length,
      suggested: counts.filter((c) => c.status === 'suggested').length,
    },
    roles: AGENT_ROLES.map((role) => ({
      role,
      running: running.filter((r) => r.role === role).length,
      imported: imported.find((i) => i.role === role)?.name ?? null,
    })),
    workers: online.map((w) => ({
      ...w,
      running: running.filter((r) => r.worker_id === w.id).length,
    })),
  };
}

/**
 * Keep (accept suggestions) or remove many memories of one project at once (D142). Only that
 * project's memories in this workspace are touched; anything else in `ids` is ignored.
 * Returns how many changed.
 */
export async function bulkMemories(
  scope: Scope,
  projectId: string,
  input: { ids: string[]; action: 'keep' | 'remove' },
): Promise<{ changed: number }> {
  await getProject(scope, projectId);
  const ids = [...new Set(input.ids)];
  const base = scope.db
    .selectFrom('memories')
    .select('id')
    .where('organization_id', '=', scope.orgId)
    .where('project_id', '=', projectId)
    .where('id', 'in', ids);
  const found = (await base.execute()).map((r) => r.id);
  if (found.length === 0) return { changed: 0 };
  if (input.action === 'remove') {
    await scope.db.deleteFrom('memories').where('id', 'in', found).execute();
  } else {
    await scope.db
      .updateTable('memories')
      .set({ status: 'active', updated_at: nowIso() })
      .where('id', 'in', found)
      .where('status', '=', 'suggested')
      .execute();
  }
  await audit(
    scope,
    input.action === 'remove' ? 'memory.bulk_deleted' : 'memory.bulk_kept',
    { type: 'project', id: projectId },
    { count: found.length },
  );
  return { changed: found.length };
}

/** The commands in a worklyn.json file (D144), or why they can't be read. */
export function readScripts(raw: string): { scripts: ProjectScripts | null; error: string | null } {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { scripts: null, error: 'worklyn.json is not valid JSON' };
  }
  const parsed = projectScriptsSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      scripts: null,
      error: `worklyn.json: ${issue?.path.join('.') || 'file'} ${issue?.message ?? 'is not valid'}`,
    };
  }
  const s = parsed.data;
  return { scripts: s.setup || s.test || s.dev || s.previewUrl ? s : null, error: null };
}
