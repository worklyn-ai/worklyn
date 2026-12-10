import type { Kysely } from 'kysely';
import type { AgentDefinition, Database } from '@worklyn/db';
import {
  agentLookSchema,
  agentRoleSchema,
  agentThinkingSchema,
  type Agent,
  type AgentLook,
  type EngineId,
  type AgentThinking,
} from '@worklyn/shared';
import { HttpError, notFound } from '../http/errors.js';
import { toChoice } from './ai.js';
import { audit, newId, nowIso, type Scope } from './context.js';

const parseLook = (raw: string | null): AgentLook | null => {
  if (!raw) return null;
  const parsed = agentLookSchema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
};

const toDto = (row: AgentDefinition): Agent => {
  const ai = toChoice(row.engine, row.model);
  return {
    id: row.id,
    role: agentRoleSchema.parse(row.role),
    custom: row.custom === 1,
    slug: row.slug,
    name: row.name,
    description: row.description,
    instructions: row.instructions,
    allowedTools: JSON.parse(row.allowed_tools) as string[],
    maxTurns: row.max_turns,
    look: parseLook(row.look),
    photo: row.photo,
    engine: ai.engine,
    model: ai.model,
    thinking: agentThinkingSchema.safeParse(row.thinking).data ?? 'normal',
    updatedAt: row.updated_at,
  };
};

const ROLE_ORDER = agentRoleSchema.options;

/** Built-in agents in role order, then custom agents by name. */
export async function listAgents(scope: Scope): Promise<Agent[]> {
  const rows = await scope.db
    .selectFrom('agent_definitions')
    .selectAll()
    .where('organization_id', '=', scope.orgId)
    .execute();
  return rows
    .map(toDto)
    .sort(
      (a, b) =>
        Number(a.custom) - Number(b.custom) ||
        (a.custom
          ? a.name.localeCompare(b.name)
          : ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role)),
    );
}

export async function getAgent(scope: Scope, id: string): Promise<Agent> {
  const row = await scope.db
    .selectFrom('agent_definitions')
    .selectAll()
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row) throw notFound('Agent');
  return toDto(row);
}

/** A custom agent of this organization, or a 400 naming the field. */
export async function requireCustomAgent(
  db: Kysely<Database>,
  orgId: string,
  id: string,
  field = 'agentId',
): Promise<Agent> {
  const row = await db
    .selectFrom('agent_definitions')
    .selectAll()
    .where('organization_id', '=', orgId)
    .where('id', '=', id)
    .where('custom', '=', 1)
    .executeTakeFirst();
  if (!row)
    throw new HttpError(400, 'validation_error', 'Unknown agent', [
      { path: field, message: 'Unknown agent' },
    ]);
  return toDto(row);
}

export interface Specialist {
  id: string;
  slug: string;
  name: string;
  description: string;
  role: string;
}

/** Custom agents the Manager may put in a plan. */
export async function listSpecialists(db: Kysely<Database>, orgId: string): Promise<Specialist[]> {
  const rows = await db
    .selectFrom('agent_definitions')
    .select(['id', 'slug', 'name', 'description', 'role'])
    .where('organization_id', '=', orgId)
    .where('custom', '=', 1)
    .orderBy('name')
    .execute();
  return rows.flatMap((r) => (r.slug ? [{ ...r, slug: r.slug }] : []));
}

const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'agent';

