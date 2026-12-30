import { z } from 'zod';
import { agentRoleSchema, agentStateSchema } from './agents.js';
import { testRunSchema, verdictSchema } from './checks.js';
import { aiChoiceSchema, engineIdSchema } from './engines.js';
import { BRANCH } from './git.js';

/* ---------- Runtime events (normalized from each AI's JSON stream, D96) ---------- */

export const runtimeEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('started'),
    sessionId: z.string().nullable(),
    model: z.string().nullable(),
  }),
  z.object({ type: z.literal('thinking'), text: z.string() }),
  z.object({ type: z.literal('message'), text: z.string() }),
  z.object({
    type: z.literal('tool_use'),
    id: z.string(),
    tool: z.string(),
    /** Short human summary, e.g. a file path or the command. */
    summary: z.string(),
    /**
     * For file edits (D123): the text replaced and the text put in its place, clipped, so the
     * console can show the change as a diff. Writes have an empty `old`.
     */
    changes: z
      .array(z.object({ old: z.string(), new: z.string() }))
      .max(20)
      .optional(),
  }),
  z.object({
    type: z.literal('tool_result'),
    id: z.string(),
    ok: z.boolean(),
    preview: z.string(),
  }),
  z.object({ type: z.literal('log'), level: z.enum(['info', 'warn', 'error']), text: z.string() }),
  z.object({
    type: z.literal('done'),
    ok: z.boolean(),
    summary: z.string(),
    turns: z.number().nullable(),
    costUsd: z.number().nullable(),
    tokensIn: z.number().nullable(),
    tokensOut: z.number().nullable(),
  }),
]);
export type RuntimeEvent = z.infer<typeof runtimeEventSchema>;

/** Which live animation an event implies (architecture §10). */
export function stateForEvent(event: RuntimeEvent): z.infer<typeof agentStateSchema> | null {
  switch (event.type) {
    case 'started':
    case 'thinking':
    case 'message':
      return 'thinking';
    case 'tool_use':
      if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(event.tool)) return 'editing';
      if (event.tool === 'Bash' || event.tool === 'PowerShell') return 'running';
      return 'thinking';
    case 'done':
      return event.ok ? 'waiting_review' : 'failed';
    default:
      return null;
  }
}

/* ---------- Tasks & executions ---------- */

export const taskStatusSchema = z.enum([
  /** Waiting for its dependencies to be merged. */
  'pending',
  'ready',
  'running',
  'review',
  /** Accepted without a goal branch (standalone task). */
  'accepted',
  /** Accepted and merged into the goal branch. */
  'merged',
  'merge_conflict',
  'failed',
  'cancelled',
]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const executionStatusSchema = z.enum([
  'queued',
  'leased',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'lost',
]);
export type ExecutionStatus = z.infer<typeof executionStatusSchema>;

export const taskInputSchema = z.object({
  projectId: z.string().min(1),
  role: agentRoleSchema.exclude(['manager']),
  title: z.string().trim().min(1, 'Required').max(120),
  description: z.string().trim().min(1, 'Describe what the agent should do').max(20_000),
  /** A custom agent (D73) to do it instead of the role's built-in agent. */
  agentId: z.string().min(1).optional(),
  /** Which AI and model (D96); omitted = the agent's or workspace's. */
  ai: aiChoiceSchema.optional(),
  /** A small, low-risk change (D107): may run on the AI's fastest model. */
  quick: z.boolean().optional(),
  /** Plan first (D155): the agent proposes a plan to approve before it changes anything. */
  planFirst: z.boolean().optional(),
  /** Who runs it (D183): a teammate's machine and AI account; owners only. */
  assigneeId: z.string().min(1).max(64).nullable().optional(),
  /** Start from this branch, and go back into it (D226); omitted = the project's default. */
  baseBranch: z.string().regex(BRANCH, 'Invalid branch name').nullable().optional(),
});
export type TaskInput = z.input<typeof taskInputSchema>;

export const fileChangeSchema = z.object({
  path: z.string(),
  additions: z.number(),
  deletions: z.number(),
});
export type FileChange = z.infer<typeof fileChangeSchema>;

export const executionSchema = z.object({
  id: z.string(),
  attempt: z.number(),
  status: executionStatusSchema,
  workerId: z.string().nullable(),
  workerName: z.string().nullable(),
  /** The AI and model that ran it (D96); null before it starts. */
  engine: engineIdSchema.nullable(),
  model: z.string().nullable(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  exitReason: z.string().nullable(),
  summary: z.string().nullable(),
  costUsd: z.number().nullable(),
  tokensIn: z.number().nullable(),
  tokensOut: z.number().nullable(),
  headSha: z.string().nullable(),
  changes: z.array(fileChangeSchema),
  agentState: agentStateSchema,
  /** Reviewer feedback this attempt was asked to address. */
  feedback: z.string().nullable(),
  /** Plan first (D155): this attempt only proposed a plan, nothing changed. */
  planOnly: z.boolean(),
  /** Why a queued run has not started yet, e.g. no worker has a required plugin. */
  waitReason: z.string().nullable(),
  /** Whose machine (and AI account) ran it; null for a shared machine or before it starts. */
  workerOwnerId: z.string().nullable(),
  /** What a check decided (D261); null when it didn't say. */
  verdict: verdictSchema.nullable(),
  /** The project's tests, run by Worklyn after the work (D262); null = not run. */
  tests: testRunSchema.nullable(),
});
export type Execution = z.infer<typeof executionSchema>;

export const taskSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  role: agentRoleSchema,
  /** Custom agent doing it (D73); null = the role's built-in agent. */
  agentId: z.string().nullable(),
  /** Pull request opened for this task alone (D77). */
  prUrl: z.string().nullable(),
  /** The AI chosen for this task (D96); engine null = the agent's or workspace's. */
  ai: aiChoiceSchema,
  /** A small task (D107): runs on the AI's fastest model when no model is chosen. */
  quick: z.boolean(),
  /** Who asked for it (D108): its goal's creator, else the task's; null for Worklyn itself. */
  askedBy: z.string().nullable(),
  /** Whose machine and AI account run it (D183): its own assignee, else its goal's; null = who asked. */
  assigneeId: z.string().nullable(),
  /** Assigned on the task itself, not inherited from its goal. */
  assignedHere: z.boolean(),
  title: z.string(),
  description: z.string(),
  status: taskStatusSchema,
  branch: z.string(),
  /** Outside a goal: what it started from and goes back into (D226); null = the default. */
  baseBranch: z.string().nullable(),
  goalId: z.string().nullable(),
  kind: z.enum(['work', 'plan', 'chat', 'check']),
  key: z.string().nullable(),
  /** The check whose findings this task repairs (D261). */
  fixesTaskId: z.string().nullable(),
  dependsOn: z.array(z.string()),
  acceptanceCriteria: z.array(z.string()),
  /** Flow sync state (null when the project is not linked to Flow). */
  flow: z.object({ taskId: z.string().nullable(), error: z.string().nullable() }).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  latestExecution: executionSchema.nullable(),
});
export type Task = z.infer<typeof taskSchema>;

