import { z } from 'zod';
import { agentRoleSchema } from './agents.js';
import { aiChoiceSchema } from './engines.js';

/*
 * Flows (D116): an automation made of steps, read top to bottom, with If branches. Agents do
 * the work, an AI reviewer checks it (sending it back with feedback when needed), a person
 * approves where it matters, and service tools run without AI. A step's result can be used
 * by later steps with {{…}} placeholders.
 */

/** A short id, unique in its flow ("s1", "s2"…): what {{steps.s1.summary}} refers to. */
const stepId = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,23}$/, 'Use a short id like s1')
  .max(24);
const text = (max: number) => z.string().trim().max(max);
const required = (max: number, message: string) => z.string().trim().min(1, message).max(max);

const agentStep = z.object({
  id: stepId,
  kind: z.literal('agent'),
  /** ask: a read-only answer; job: work on its own branch; goal: the Manager plans. */
  mode: z.enum(['ask', 'job', 'goal']),
  role: agentRoleSchema.default('manager'),
  agentId: z.string().min(1).nullable().default(null),
  ai: aiChoiceSchema.nullable().default(null),
  title: text(120).default(''),
  prompt: required(8000, 'Say what to do'),
  /** For a goal: who approves its plan. */
  planApproval: z.enum(['person', 'ai']).default('person'),
});

const checkStep = z.object({
  id: stepId,
  kind: z.literal('check'),
  /** A command run without AI (owners only); passes when it exits with 0. */
  command: required(500, 'Enter a command'),
  timeoutMinutes: z.number().int().min(1).max(60).default(15),
});

const reviewStep = z.object({
  id: stepId,
  kind: z.literal('review'),
  /** The agent step it reviews; empty = the nearest one before it. */
  target: stepId.nullable().default(null),
  role: agentRoleSchema.default('qa'),
  agentId: z.string().min(1).nullable().default(null),
  ai: aiChoiceSchema.nullable().default(null),
  /** What "good" means, e.g. the issue's acceptance criteria. */
  criteria: required(4000, 'Say what to check'),
  /** Rounds of "changes needed" sent back before it counts as not approved. */
  maxRounds: z.number().int().min(1).max(3).default(2),
});

const approvalStep = z.object({
  id: stepId,
  kind: z.literal('approval'),
  /** What the person is asked; placeholders allowed. */
  message: required(1000, 'Say what to approve'),
  /** No answer in time counts as "not approved". */
  timeoutHours: z.number().int().min(1).max(168).default(24),
});

const toolStep = z.object({
  id: stepId,
  kind: z.literal('tool'),
  /** A connected service's id; its tool is called directly, without AI. */
  serviceId: required(100, 'Pick a service'),
  tool: required(200, 'Pick a tool'),
  /** Arguments, each a text with placeholders; JSON values (numbers, lists) are read as such. */
  args: z.record(z.string().max(100), z.string().max(4000)).default({}),
});

const notifyStep = z.object({
  id: stepId,
  kind: z.literal('notify'),
  title: required(200, 'Write a title'),
  body: text(2000).default(''),
});

/**
 * Ship (D118): an agent step's work leaves Worklyn. A pull request (a job or a goal) is opened
 * with the flow creator's own accounts, never merged; "accept" closes a job as accepted.
 */
const shipStep = z.object({
  id: stepId,
  kind: z.literal('ship'),
  /** The agent step whose work ships; empty = the nearest one before it. */
  target: stepId.nullable().default(null),
  how: z.enum(['pull_request', 'accept']).default('pull_request'),
});

/** What an If looks at: whether a step succeeded, and optionally what it said. */
const conditionSchema = z.object({
  step: stepId,
  is: z.enum(['success', 'failure']),
  /** Also require this text in the step's result (case ignored). */
  contains: text(200).nullable().default(null),
});

export type FlowStep =
  | z.infer<typeof agentStep>
  | z.infer<typeof checkStep>
  | z.infer<typeof reviewStep>
  | z.infer<typeof approvalStep>
  | z.infer<typeof toolStep>
  | z.infer<typeof notifyStep>
  | z.infer<typeof shipStep>
  | {
      id: string;
      kind: 'if';
      when: z.infer<typeof conditionSchema>;
      then: FlowStep[];
      else: FlowStep[];
    };

export const flowStepSchema: z.ZodType<FlowStep, unknown> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    agentStep,
    checkStep,
    reviewStep,
    approvalStep,
    toolStep,
    notifyStep,
    shipStep,
    z.object({
      id: stepId,
      kind: z.literal('if'),
      when: conditionSchema,
      then: z.array(flowStepSchema).max(20).default([]),
      else: z.array(flowStepSchema).max(20).default([]),
    }),
  ]),
) as z.ZodType<FlowStep, unknown>;

export const flowSchema = z
  .array(flowStepSchema)
  .min(1, 'Add a step')
  .max(30)
  .superRefine((steps, ctx) => {
    const ids = new Set<string>();
    let count = 0;

    walkFlow(steps, (step) => {
      count++;

      if (ids.has(step.id)) {
        ctx.addIssue({ code: 'custom', message: `Two steps are called ${step.id}` });
      }
      ids.add(step.id);
    });
    if (count > 40) ctx.addIssue({ code: 'custom', message: 'Keep a flow to 40 steps' });
    // Every reference points at a step that runs before it.
    const seen = new Set<string>();
    const order = flatten(steps);
    for (const step of order) {
      const refs =
        (step.kind === 'review' || step.kind === 'ship') && step.target
          ? [step.target]
          : step.kind === 'if'
            ? [step.when.step]
            : [];
      for (const ref of refs) {
        if (!seen.has(ref)) {
          ctx.addIssue({
            code: 'custom',
            message: `${step.id} looks at ${ref}, which comes later`,
          });
        }
      }
      seen.add(step.id);
    }
  });
