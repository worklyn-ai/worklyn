import { z } from 'zod';
import { agentRoleSchema } from './agents.js';
import { aiChoiceSchema } from './engines.js';
import { flowSchema } from './flows.js';

/*
 * Automations (D110): When → Do → Then. A schedule (or Run now) starts a run; an optional
 * check runs a plain command without AI; then an action (ask, task or goal) runs, only when the
 * check fails if there is one; the result lands in the Inbox.
 */

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const validZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const automationScheduleSchema = z.object({
  frequency: z.enum(['hourly', 'daily', 'weekdays', 'weekly']),
  /** HH:MM local time; hourly runs use only the minutes. */
  time: z.string().regex(TIME, 'Use a time like 09:00'),
  /** For weekly: 0 = Sunday … 6 = Saturday. */
  weekday: z.number().int().min(0).max(6).default(1),
  /** IANA zone, e.g. Asia/Phnom_Penh. */
  timezone: z.string().max(64).refine(validZone, 'Unknown time zone'),
});
export type AutomationSchedule = z.infer<typeof automationScheduleSchema>;

const prompt = z.string().trim().min(1, 'Say what to do').max(8000);
const title = z.string().trim().min(1, 'Required').max(120);
/**
 * With one of your own agents the job can be left out: the agent's instructions already say
 * what it does (D112). Built-in agents and the Manager need to be told.
 */
const agentPrompt = z.string().trim().max(8000).default('');
/** A file path inside the project: relative, no "..", no drive or leading slash. */
const savePath = z
  .string()
  .trim()
  .min(1, 'Enter a path, like docs/reports/{date}.md')
  .max(200)
  .refine(
    (p) => !/^([a-z]:|[\\/])/i.test(p) && !p.split(/[\\/]/).includes('..') && !p.includes('\0'),
    'Use a path inside the project, like docs/reports/{date}.md',
  );

/** A saved file's path for a run on this day: {date} becomes YYYY-MM-DD. */
export const resolveSavePath = (path: string, at: Date) =>
  path.replace(/\{date\}/g, at.toISOString().slice(0, 10));
const agentTitle = z.string().trim().max(120).default('');

export const automationActionSchema = z
  .discriminatedUnion('kind', [
    /** Only the check: its result is the report. */
    z.object({ kind: z.literal('none') }),
    /**
     * A read-only question; the answer arrives as a private chat. A custom agent (D111) answers
     * with its own know-how; none = the Manager.
     */
    z.object({
      kind: z.literal('ask'),
      /** A role's built-in specialist answers; "manager" for general answers. */
      role: agentRoleSchema.default('manager'),
      agentId: z.string().min(1).nullable().default(null),
      prompt: agentPrompt,
    }),
    /** An agent does a task on its own branch; it waits for review like any task. */
    z.object({
      kind: z.literal('task'),
      role: agentRoleSchema.exclude(['manager']),
      agentId: z.string().min(1).nullable().default(null),
      /** Empty: the automation's name. */
      title: agentTitle,
      prompt: agentPrompt,
      /**
       * Also save the result as a file in the project (D114), e.g. docs/reports/{date}.md;
       * it then waits for review like any change. {date} becomes the run's date.
       */
      saveTo: savePath.nullable().default(null),
      /**
       * Also post the result to a connected service where agents may make changes (D114):
       * a connector's id, or "flow".
       */
      postTo: z.string().min(1).max(100).nullable().default(null),
    }),
    /** The Manager plans a goal; nothing runs until a person approves the plan. */
    z.object({ kind: z.literal('goal'), title, prompt }),
  ])
  .superRefine((a, ctx) => {
    if ((a.kind !== 'ask' && a.kind !== 'task') || a.agentId) return;
    if (!a.prompt) {
      ctx.addIssue({
        code: 'custom',
        path: ['prompt'],
        message: a.kind === 'ask' ? 'Ask a question' : 'Say what to do',
      });
    }
    if (a.kind === 'task' && !a.title)
      ctx.addIssue({ code: 'custom', path: ['title'], message: 'Required' });
  });
export type AutomationAction = z.infer<typeof automationActionSchema>;

export const automationCheckSchema = z.object({
  /** A command run in the project's checkout on a worker, e.g. "pnpm install && pnpm test". */
  command: z.string().trim().min(1, 'Enter a command').max(500),
  /** Stopped after this long. */
  timeoutMinutes: z.number().int().min(1).max(60).default(15),
});
export type AutomationCheck = z.infer<typeof automationCheckSchema>;