/** A file as a task's agent left it (D125), read from the task's branch on the server. */
export const taskFileSchema = z.object({
  path: z.string(),
  /** The commit it was read from (short). */
  ref: z.string(),
  /** Empty for a binary file. */
  content: z.string(),
  binary: z.boolean(),
  /** Lines this task added or changed, 1-based, compared with the default branch. */
  changedLines: z.array(z.number()),
});
export type TaskFile = z.infer<typeof taskFileSchema>;

/* ---------- People on the work (D108) ---------- */

/** What a person did on a task or goal, from its history. */
export const personRoleSchema = z.enum([
  'asked',
  'approved',
  'edited',
  'ran',
  'continued',
  'reviewed',
  'accepted',
  'shipped',
]);
export type PersonRole = z.infer<typeof personRoleSchema>;

export const PERSON_ROLE_LABELS: Record<PersonRole, string> = {
  asked: 'Asked for it',
  approved: 'Approved the plan',
  edited: 'Changed the plan',
  ran: 'Ran on their machine',
  continued: 'Continued it',
  reviewed: 'Asked for changes',
  accepted: 'Accepted',
  shipped: 'Shipped',
};

/** A person involved in the work, first involvement first. */
export const personSchema = z.object({ userId: z.string(), roles: z.array(personRoleSchema) });
export type Person = z.infer<typeof personSchema>;

/** One page of tasks and the total that match (D84). */
export interface TaskPage {
  items: Task[];
  total: number;
}

export const executionEventSchema = z.object({
  seq: z.number(),
  at: z.string(),
  event: runtimeEventSchema,
});
export type ExecutionEvent = z.infer<typeof executionEventSchema>;

/* ---------- Workers ---------- */

export const workerSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['local', 'remote']),
  online: z.boolean(),
  os: z.string().nullable(),
  claudeVersion: z.string().nullable(),
  maxConcurrency: z.number(),
  /** Coding AIs installed (D96), and until when each is paused after a usage limit. */
  engines: z.array(
    z.object({ id: engineIdSchema, version: z.string(), pausedUntil: z.string().nullable() }),
  ),
  /** Installed Claude Code plugins, as last reported. */
  plugins: z.array(z.string()),
  /** Whose machine this is (D68); null = shared by the team. */
  owner: z.object({ id: z.string(), name: z.string() }).nullable(),
  /** Only runs work its owner asked for (D82). */
  onlyOwnerTasks: z.boolean(),
  /** Paused after a usage limit on every AI it has (D83): until when, and why. */
  pausedUntil: z.string().nullable(),
  pauseReason: z.string().nullable(),
  running: z.number(),
  lastSeenAt: z.string().nullable(),
});
export type Worker = z.infer<typeof workerSchema>;

/* ---------- Server-sent events to the UI ---------- */

