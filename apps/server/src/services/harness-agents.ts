import type { ProjectAgentRow } from '@worklyn/db';
import {
  agentRoleSchema,
  type AgentRole,
  type HarnessAgent,
  type HarnessAgentsResponse,
  type ProjectAgent,
  type ProjectAgentInput,
} from '@worklyn/shared';
import { git } from '@worklyn/worker';
import { HttpError, notFound } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import { audit, newId, nowIso, type Scope } from './context.js';
import { getProject } from './projects.js';

const AGENTS_DIR = '.claude/agents';
const MAX_FILES = 50;
const MAX_BYTES = 200_000;
/** Same rule as agent allow-lists: a tool name, optionally with a permission pattern. */
const TOOL = /^[A-Za-z][A-Za-z0-9_]*(\([^()]{1,200}\))?$/;

/* ---------- Parsing ---------- */

const unquote = (v: string) => {
  const t = v.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"');
  }
  return t;
};

/**
 * Parse a Claude Code agent file: YAML-ish front matter (key: value, block scalars and
 * "- item" lists — the subset agent files use) followed by the instructions.
 */
export function parseAgentFile(text: string): {
  meta: Record<string, string | string[]>;
  body: string;
} {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(normalized);
  if (!match) return { meta: {}, body: normalized.trim() };
  const meta: Record<string, string | string[]> = {};
  const lines = match[1]!.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i]!);
    if (!m) continue;
    const key = m[1]!;
    const value = m[2]!;
    if (value === '' || value === '|' || value === '>' || value === '|-' || value === '>-') {
      // A list or a block scalar on the following indented lines.
      const items: string[] = [];
      const block: string[] = [];
      while (i + 1 < lines.length && /^(\s+|-\s)/.test(lines[i + 1]!)) {
        const next = lines[++i]!;
        const item = /^\s*-\s+(.*)$/.exec(next);
        if (item && value === '') items.push(unquote(item[1]!));
        else block.push(next.trim());
      }
      meta[key] = items.length ? items : block.join(value.startsWith('>') ? ' ' : '\n');
    } else if (value.startsWith('[') && value.endsWith(']')) {
      meta[key] = value.slice(1, -1).split(',').map(unquote).filter(Boolean);
    } else {
      meta[key] = unquote(value);
    }
  }
  return { meta, body: match[2]!.trim() };
}

const text = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(', ') : (v ?? ''));

function toolsOf(v: string | string[] | undefined): string[] | null {
  if (v === undefined) return null;
  const list = (Array.isArray(v) ? v : v.split(',')).map((t) => t.trim()).filter(Boolean);
  const valid = list.filter((t) => TOOL.test(t));
  return valid.length ? [...new Set(valid)] : null;
}

const ROLE_HINTS: [AgentRole, RegExp][] = [
  ['manager', /team[- ]?lead|leader|manager|coordinat|orchestrat|planner|dispatch/],
  ['qa', /\bqa\b|test|review|audit|security|quality|verif|proofread/],
  ['frontend', /front|\bui\b|\bux\b|publish|react|vue|css|design system|accessib/],
  ['backend', /back|\bapi\b|server|database|port|adapter|codec|migration|data model/],
  ['architect', /architect|design|\badr\b|spec|requirement|plan|doc/],
];

/** Best-guess Worklyn role from the agent's name first, then its description. */
export function suggestRole(name: string, description: string): AgentRole | null {
  for (const source of [name, description]) {
    const s = source.toLowerCase();
    for (const [role, re] of ROLE_HINTS) if (re.test(s)) return role;
  }
  return null;
}

function toHarnessAgent(path: string, raw: string): HarnessAgent {
  const { meta, body } = parseAgentFile(raw);
  const fileName = path.split('/').pop()!.replace(/\.md$/, '');
  const name = text(meta.name) || fileName;
  const description = text(meta.description);
  return {
    path,
    name,
    description,
    tools: toolsOf(meta.tools),
    model: text(meta.model) || null,
    instructions: body,
    suggestedRole: suggestRole(name, description),
  };
}

/* ---------- Reading the repo (reviewed default branch only) ---------- */