async function uniqueSlug(scope: Scope, name: string, exceptId?: string) {
  const base = slugify(name);
  const rows = await scope.db
    .selectFrom('agent_definitions')
    .select(['id', 'slug'])
    .where('organization_id', '=', scope.orgId)
    .execute();
  const taken = new Set<string>(ROLE_ORDER);
  for (const r of rows) if (r.id !== exceptId && r.slug) taken.add(r.slug);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

export interface NewAgent {
  role: string;
  name: string;
  description: string;
  instructions: string;
  allowedTools: string[];
  maxTurns: number;
  look: AgentLook | null;
  photo: string | null;
  engine: EngineId | null;
  model: string | null;
  thinking: AgentThinking;
}

export async function createAgent(scope: Scope, input: NewAgent): Promise<Agent> {
  const id = newId();
  const now = nowIso();
  await scope.db
    .insertInto('agent_definitions')
    .values({
      id,
      organization_id: scope.orgId,
      role: input.role,
      custom: 1,
      slug: await uniqueSlug(scope, input.name),
      name: input.name,
      description: input.description,
      instructions: input.instructions,
      allowed_tools: JSON.stringify(input.allowedTools),
      max_turns: input.maxTurns,
      runtime: 'claude-code',
      look: input.look ? JSON.stringify(input.look) : null,
      photo: input.photo,
      engine: input.engine,
      model: input.engine ? input.model : null,
      thinking: input.thinking,
      created_at: now,
      updated_at: now,
    })
    .execute();
  await audit(
    scope,
    'agent.created',
    { type: 'agent', id },
    {
      name: input.name,
      role: input.role,
      allowedTools: input.allowedTools,
    },
  );
  return getAgent(scope, id);
}

export type AgentChanges = Partial<NewAgent>;

export async function updateAgent(scope: Scope, id: string, data: AgentChanges): Promise<Agent> {
  const current = await getAgent(scope, id);
  // A model belongs to an AI (D96): picking "automatic" drops the model.
  const engine = data.engine !== undefined ? data.engine : current.engine;
  if (data.model && !engine) {
    throw new HttpError(400, 'validation_error', 'Pick the AI for this model', [
      { path: 'model', message: 'Pick the AI for this model' },
    ]);
  }
  if (data.role !== undefined && data.role !== current.role && !current.custom) {
    throw new HttpError(400, 'validation_error', 'A built-in agent keeps its role', [
      { path: 'role', message: 'A built-in agent keeps its role' },
    ]);
  }
  const renamed = current.custom && data.name !== undefined && data.name !== current.name;
  await scope.db
    .updateTable('agent_definitions')
    .set({
      ...(data.name !== undefined && { name: data.name }),
      ...(renamed && { slug: await uniqueSlug(scope, data.name!, id) }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.instructions !== undefined && { instructions: data.instructions }),
      ...(data.allowedTools !== undefined && { allowed_tools: JSON.stringify(data.allowedTools) }),
      ...(data.maxTurns !== undefined && { max_turns: data.maxTurns }),
      ...(data.role !== undefined && current.custom && { role: data.role }),
      ...(data.look !== undefined && { look: data.look ? JSON.stringify(data.look) : null }),
      ...(data.photo !== undefined && { photo: data.photo }),
      ...(data.engine !== undefined && { engine: data.engine }),
      ...(data.model !== undefined && { model: data.model }),
      ...(data.engine === null && { model: null }),
      ...(data.thinking !== undefined && { thinking: data.thinking }),
      updated_at: nowIso(),
    })
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', id)
    .execute();
  // Permission changes are security-relevant: record the new tool list explicitly.
  await audit(
    scope,
    'agent.updated',
    { type: 'agent', id },
    {
      fields: Object.keys(data),
      ...(data.allowedTools && { allowedTools: data.allowedTools }),
    },
  );
  return getAgent(scope, id);
}

/** Deletes a custom agent. Its tasks fall back to the role's built-in agent. */
export async function deleteAgent(scope: Scope, id: string): Promise<void> {
  const current = await getAgent(scope, id);
  if (!current.custom) {
    throw new HttpError(409, 'invalid_state', 'Built-in agents cannot be deleted');
  }
  await scope.db
    .deleteFrom('agent_definitions')
    .where('organization_id', '=', scope.orgId)
    .where('id', '=', id)
    .execute();
  await audit(scope, 'agent.deleted', { type: 'agent', id }, { name: current.name });
}
