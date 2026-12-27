import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import {
  AUTO_AI,
  AUTOMATIC_ENGINES,
  ENGINE_ORDER,
  ENGINES,
  engineIdSchema,
  installedEngineSchema,
  MODEL_ID,
  type AiChoice,
  type AiOverview,
  type EngineId,
  type InstalledEngine,
} from '@worklyn/shared';
import type { Scope } from './context.js';

/** A stored engine/model pair as a choice; anything unreadable counts as "not chosen". */
export function toChoice(engine: string | null, model: string | null): AiChoice {
  const id = engineIdSchema.safeParse(engine).data ?? null;
  if (!id) return AUTO_AI;
  return { engine: id, model: model && MODEL_ID.test(model) ? model : null };
}

/** The AIs a worker reported, from the stored JSON (older rows: Claude Code's version only). */
export function storedEngines(
  json: string | null,
  claudeVersion: string | null,
): InstalledEngine[] {
  try {
    const parsed = installedEngineSchema.array().safeParse(JSON.parse(json ?? '[]'));
    if (parsed.success && parsed.data.length) return parsed.data;
  } catch {
    /* fall through */
  }
  return claudeVersion ? [{ id: 'claude', version: claudeVersion }] : [];
}

/** Which account an AI is signed in with, to tell one from another. */
export const accountKey = (e: InstalledEngine) =>
  JSON.stringify([e.account?.method, e.account?.email, e.account?.organization]);

/** The plan limits read before (D199), as long as the AI is signed in to the same account. */
export function keepLimits(engine: InstalledEngine, before: InstalledEngine[]): InstalledEngine {
  // The server's own reading: never what a worker's hello says.
  const rest = { ...engine };
  delete rest.limits;
  const last = before.find((e) => e.id === engine.id);
  return last?.limits && accountKey(last) === accountKey(engine)
    ? { ...rest, limits: last.limits }
    : rest;
}

/**
 * Which AI and model a task's next run uses (D96): the task's own choice, else its agent's, else
 * its project's (D103), else the workspace's; engine null = automatic (whatever the machine has).
 */
export async function resolveAiChoice(db: Kysely<Database>, taskId: string): Promise<AiChoice> {
  const row = await db
    .selectFrom('tasks')
    .innerJoin('organizations', 'organizations.id', 'tasks.organization_id')
    .innerJoin('projects', 'projects.id', 'tasks.project_id')
    .leftJoin('agent_definitions as custom', (join) =>
      join
        .onRef('custom.id', '=', 'tasks.agent_id')
        .onRef('custom.organization_id', '=', 'tasks.organization_id'),
    )
    .leftJoin('agent_definitions as builtin', (join) =>
      join
        .onRef('builtin.organization_id', '=', 'tasks.organization_id')
        .onRef('builtin.role', '=', 'tasks.role')
        .on('builtin.custom', '=', 0),
    )
    .select([
      'tasks.engine',
      'tasks.model',
      'tasks.kind',
      'custom.id as custom_id',
      'custom.engine as custom_engine',
      'custom.model as custom_model',
      'builtin.engine as builtin_engine',
      'builtin.model as builtin_model',
      'organizations.ai_engine',
      'organizations.ai_model',
      'projects.ai_engine as project_engine',
      'projects.ai_model as project_model',
    ])
    .where('tasks.id', '=', taskId)
    .executeTakeFirst();
  if (!row) return AUTO_AI;
  const task = toChoice(row.engine, row.model);
  if (task.engine) return task;
  // A chat answer is the chat's choice (stored on its task) or the workspace's, not an agent's.
  if (row.kind !== 'chat') {
    const agent = row.custom_id
      ? toChoice(row.custom_engine, row.custom_model)
      : toChoice(row.builtin_engine, row.builtin_model);
    if (agent.engine) return agent;
  }
  // The project's default (D103), then the workspace's.
  const project = toChoice(row.project_engine, row.project_model);
  if (project.engine) return project;
  return toChoice(row.ai_engine, row.ai_model);
}

