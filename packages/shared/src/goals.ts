import { z } from 'zod';
import { agentRoleSchema } from './agents.js';
import { aiChoiceSchema } from './engines.js';
import { personSchema, taskSchema } from './tasks.js';
import { BRANCH } from './git.js';

/* ---------- Plan (produced by the Manager, edited/approved by a human) ---------- */

export const workRoleSchema = agentRoleSchema.exclude(['manager']);

export const planTaskSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use a short lowercase key like "api-1"'),
  title: z.string().trim().min(1, 'Required').max(120),
  role: workRoleSchema,
  /** Slug of a custom agent (D73) to do it; the role must match that agent's role. */
  agent: z.string().trim().max(60).nullable().optional(),
  description: z.string().trim().min(1, 'Required').max(8000),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(500)).max(15).default([]),
  dependsOn: z.array(z.string().trim()).max(20).default([]),
  /** The AI and model for this task (D102); absent = its agent's, then the workspace's. */
  ai: aiChoiceSchema.nullable().optional().catch(undefined),
  /** A small, low-risk change (D107): may run on the AI's fastest model. */
  quick: z.boolean().optional().catch(undefined),
});
export type PlanTask = z.infer<typeof planTaskSchema>;

export const planSchema = z.object({
  summary: z.string().trim().max(4000).default(''),
  tasks: z
    .array(planTaskSchema)
    .min(1, 'A plan needs at least one task')
    .max(20, 'At most 20 tasks'),
});
export type Plan = z.infer<typeof planSchema>;

/** Dependency levels (0 = no dependencies). Returns null if there is a cycle. */
export function planLevels(
  tasks: Pick<PlanTask, 'key' | 'dependsOn'>[],
): Map<string, number> | null {
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const level = new Map<string, number>();
  const visiting = new Set<string>();
  const visit = (key: string): number | null => {
    const known = level.get(key);
    if (known !== undefined) return known;
    if (visiting.has(key)) return null;
    visiting.add(key);
    let depth = 0;
    for (const dep of byKey.get(key)?.dependsOn ?? []) {
      if (!byKey.has(dep)) continue;
      const d = visit(dep);
      if (d === null) return null;
      depth = Math.max(depth, d + 1);
    }
    visiting.delete(key);
    level.set(key, depth);
    return depth;
  };
  for (const t of tasks) if (visit(t.key) === null) return null;
  return level;
}

