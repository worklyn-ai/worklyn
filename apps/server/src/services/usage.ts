import { canOpen } from './access.js';
import {
  LIMITS_ENGINES,
  type PlanLimit,
  type PlanLimits,
  type Usage,
  type UsageTotals,
} from '@worklyn/shared';
import { accountKey, storedEngines } from './ai.js';
import type { Scope } from './context.js';

/* ---------- Usage (D131): what the AI did and what it cost ---------- */

/** At most this many runs are read for one view (months of a busy team). */
const MAX_RUNS = 20_000;
const TOP = 8;
const HIDDEN = 'A project you can’t open';

interface Row {
  task_id: string;
  title: string;
  status: string;
  exit_reason: string | null;
  engine: string | null;
  cost_usd: number | null;
  tokens_in: number | null;
  tokens_out: number | null;
  ended_at: string | null;
  started_at: string | null;
  project_id: string;
  project_name: string;
  worker_id: string | null;
  worker_name: string | null;
  owner_id: string | null;
  owner_name: string | null;
  requester: string | null;
}

/**
 * A number from the database: cost_usd is stored as text, and Postgres returns big integers as
 * text too. Anything that isn't a finite number counts as nothing.
 */
export function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const ENGINE_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  antigravity: 'Antigravity CLI',
  copilot: 'GitHub Copilot CLI',
};

/** A run that stopped at its agent's turn limit (D130). */
export const hitTurnLimit = (exitReason: string | null) =>
  !!exitReason && exitReason.startsWith('The agent used all its');

const empty = (): UsageTotals => ({
  runs: 0,
  tokensIn: 0,
  tokensOut: 0,
  costUsd: 0,
  failed: 0,
  turnLimit: 0,
});

function add(t: UsageTotals, r: Row) {
  t.runs += 1;
  t.tokensIn += r.tokens_in ?? 0;
  t.tokensOut += r.tokens_out ?? 0;
  t.costUsd += r.cost_usd ?? 0;
  if (r.status === 'failed') t.failed += 1;
  if (hitTurnLimit(r.exit_reason)) t.turnLimit += 1;
}

/** Sums rows into labelled groups, costliest first (or by key, for days). */
function group(rows: Row[], keyOf: (r: Row) => string, labelOf: (r: Row) => string, byKey = false) {
  const map = new Map<string, UsageTotals & { key: string; label: string }>();
  for (const r of rows) {
    const key = keyOf(r);
    let g = map.get(key);
    if (!g) {
      g = { key, label: labelOf(r), ...empty() };
      map.set(key, g);
    }
    add(g, r);
  }
  const list = [...map.values()];
  return byKey
    ? list.sort((a, b) => a.key.localeCompare(b.key))
    : list.sort((a, b) => b.costUsd - a.costUsd || b.runs - a.runs);
}

/** YYYY-MM-DD of an instant, in the viewer's time zone. */
export const dayKey = (iso: string, tzOffset: number) =>
  new Date(Date.parse(iso) + tzOffset * 60_000).toISOString().slice(0, 10);

/**
 * Usage since an instant (D131), from the runs Worklyn already recorded: no AI is asked.
 * "me": work that ran on YOUR machines (your AI account paid), plus, apart, work you asked
 * for that ran on someone else's. "team" (owners): every machine.
 */