export type LiveEvent =
  | { type: 'task.updated'; taskId: string }
  | {
      type: 'execution.event';
      taskId: string;
      executionId: string;
      seq: number;
      at: string;
      event: RuntimeEvent;
    }
  /** The answer an agent is writing right now, so far (D95). Never stored. */
  | { type: 'execution.partial'; taskId: string; executionId: string; text: string }
  | { type: 'goal.updated'; goalId: string }
  | { type: 'request.updated'; requestId: string }
  | { type: 'workers.updated' }
  /** Who can open which project changed (D217), or someone's role. */
  | { type: 'team.updated' }
  /** New plan limits (D199) were read; who may see which is decided when they are asked for. */
  | { type: 'limits.updated' }
  | { type: 'chat.updated'; conversationId: string }
  /** Automations and their runs changed (D110). */
  | { type: 'automations.updated' }
  /** Someone's Inbox changed (D110). */
  | { type: 'inbox.updated'; userId: string; itemId?: string };

export const workerInputSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(60),
  maxConcurrency: z.number().int().min(1).max(8).default(2),
  /** Whose machine it is (D68); omitted = the person adding it. */
  ownerUserId: z.string().nullable().optional(),
});
export type WorkerInput = z.input<typeof workerInputSchema>;

/** Owner changes to a worker (D62): its name and how many agents it runs at once. */
export const workerUpdateSchema = z
  .object({
    name: z.string().trim().min(1, 'Required').max(60),
    maxConcurrency: z.number().int().min(1).max(8),
    ownerUserId: z.string().nullable(),
    onlyOwnerTasks: z.boolean(),
  })
  .partial();
export type WorkerUpdateInput = z.input<typeof workerUpdateSchema>;

/** Change the AI for a task's next runs (D96). */
export const taskAiInputSchema = z.object({ ai: aiChoiceSchema });
export type TaskAiInput = z.input<typeof taskAiInputSchema>;

/** Retry a failed or stopped task (D83); onMyMachine pins it to the asker's own machines. */
export const retryInputSchema = z.object({ onMyMachine: z.boolean().default(false) });

/**
 * Try a task or goal (D77, D127): with `folder`, your own worker puts the branch into your own
 * clone at that path; without it, the server puts it into a local project's folder.
 */
export const tryInputSchema = z.object({
  folder: z.string().trim().min(1).max(500).nullable().default(null),
});
export type TryInput = z.input<typeof tryInputSchema>;
/** Where a tried branch now is. `yours`: in your own clone, put there by your worker. */
export const tryResultSchema = z.object({
  folder: z.string(),
  branch: z.string(),
  yours: z.boolean(),
});
export type TryResult = z.infer<typeof tryResultSchema>;
export type RetryInput = z.input<typeof retryInputSchema>;

export const enrolledWorkerSchema = z.object({ worker: workerSchema, token: z.string() });
export type EnrolledWorker = z.infer<typeof enrolledWorkerSchema>;

/** A task's changes as a diff (D145): only what this task changed, file by file. */
export const taskDiffSchema = z.object({
  /** Short commits compared: where the task started, and its result. */
  base: z.string(),
  head: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      /** Unified diff text with no context limit cut; empty for binary files. */
      patch: z.string(),
      binary: z.boolean(),
    }),
  ),
  /** Files left out because the diff was too large to show. */
  omitted: z.number(),
});
export type TaskDiff = z.infer<typeof taskDiffSchema>;

/** A note for the agent, queued while it runs (D148). */
export const taskNoteSchema = z.object({
  id: z.string(),
  text: z.string(),
  authorId: z.string().nullable(),
  authorName: z.string().nullable(),
  createdAt: z.string(),
  /** When it went to the agent with an attempt; null = still waiting. */
  sentAt: z.string().nullable(),
});
export type TaskNote = z.infer<typeof taskNoteSchema>;
export const taskNoteInputSchema = z.object({
  text: z.string().trim().min(1).max(5000),
  attachmentIds: z.array(z.string().max(64)).max(8).default([]),
});

/** One attempt of a task, as a checkpoint to go back to (D156). */
export const attemptSchema = z.object({
  attempt: z.number(),
  status: z.string(),
  endedAt: z.string().nullable(),
  summary: z.string().nullable(),
  files: z.number(),
  planOnly: z.boolean(),
  /** It produced code that can be restored. */
  restorable: z.boolean(),
  /** It is what the task branch holds now. */
  current: z.boolean(),
});
export type Attempt = z.infer<typeof attemptSchema>;

/**
 * An accepted task that can still go back to its agent (D161): standalone, with code, and
 * nothing has left Worklyn yet (no pull request). Accepting it changed nothing in git, so a
 * new attempt simply carries on on its branch.
 */
export function canReopen(
  task: Pick<Task, 'kind' | 'status' | 'goalId' | 'prUrl' | 'latestExecution'>,
): boolean {
  const e = task.latestExecution;
  return (
    task.kind === 'work' &&
    task.status === 'accepted' &&
    !task.goalId &&
    !task.prUrl &&
    !!e &&
    !e.planOnly &&
    e.changes.length > 0
  );
}