/**
 * Something that happens and starts an automation (D115), instead of (or besides Run now) a
 * schedule. Kept small and plain: no expressions to learn.
 */
export const automationEventSchema = z.discriminatedUnion('kind', [
  /** New commits on the project's main branch (pushed by anyone, or shipped from Worklyn). */
  z.object({ kind: z.literal('push') }),
  /** A task in the project finishes: done (or ready for review), failed, or either. */
  z.object({
    kind: z.literal('task_finished'),
    outcome: z.enum(['done', 'failed', 'any']).default('done'),
  }),
  /** A goal in the project is delivered: merged into the main branch or opened as a PR. */
  z.object({ kind: z.literal('goal_delivered') }),
  /**
   * A webhook is called (GitHub, GitLab, Gitea or anything that can send one). With a
   * filter, only calls whose event name or body contains that text start it.
   */
  z.object({
    kind: z.literal('webhook'),
    filter: z.string().trim().max(200).nullable().default(null),
  }),
  /**
   * A new item in a connected service (D116), e.g. a new Jira issue: a tool that lists items is
   * called every couple of minutes, and each item starts it once.
   */
  z.object({
    kind: z.literal('service_item'),
    serviceId: z.string().min(1, 'Pick a service').max(100),
    tool: z.string().min(1, 'Pick a tool that lists items').max(200),
    args: z.record(z.string().max(100), z.string().max(4000)).default({}),
  }),
  /**
   * Someone in the workspace writes to its Telegram bot (D119). With a filter, only messages
   * that contain that text start it.
   */
  z.object({
    kind: z.literal('telegram'),
    filter: z.string().trim().max(200).nullable().default(null),
  }),
]);
export type AutomationEvent = z.infer<typeof automationEventSchema>;

const automationFields = {
  projectId: z.string().min(1),
  name: z.string().trim().min(1, 'Name it').max(80),
  enabled: z.boolean().default(true),
  /** null = only when someone clicks Run now. */
  schedule: automationScheduleSchema.nullable(),
  check: automationCheckSchema.nullable().default(null),
  action: automationActionSchema,
  /** "always": every result; "problems": only failures and work waiting for you. */
  notify: z.enum(['always', 'problems']).default('always'),
  /** A scheduled run is skipped when the project's branch has not moved since the last one. */
  skipIfUnchanged: z.boolean().default(true),
  /** Scheduled runs a day at most (Run now does not count). */
  maxRunsPerDay: z.number().int().min(1).max(48).default(4),
  /** Which AI and model run it (D111); null = the agent's, or the workspace's. */
  ai: aiChoiceSchema.nullable().default(null),
  /** An agent run (answer or task) is stopped after this long (D111). */
  timeLimitMinutes: z.number().int().min(5).max(180).default(30),
  /** Starts when this happens (D115); null = on its schedule, or Run now only. */
  event: automationEventSchema.nullable().default(null),
  /** Steps run in order with If branches (D116); null = the simple form (check, then action). */
  flow: flowSchema.nullable().default(null),
};

const somethingToDo = (a: {
  check: AutomationCheck | null;
  action: AutomationAction;
  flow?: unknown;
}) => !!a.flow || a.check !== null || a.action.kind !== 'none';
/** A schedule or an event starts it, not both. */
const oneStart = (a: { schedule: unknown; event: unknown }) => !(a.schedule && a.event);

export const automationInputSchema = z
  .object(automationFields)
  .refine(somethingToDo, { message: 'Add a check or something to do', path: ['action'] })
  .refine(oneStart, { message: 'Pick a schedule or an event, not both', path: ['event'] });
export type AutomationInput = z.input<typeof automationInputSchema>;

/** Creating one, possibly from an AI draft in a chat (its message is then marked used). */
export const automationCreateSchema = z
  .object({ ...automationFields, fromMessageId: z.string().min(1).optional() })
  .refine(somethingToDo, { message: 'Add a check or something to do', path: ['action'] })
  .refine(oneStart, { message: 'Pick a schedule or an event, not both', path: ['event'] });
export type AutomationCreateInput = z.input<typeof automationCreateSchema>;

export type AutomationFields = z.output<typeof automationInputSchema>;