/** Schema + graph checks. Returns the parsed plan or human-readable errors. */
export function validatePlan(
  input: unknown,
): { ok: true; plan: Plan } | { ok: false; errors: string[] } {
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'plan'}: ${i.message}`),
    };
  }
  const plan = parsed.data;
  const errors: string[] = [];
  const keys = new Set<string>();
  for (const t of plan.tasks) {
    if (keys.has(t.key)) errors.push(`Duplicate task key "${t.key}"`);
    keys.add(t.key);
  }
  for (const t of plan.tasks) {
    for (const dep of t.dependsOn) {
      if (dep === t.key) errors.push(`Task "${t.key}" depends on itself`);
      else if (!keys.has(dep)) errors.push(`Task "${t.key}" depends on unknown task "${dep}"`);
    }
  }
  if (errors.length === 0 && planLevels(plan.tasks) === null) {
    errors.push('Dependencies form a cycle');
  }
  return errors.length ? { ok: false, errors } : { ok: true, plan };
}

/** Pull the plan JSON out of the Manager's final answer (fenced block or bare object). */
export function extractPlanJson(text: string): unknown {
  const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
  const candidates = [...fenced.reverse()];
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(text.slice(first, last + 1));
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      // try the next candidate
    }
  }
  throw new Error('No JSON plan found in the Manager output');
}

/* ---------- Goals ---------- */

export const goalStatusSchema = z.enum([
  'planning',
  'awaiting_approval',
  'planning_failed',
  'running',
  /** Every task merged into the goal branch; waiting for the final merge. */
  'completed',
  /** Merged into the default branch. */
  'shipped',
]);
export type GoalStatus = z.infer<typeof goalStatusSchema>;

export const goalInputSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().trim().min(1, 'Required').max(120),
  prompt: z.string().trim().min(1, 'Describe the goal').max(20_000),
  /** Who runs its tasks (D183): a teammate's machine and AI account; owners only. */
  assigneeId: z.string().min(1).max(64).nullable().optional(),
  /** Start from this branch, and go back into it (D226); omitted = the project's default. */
  baseBranch: z.string().regex(BRANCH, 'Invalid branch name').nullable().optional(),
});
export type GoalInput = z.input<typeof goalInputSchema>;

export const planVersionSchema = z.object({
  id: z.string(),
  version: z.number(),
  status: z.enum(['proposed', 'approved', 'superseded', 'invalid']),
  plan: planSchema.nullable(),
  errors: z.array(z.string()),
  createdAt: z.string(),
});
export type PlanVersion = z.infer<typeof planVersionSchema>;

export const goalSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  title: z.string(),
  prompt: z.string(),
  status: goalStatusSchema,
  branch: z.string(),
  error: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  planTaskId: z.string().nullable(),
  plan: planVersionSchema.nullable(),
  tasks: z.array(taskSchema),
  /** Who started it (D108). */
  createdBy: z.string().nullable(),
  /** Everyone involved in the goal and its tasks, its creator first (D108). */
  people: z.array(personSchema),
  progress: z.object({ merged: z.number(), total: z.number() }),
  /** Where it goes when it is done: the branch it started from, else the project's default. */
  defaultBranch: z.string(),
  /** Set when it started from another branch than the default (D226). */
  baseBranch: z.string().nullable(),
  pushPolicy: z.enum(['never', 'ask', 'auto']),
  /** Finished tasks merge into the goal branch by themselves; review once at the end (D85). */
  autoMerge: z.boolean(),
  /** Where it stops and asks (D263); null = no limit. */
  tokenLimit: z.number().nullable(),
  /** What its runs used so far; null in lists. */
  tokensUsed: z.number().nullable(),
  /** What was decided before it started, usually in chat (D183); every task reads it. */
  brief: z.string(),
  /** The teammate whose machine and AI account run its tasks (D183); null = who started it. */
  assigneeId: z.string().nullable(),
  delivery: z.object({
    shippedAt: z.string().nullable(),
    shipSha: z.string().nullable(),
    pushedAt: z.string().nullable(),
    pushedRef: z.string().nullable(),
    /** A pull request ('/pull/n') or GitHub's page to create one ('/compare/…'). */
    prUrl: z.string().nullable(),
  }),
});
export type Goal = z.infer<typeof goalSchema>;

/** Whether a finished goal still fits the branch it goes into (D249). */
export interface ShipCheck {
  state: 'clean' | 'conflict' | 'unknown';
  /** Files both sides changed in the same place. */
  files: string[];
  /** Commits the branch got since the goal last had it. */
  behind: number;
}

export interface GoalPage {
  items: Goal[];
  total: number;
}

export const approvePlanSchema = z.object({
  plan: planSchema.optional(),
  /** Merge each finished task into the goal branch automatically (D85). */
  autoMerge: z.boolean().optional(),
});
/** Who runs a goal or a task (D183): a teammate, or null for whoever asked. */
export const assignInputSchema = z.object({ assigneeId: z.string().min(1).max(64).nullable() });
export type AssignInput = z.infer<typeof assignInputSchema>;

/** Add a task to a goal that is already running (D102). */
export const goalTaskInputSchema = planTaskSchema.extend({
  /** Files that show the problem (D213). */
  attachmentIds: z.array(z.string().max(64)).max(8).default([]),
});
export type GoalTaskInput = z.input<typeof goalTaskInputSchema>;

/** Change a goal's task that has not started yet (D102). Its key stays. */
export const goalTaskUpdateSchema = planTaskSchema
  .omit({ key: true, acceptanceCriteria: true, dependsOn: true })
  .partial()
  .extend({
    // No defaults: a field left out stays as it is.
    acceptanceCriteria: planTaskSchema.shape.acceptanceCriteria.unwrap().optional(),
    dependsOn: planTaskSchema.shape.dependsOn.unwrap().optional(),
  });
export type GoalTaskUpdate = z.input<typeof goalTaskUpdateSchema>;

export const goalUpdateSchema = z.object({
  autoMerge: z.boolean().optional(),
  /** Tokens it may use before it stops and asks (D263); null = no limit. */
  tokenLimit: z.number().int().min(100_000).max(2_000_000_000).nullable().optional(),
});
export type GoalUpdate = z.input<typeof goalUpdateSchema>;

export const regeneratePlanSchema = z.object({ feedback: z.string().trim().max(4000).default('') });

/* ---------- Review loop ---------- */

export const reworkInputSchema = z.object({
  comment: z.string().trim().min(1, 'Tell the agent what to change').max(4000),
  /** Also keep it in project memory for future tasks (D70). */
  remember: z.boolean().default(false),
  /** Files that show what to change (D213). */
  attachmentIds: z.array(z.string().max(64)).max(8).default([]),
});
export type ReworkInput = z.input<typeof reworkInputSchema>;

export const shipInputSchema = z.object({ push: z.boolean().default(false) });
export type ShipInput = z.input<typeof shipInputSchema>;

export const approvalSchema = z.object({
  kind: z.enum(['plan', 'review', 'conflict', 'ship']),
  id: z.string(),
  title: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  goalId: z.string().nullable(),
  goalTitle: z.string().nullable(),
  taskId: z.string().nullable(),
  role: z.string().nullable(),
  /** Whose work it is: who asked for the goal or task (D135). */
  askedBy: z.string().nullable(),
  since: z.string(),
  /** Why it waits although the work is done: QA found problems, or the tests fail (D261, D262). */
  problem: z.enum(['findings', 'tests']).nullable(),
});
export type Approval = z.infer<typeof approvalSchema>;