export async function readUsage(
  scope: Scope,
  query: { since: string; tzOffset: number; view: 'me' | 'team' },
): Promise<Usage> {
  const me = scope.actor.id;
  const raw = await scope.db
    .selectFrom('executions as e')
    .innerJoin('tasks as t', 't.id', 'e.task_id')
    .innerJoin('projects as p', 'p.id', 't.project_id')
    .leftJoin('goals as g', 'g.id', 't.goal_id')
    .leftJoin('workers as w', 'w.id', 'e.worker_id')
    .leftJoin('users as u', 'u.id', 'w.owner_user_id')
    .select([
      'e.task_id',
      't.title',
      'e.status',
      'e.exit_reason',
      'e.engine',
      'e.cost_usd',
      'e.tokens_in',
      'e.tokens_out',
      'e.ended_at',
      'e.started_at',
      'p.id as project_id',
      'p.name as project_name',
      'w.id as worker_id',
      'w.name as worker_name',
      'w.owner_user_id as owner_id',
      'u.name as owner_name',
    ])
    .select((eb) => eb.fn.coalesce('g.created_by', 't.created_by').as('requester'))
    .where('e.organization_id', '=', scope.orgId)
    .where('e.started_at', 'is not', null)
    .where((eb) => eb(eb.fn.coalesce('e.ended_at', 'e.started_at'), '>=', query.since))
    .orderBy('e.started_at', 'desc')
    .limit(MAX_RUNS)
    .execute();
  // Numbers as numbers: adding text would join it instead (the page then failed on it).
  const rows: Row[] = raw.map((r) => ({
    ...r,
    cost_usd: num(r.cost_usd),
    tokens_in: num(r.tokens_in),
    tokens_out: num(r.tokens_out),
    requester: (r.requester as string | null) ?? null,
    // Their own AI account paid for it, so it still counts; what it was stays hidden (D217).
    ...(!canOpen(scope, r.project_id) && {
      task_id: '',
      title: HIDDEN,
      project_id: '',
      project_name: HIDDEN,
    }),
  }));

  const team = query.view === 'team';
  const mine = team ? rows : rows.filter((r) => me !== null && r.owner_id === me);
  const elsewhere = team
    ? null
    : rows.filter((r) => me !== null && r.requester === me && r.owner_id !== me);

  const totals = empty();
  for (const r of mine) add(totals, r);
  let elsewhereTotals: UsageTotals | null = null;
  if (elsewhere) {
    elsewhereTotals = empty();
    for (const r of elsewhere) add(elsewhereTotals, r);
  }

  const top = [...mine]
    .sort((a, b) => (b.cost_usd ?? 0) - (a.cost_usd ?? 0))
    .slice(0, TOP)
    .map((r) => ({
      taskId: r.task_id,
      title: r.title,
      engine: r.engine,
      costUsd: r.cost_usd ?? 0,
      tokens: (r.tokens_in ?? 0) + (r.tokens_out ?? 0),
      status: r.status,
      turnLimit: hitTurnLimit(r.exit_reason),
      endedAt: r.ended_at,
    }));

  return {
    since: query.since,
    totals,
    byEngine: group(
      mine,
      (r) => r.engine ?? 'unknown',
      (r) => (r.engine && ENGINE_NAMES[r.engine]) || 'Unknown AI',
    ),
    byProject: group(
      mine,
      (r) => r.project_id,
      (r) => r.project_name,
    ),
    byDay: group(
      mine,
      (r) => dayKey(r.ended_at ?? r.started_at!, query.tzOffset),
      (r) => dayKey(r.ended_at ?? r.started_at!, query.tzOffset),
      true,
    ),
    top,
    elsewhere: elsewhereTotals,
    byPerson: team
      ? group(
          mine,
          (r) => r.owner_id ?? 'shared',
          (r) => r.owner_name ?? 'Shared machines',
        )
      : null,
    byMachine: team
      ? group(
          mine,
          (r) => r.worker_id ?? 'none',
          (r) => r.worker_name ?? 'Unknown machine',
        )
      : null,
  };
}

/* ---------- Plan limits (D199): how much of each AI plan is used ---------- */

/** The machines whose plan limits a view shows: your own, or everyone's (owners). */
async function limitMachines(scope: Scope, view: 'me' | 'team') {
  if (view === 'me' && !scope.actor.id) return [];
  let query = scope.db
    .selectFrom('workers as w')
    .leftJoin('users as u', 'u.id', 'w.owner_user_id')
    .select([
      'w.id',
      'w.name',
      'w.engines',
      'w.claude_version',
      'w.owner_user_id as owner_id',
      'u.name as owner_name',
    ])
    .where('w.organization_id', '=', scope.orgId)
    .where('w.revoked_at', 'is', null)
    .orderBy('w.created_at');
  if (view === 'me') query = query.where('w.owner_user_id', '=', scope.actor.id);
  return query.execute();
}

export const limitMachineIds = async (scope: Scope, view: 'me' | 'team') =>
  (await limitMachines(scope, view)).map((w) => w.id);

const BEST = { online: 0, old: 1, offline: 2 };

/**
 * The last plan limits read (D199), per person and AI account: machines signed in alike share
 * one, with the newest reading. Whose account it is stays with the machine's owner (D97).
 */
export async function readPlanLimits(
  scope: Scope,
  view: 'me' | 'team',
  statusOf: (workerId: string) => PlanLimit['status'],
): Promise<PlanLimits> {
  const people = new Map<string | null, { name: string; accounts: Map<string, PlanLimit> }>();
  for (const w of await limitMachines(scope, view)) {
    let person = people.get(w.owner_id);
    if (!person) {
      person = { name: w.owner_name ?? '', accounts: new Map() };
      people.set(w.owner_id, person);
    }
    const status = statusOf(w.id);
    for (const e of storedEngines(w.engines, w.claude_version)) {
      if (!LIMITS_ENGINES.includes(e.id)) continue;
      // Without a known account, two machines may not share one.
      const account = e.account?.email ? accountKey(e) : w.id;
      const seen = person.accounts.get(`${e.id}:${account}`);
      if (!seen) {
        person.accounts.set(`${e.id}:${account}`, {
          key: `${e.id}:${w.id}`,
          engine: e.id,
          plan: e.account?.plan ?? null,
          machines: [w.name],
          status,
          at: e.limits?.at ?? null,
          windows: e.limits?.windows ?? [],
        });
        continue;
      }
      seen.machines.push(w.name);
      if (BEST[status] < BEST[seen.status]) seen.status = status;
      if (e.limits && (!seen.at || e.limits.at > seen.at)) {
        seen.at = e.limits.at;
        seen.windows = e.limits.windows;
      }
    }
  }
  const order = (id: string | null) => (id === null ? 2 : id === scope.actor.id ? 0 : 1);
  return {
    people: [...people]
      .filter(([, p]) => p.accounts.size > 0)
      .sort(([a, p], [b, q]) => order(a) - order(b) || p.name.localeCompare(q.name))
      .map(([id, p]) => ({
        person: id === null ? null : { id, name: p.name },
        limits: [...p.accounts.values()].sort(
          (a, b) => LIMITS_ENGINES.indexOf(a.engine) - LIMITS_ENGINES.indexOf(b.engine),
        ),
      })),
  };
}