/** A change: only the fields sent (no defaults, so nothing unsent is reset). */
export const automationUpdateSchema = z
  .object({
    name: automationFields.name,
    enabled: z.boolean(),
    schedule: automationScheduleSchema.nullable(),
    check: automationCheckSchema.nullable(),
    action: automationActionSchema,
    notify: z.enum(['always', 'problems']),
    skipIfUnchanged: z.boolean(),
    maxRunsPerDay: z.number().int().min(1).max(48),
    ai: aiChoiceSchema.nullable(),
    timeLimitMinutes: z.number().int().min(5).max(180),
    event: automationEventSchema.nullable(),
    flow: flowSchema.nullable(),
  })
  .partial();
export type AutomationUpdate = z.input<typeof automationUpdateSchema>;
export type AutomationPatch = z.output<typeof automationUpdateSchema>;

/** What the AI drafts from a sentence (D110); a person reviews it in the form. */
/** A draft's event: "a new item in a service" may leave the service for the form (D118). */
const draftEventSchema = z.union([
  automationEventSchema,
  z.object({
    kind: z.literal('service_item'),
    serviceId: z.string().max(100),
    tool: z.string().max(200),
    args: z.record(z.string().max(100), z.string().max(4000)).default({}),
  }),
]);

export const automationDraftSchema = z.object({
  name: automationFields.name,
  schedule: automationScheduleSchema.omit({ timezone: true }).nullable(),
  check: automationCheckSchema.nullable().default(null),
  action: automationActionSchema,
  notify: automationFields.notify,
  /** Starts when this happens instead of on a schedule (D115). */
  event: draftEventSchema.nullable().default(null),
  /**
   * Steps instead of the check and action (D116), drafted from a sentence (D118). A flow that
   * does not hold together is left out rather than losing the rest of the draft.
   */
  flow: flowSchema.nullable().default(null).catch(null),
});
export type AutomationDraft = z.infer<typeof automationDraftSchema>;

export const automationRunStatusSchema = z.enum([
  /** Something happened while a run was going (D258): it starts when that one ends. */
  'waiting',
  'running',
  /** The check passed: nothing to do. */
  'passed',
  /** The action finished: an answer, a task waiting for review, a goal to approve. */
  'done',
  'failed',
  'skipped',
]);
export type AutomationRunStatus = z.infer<typeof automationRunStatusSchema>;

export const automationRunSchema = z.object({
  id: z.string(),
  status: automationRunStatusSchema,
  trigger: z.enum(['schedule', 'manual', 'event']),
  /** What happened, for runs an event started (D115), e.g. "3 new commits on main". */
  event: z.string().nullable(),
  /** Why it was skipped or failed, or what it did. */
  note: z.string().nullable(),
  /** The check's task, the action's task (or chat answer), the goal, the chat. */
  checkTaskId: z.string().nullable(),
  taskId: z.string().nullable(),
  goalId: z.string().nullable(),
  conversationId: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  /** What its AI runs cost, when the AI reports it (D111). */
  costUsd: z.number().nullable(),
  /** A flow run's steps so far, in order (D116): the run timeline. */
  steps: z
    .array(
      z.object({
        id: z.string(),
        status: z.enum(['running', 'waiting', 'success', 'failure', 'skipped']),
        summary: z.string(),
        verdict: z.enum(['approve', 'changes', 'reject']).nullable(),
        rounds: z.number(),
        link: z.string().nullable(),
      }),
    )
    .nullable(),
  /** A flow run waiting for a person to approve (D116). */
  approval: z.object({ stepId: z.string(), message: z.string(), until: z.string() }).nullable(),
});
export type AutomationRun = z.infer<typeof automationRunSchema>;

export const automationSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  schedule: automationScheduleSchema.nullable(),
  check: automationCheckSchema.nullable(),
  action: automationActionSchema,
  notify: z.enum(['always', 'problems']),
  skipIfUnchanged: z.boolean(),
  maxRunsPerDay: z.number(),
  ai: aiChoiceSchema.nullable(),
  timeLimitMinutes: z.number(),
  event: automationEventSchema.nullable(),
  /** Its webhook address (a path on this server) and whether it has a secret yet (D115). */
  webhook: z.object({ path: z.string(), hasSecret: z.boolean() }).nullable(),
  flow: flowSchema.nullable(),
  createdBy: z.string().nullable(),
  /** Why it switched itself off, e.g. after failing three times in a row. */
  pausedReason: z.string().nullable(),
  nextRunAt: z.string().nullable(),
  /** The latest runs, newest first. */
  runs: z.array(automationRunSchema),
  /** Whether the viewer may change it: its creator, or an owner. */
  canEdit: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Automation = z.infer<typeof automationSchema>;

/** One page of an automation's runs, newest first (D259). */
export interface AutomationRunPage {
  items: AutomationRun[];
  total: number;
}