async function readAgents(repos: ServerRepos, scope: Scope, projectId: string) {
  const project = await getProject(scope, projectId);
  await repos.prepare(project);
  const repo = repos.repoDir(project.id);
  const ref = `origin/${project.defaultBranch}`;
  const listing = await git(repo, ['ls-tree', '-r', '-l', ref, '--', AGENTS_DIR]);
  const files = listing
    .split('\n')
    .map((line) => /^\S+ blob \S+\s+(\d+)\t(.+)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .filter((m) => m[2]!.endsWith('.md') && Number(m[1]) <= MAX_BYTES)
    .map((m) => m[2]!)
    .sort()
    .slice(0, MAX_FILES);
  const agents: HarnessAgent[] = [];
  for (const path of files) {
    agents.push(toHarnessAgent(path, await git(repo, ['show', `${ref}:${path}`])));
  }
  return agents;
}

/* ---------- Assignments ---------- */

const toDto = (row: ProjectAgentRow): ProjectAgent => ({
  role: agentRoleSchema.parse(row.role),
  sourcePath: row.source_path,
  name: row.name,
  description: row.description,
  tools: row.tools ? (JSON.parse(row.tools) as string[]) : null,
  mode: row.mode === 'replace' ? 'replace' : 'append',
  useTools: row.use_tools === 1,
  updatedAt: row.updated_at,
});

async function assignedAgents(scope: Scope, projectId: string): Promise<ProjectAgent[]> {
  const rows = await scope.db
    .selectFrom('project_agents')
    .selectAll()
    .where('organization_id', '=', scope.orgId)
    .where('project_id', '=', projectId)
    .orderBy('role')
    .execute();
  return rows.map(toDto);
}

export async function listHarnessAgents(
  scope: Scope,
  repos: ServerRepos,
  projectId: string,
): Promise<HarnessAgentsResponse> {
  await getProject(scope, projectId);
  const assigned = await assignedAgents(scope, projectId);
  try {
    return { found: await readAgents(repos, scope, projectId), assigned, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { found: [], assigned, error: `Could not read the repository: ${message}` };
  }
}

export async function assignProjectAgent(
  scope: Scope,
  repos: ServerRepos,
  projectId: string,
  role: AgentRole,
  input: Required<ProjectAgentInput>,
): Promise<ProjectAgent> {
  const found = (await readAgents(repos, scope, projectId)).find(
    (a) => a.path === input.sourcePath,
  );
  if (!found) throw notFound('Agent file');
  if (!found.instructions) {
    throw new HttpError(400, 'invalid', 'That agent file has no instructions to import');
  }
  // The Manager must keep Worklyn's planning contract and stay read-only.
  const mode = role === 'manager' ? 'append' : input.mode;
  const useTools = role !== 'manager' && input.useTools && found.tools !== null;
  const now = nowIso();
  const values = {
    source_path: found.path,
    name: found.name,
    description: found.description,
    instructions: found.instructions,
    tools: found.tools ? JSON.stringify(found.tools) : null,
    mode,
    use_tools: useTools ? 1 : 0,
    updated_at: now,
  };
  await scope.db
    .insertInto('project_agents')
    .values({
      id: newId(),
      organization_id: scope.orgId,
      project_id: projectId,
      role,
      created_at: now,
      ...values,
    })
    .onConflict((oc) => oc.columns(['project_id', 'role']).doUpdateSet(values))
    .execute();
  await audit(
    scope,
    'project.agent_imported',
    { type: 'project', id: projectId },
    { role, source: found.path, mode, useTools },
  );
  return (await assignedAgents(scope, projectId)).find((a) => a.role === role)!;
}

export async function removeProjectAgent(scope: Scope, projectId: string, role: AgentRole) {
  await getProject(scope, projectId);
  await scope.db
    .deleteFrom('project_agents')
    .where('organization_id', '=', scope.orgId)
    .where('project_id', '=', projectId)
    .where('role', '=', role)
    .execute();
  await audit(scope, 'project.agent_removed', { type: 'project', id: projectId }, { role });
}

/* ---------- Applying an import to a run ---------- */

/** Worklyn's operating rules, kept even when an import replaces a role's instructions. */
export function combineInstructions(opts: {
  base: string;
  common: string;
  imported: { name: string; sourcePath: string; instructions: string; mode: string } | null;
}): string {
  const { base, common, imported } = opts;
  if (!imported) return base;
  if (imported.mode === 'replace') return `${common}\n\n${imported.instructions}`;
  return `${base}\n\n## Project specialist: ${imported.name}\nThis project defines its own agent (${imported.sourcePath}). Follow these instructions as well:\n\n${imported.instructions}`;
}