/** The engine "automatic" picks from a set of available ones: the first in AUTOMATIC_ENGINES. */
export function firstEngine(available: Iterable<EngineId>): EngineId | null {
  const set = new Set(available);
  return AUTOMATIC_ENGINES.find((id) => set.has(id)) ?? null;
}

/** What the hub knows about connected machines, for the overview. */
export interface LiveEngines {
  /** Per connected worker: its AIs, and which of them are paused now. */
  connected(orgId: string): { workerId: string; engines: EngineId[]; paused: EngineId[] }[];
}

/**
 * The workspace's AI choice and which machines have which AI (D96). For someone who only asks
 * (D243): the AIs that can answer them, without how many machines, or whose.
 */
export async function aiOverview(
  scope: Scope,
  live: LiveEngines,
  { asking = false } = {},
): Promise<AiOverview> {
  const org = await scope.db
    .selectFrom('organizations')
    .select(['ai_engine', 'ai_model', 'quick_fast'])
    .where('id', '=', scope.orgId)
    .executeTakeFirstOrThrow();
  const workers = await scope.db
    .selectFrom('workers')
    .select(['id', 'name', 'engines', 'claude_version', 'owner_user_id'])
    .where('organization_id', '=', scope.orgId)
    .where('revoked_at', 'is', null)
    // "Only my tasks" machines (D82) never answer someone else.
    .$if(asking, (q) => q.where('only_owner', '=', 0))
    .execute();
  const connected = live
    .connected(scope.orgId)
    .filter((c) => !asking || workers.some((w) => w.id === c.workerId));
  const engines = ENGINE_ORDER.map((id) => {
    const versions = new Set<string>();
    const models = new Set<string>();
    const modelNames: Record<string, string> = {};
    let machines = 0;
    // Who each AI is signed in as stays with the machine's owner (D97).
    const mine: AiOverview['engines'][number]['mine'] = [];
    for (const w of workers) {
      const found = storedEngines(w.engines, w.claude_version).find((e) => e.id === id);
      if (!found) continue;
      machines++;
      versions.add(found.version);
      // Model names can tell which services a person uses: a teammate's own machine keeps them.
      if (!w.owner_user_id || w.owner_user_id === scope.actor.id) {
        for (const m of found.models ?? []) models.add(m);
        Object.assign(modelNames, found.modelNames);
      }
      if (scope.actor.id && w.owner_user_id === scope.actor.id) {
        mine.push({
          worker: w.name,
          online: connected.some((c) => c.workerId === w.id && c.engines.includes(id)),
          account: found.account ?? null,
        });
      }
    }
    mine.sort((a, b) => Number(b.online) - Number(a.online));
    const online = connected.filter((c) => c.engines.includes(id));
    return {
      id,
      online: asking ? Math.min(online.length, 1) : online.length,
      machines: asking ? Math.min(machines, 1) : machines,
      versions: asking ? [] : [...versions].sort().reverse(),
      // The AI's own order (most capable first), except where there are many providers' (D195).
      models: ENGINES[id].models.length
        ? [...models]
        : [...models].sort((a, b) => a.localeCompare(b)),
      modelNames,
      paused: online.length > 0 && online.every((c) => c.paused.includes(id)),
      mine,
    };
  });
  return {
    choice: toChoice(org.ai_engine, org.ai_model),
    engines,
    automatic: firstEngine(
      connected.flatMap((c) => c.engines.filter((e) => !c.paused.includes(e))),
    ),
    quickFast: org.quick_fast !== 0,
  };
}

/** Whether quick tasks run on each AI's fastest model when no model is chosen (D107). */
export async function setQuickFast(scope: Scope, enabled: boolean): Promise<void> {
  await scope.db
    .updateTable('organizations')
    .set({ quick_fast: enabled ? 1 : 0 })
    .where('id', '=', scope.orgId)
    .execute();
}

export async function setWorkspaceAi(scope: Scope, choice: AiChoice): Promise<void> {
  await scope.db
    .updateTable('organizations')
    .set({ ai_engine: choice.engine, ai_model: choice.engine ? choice.model : null })
    .where('id', '=', scope.orgId)
    .execute();
}