/* ---------- Inbox (D110) ---------- */

export const notificationSchema = z.object({
  id: z.string(),
  tone: z.enum(['success', 'info', 'warning', 'danger']),
  title: z.string(),
  body: z.string(),
  /** Where it leads in the app, e.g. /tasks/…. */
  link: z.string().nullable(),
  /** Null while anything about it is unread. */
  readAt: z.string().nullable(),
  createdAt: z.string(),
  /** How many there are about the same task, goal or chat: only the newest is listed (D204). */
  updates: z.number(),
});
export type Notification = z.infer<typeof notificationSchema>;

export const inboxSchema = z.object({
  items: z.array(notificationSchema),
  unread: z.number(),
  /** Unread approvals, warnings and failures: what the bell counts (D204). */
  needsYou: z.number(),
  /** Pass as `before` for the next page; null at the end. */
  next: z.string().nullable(),
});
/** needs: unread approvals, warnings and failures; all: everything, read or not. */
export const inboxViewSchema = z.enum(['needs', 'all']);
export type InboxView = z.infer<typeof inboxViewSchema>;
export type Inbox = z.infer<typeof inboxSchema>;

/* ---------- Schedules ---------- */

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "Weekdays at 09:00", "Every hour at :15", "Mondays at 18:30". */
/** "When a task finishes", "On new commits to main"… (D115). */
export function describeEvent(e: AutomationEvent, mainBranch = 'main'): string {
  switch (e.kind) {
    case 'push':
      return `On new commits to ${mainBranch}`;
    case 'task_finished':
      return e.outcome === 'failed'
        ? 'When a task fails'
        : e.outcome === 'any'
          ? 'When a task finishes'
          : 'When a task is done';
    case 'goal_delivered':
      return 'When a goal is delivered';
    case 'webhook':
      return e.filter ? `When its webhook is called (${e.filter})` : 'When its webhook is called';
    case 'service_item':
      return 'When a new item appears in a service';
    case 'telegram':
      return e.filter
        ? `When someone writes “${e.filter}” to the Telegram bot`
        : 'When someone writes to the Telegram bot';
  }
}

/** What starts it: an event, a schedule, or only Run now. */
export function describeTrigger(
  schedule: AutomationSchedule | Omit<AutomationSchedule, 'timezone'> | null,
  event: AutomationEvent | null,
): string {
  if (event) return describeEvent(event);
  return describeSchedule(schedule ? { timezone: 'UTC', ...schedule } : null);
}

export function describeSchedule(s: AutomationSchedule | null): string {
  if (!s) return 'Only when you run it';
  switch (s.frequency) {
    case 'hourly':
      return `Every hour at :${s.time.slice(3)}`;
    case 'daily':
      return `Every day at ${s.time}`;
    case 'weekdays':
      return `Weekdays at ${s.time}`;
    case 'weekly':
      return `${WEEKDAYS[s.weekday]}s at ${s.time}`;
  }
}

interface Parts {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
}

function zoned(ms: number, timeZone: string): Parts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour') % 24, mi: get('minute') };
}

/** The moment a local wall-clock time happens in a zone (the later one across a DST change). */
function fromZoned(p: Parts, timeZone: string): number {
  const wanted = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const seen = zoned(guess, timeZone);
    const diff = wanted - Date.UTC(seen.y, seen.m - 1, seen.d, seen.h, seen.mi);
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

/** When a schedule next runs after a moment (ms), in its own time zone. */
export function nextRunAt(s: AutomationSchedule, after: number): number {
  const [hh, mm] = s.time.split(':').map(Number) as [number, number];
  const now = zoned(after, s.timezone);
  if (s.frequency === 'hourly') {
    let at = fromZoned({ ...now, mi: mm }, s.timezone);
    while (at <= after) at += 3_600_000;
    return at;
  }
  for (let i = 0; i < 9; i++) {
    const day = new Date(Date.UTC(now.y, now.m - 1, now.d + i));
    const weekday = day.getUTCDay();
    if (s.frequency === 'weekdays' && (weekday === 0 || weekday === 6)) continue;
    if (s.frequency === 'weekly' && weekday !== s.weekday) continue;
    const at = fromZoned(
      { y: day.getUTCFullYear(), m: day.getUTCMonth() + 1, d: day.getUTCDate(), h: hh, mi: mm },
      s.timezone,
    );
    if (at > after) return at;
  }
  // Unreachable for valid schedules; try again in an hour.
  return after + 3_600_000;
}