export type Flow = z.infer<typeof flowSchema>;

/** Every step, depth first, in the order it can run. */
export function flatten(steps: FlowStep[]): FlowStep[] {
  const out: FlowStep[] = [];
  walkFlow(steps, (s) => out.push(s));
  return out;
}

export function walkFlow(steps: FlowStep[], visit: (step: FlowStep) => void) {
  for (const step of steps) {
    visit(step);
    if (step.kind === 'if') {
      walkFlow(step.then, visit);
      walkFlow(step.else, visit);
    }
  }
}

export const flowHasCheck = (steps: FlowStep[]) => flatten(steps).some((s) => s.kind === 'check');

/* ---------- Where a run is: a path into the flow ---------- */

/** E.g. [2, 'then', 0]: the first step in the "then" branch of the third step. */
export type FlowPath = (number | 'then' | 'else')[];

export function stepAt(steps: FlowStep[], path: FlowPath): FlowStep | null {
  let list = steps;
  let step: FlowStep | null = null;
  for (let i = 0; i < path.length; i++) {
    const part = path[i]!;
    if (typeof part === 'number') {
      step = list[part] ?? null;
      if (!step) return null;
    } else {
      if (!step || step.kind !== 'if') return null;
      list = step[part];
      step = null;
    }
  }
  return step;
}

/** The list a path prefix points into: the flow itself, or an If's branch. */
function listAt(steps: FlowStep[], prefix: FlowPath): FlowStep[] | null {
  if (prefix.length === 0) return steps;
  const branch = prefix[prefix.length - 1];
  const parent = stepAt(steps, prefix.slice(0, -1));
  if (parent?.kind !== 'if' || (branch !== 'then' && branch !== 'else')) return null;
  return parent[branch];
}

/** The step after this one: the next in its list, else the step after the If holding it. */
export function nextPath(steps: FlowStep[], path: FlowPath): FlowPath | null {
  const index = path[path.length - 1];
  if (typeof index !== 'number') return null;
  const prefix = path.slice(0, -1);
  const list = listAt(steps, prefix);
  if (list && index + 1 < list.length) return [...prefix, index + 1];
  if (prefix.length === 0) return null;
  // Leave the branch: carry on after the If itself.
  return nextPath(steps, prefix.slice(0, -1));
}

/** Into an If's branch: its first step, or (an empty branch) the step after the If. */
export function enterBranch(
  steps: FlowStep[],
  ifPath: FlowPath,
  branch: 'then' | 'else',
): FlowPath | null {
  const step = stepAt(steps, ifPath);
  if (step?.kind === 'if' && step[branch].length) return [...ifPath, branch, 0];
  return nextPath(steps, ifPath);
}

/** The path of the nearest agent step before this one, in run order. */
export function previousAgentStep(steps: FlowStep[], id: string): string | null {
  let last: string | null = null;
  for (const step of flatten(steps)) {
    if (step.id === id) return last;
    if (step.kind === 'agent') last = step.id;
  }
  return null;
}

/* ---------- A run's state ---------- */

export const stepStatusSchema = z.enum(['running', 'waiting', 'success', 'failure', 'skipped']);
export type StepStatus = z.infer<typeof stepStatusSchema>;

export const stepStateSchema = z.object({
  status: stepStatusSchema,
  summary: z.string().default(''),
  /** For a review: approve, changes or reject. */
  verdict: z.enum(['approve', 'changes', 'reject']).nullable().default(null),
  rounds: z.number().default(0),
  taskId: z.string().nullable().default(null),
  goalId: z.string().nullable().default(null),
  conversationId: z.string().nullable().default(null),
  /** Where to see it in Worklyn. */
  link: z.string().nullable().default(null),
  startedAt: z.string(),
  endedAt: z.string().nullable().default(null),
});
export type StepState = z.infer<typeof stepStateSchema>;

/* ---------- Placeholders ---------- */

/**
 * Fill {{trigger.label}}, {{trigger.details}}, {{trigger.item.key}}, {{steps.s1.summary}},
 * {{steps.s1.status}}, {{steps.s1.verdict}} and {{steps.s1.link}}. Unknown ones become empty.
 */
export function fillTemplate(
  text: string,
  data: {
    trigger: { label: string; details: string; item: unknown };
    steps: Record<string, Pick<StepState, 'summary' | 'status' | 'verdict' | 'link'>>;
  },
): string {
  return text.replace(/\{\{\s*([a-z0-9_.-]+)\s*\}\}/gi, (_m, key: string) => {
    const [root, ...rest] = key.split('.');
    let value: unknown;
    if (root === 'trigger') {
      if (rest[0] === 'item') {
        value = rest
          .slice(1)
          .reduce<unknown>(
            (v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined),
            data.trigger.item,
          );
      } else if (rest[0] === 'label') value = data.trigger.label;
      else if (rest[0] === 'details') value = data.trigger.details;
    } else if (root === 'steps' && rest.length === 2) {
      const state = data.steps[rest[0]!];
      value = state ? state[rest[1] as keyof typeof state] : undefined;
    }
    if (value === undefined || value === null) return '';
    return typeof value === 'string' ? value : JSON.stringify(value);
  });
}

/** A new step id not used in the flow yet. */
export function newStepId(steps: FlowStep[]): string {
  const used = new Set(flatten(steps).map((s) => s.id));
  let n = 1;
  while (used.has(`s${n}`)) n++;
  return `s${n}`;
}
