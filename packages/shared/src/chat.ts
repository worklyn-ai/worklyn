import { z } from 'zod';
import { agentDraftSchema, agentRoleSchema } from './agents.js';
import { automationDraftSchema } from './automations.js';
import { planSchema } from './goals.js';
import {
  requestDraftSchema,
  requestDraftViewSchema,
  requestSolutionSchema,
  requestSplitSchema,
} from './requests.js';
import { aiChoiceSchema, engineIdSchema } from './engines.js';

/* ---------- Chat (D69) ---------- */

/** What the assistant can suggest turning a conversation into. */
export const chatProposalSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('goal'),
    title: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(20_000),
    /**
     * What this chat decided (D183): approach, APIs, screens, rules, open points. Saved with the
     * goal; every task reads it, on any machine.
     */
    brief: z
      .string()
      .trim()
      .default('')
      .transform((v) => v.slice(0, 20_000)),
    /** The plan agreed in chat (D183): the goal starts with it, without a Manager run. */
    plan: planSchema.nullable().optional().catch(null),
  }),
  z.object({
    kind: z.literal('tasks'),
    tasks: z
      .array(
        z.object({
          role: agentRoleSchema.exclude(['manager']),
          /** One of the workspace's own agents (D169), by its key; it does the task. */
          agent: z.string().trim().max(60).nullable().optional(),
          title: z.string().trim().min(1).max(120),
          description: z.string().trim().min(1).max(20_000),
        }),
      )
      .min(1)
      .max(10),
  }),
  /** A reusable agent (D100), only ever created after a person reviews it. */
  z.object({ kind: z.literal('agent'), agent: agentDraftSchema }),
  /** Something to ask the developers for (D218), sent only by the person. */
  z.object({ kind: z.literal('request'), request: requestDraftSchema }),
  /** The same for a big need, as several requests (D221). */
  z.object({ kind: z.literal('split'), split: requestSplitSchema }),
  /** Someone asked for it already (D221): the person can say they need it too. */
  z.object({ kind: z.literal('existing'), number: z.number().int().positive() }),
  /** How to build the request a chat is about (D253), saved with it by the developer. */
  requestSolutionSchema.extend({ kind: z.literal('solution') }),
  /** A question for whoever asked for it, sent by the developer (D253). */
  z.object({ kind: z.literal('question'), text: z.string().trim().min(1).max(4_000) }),
  /** An automation (D110), only ever saved after a person reviews it. */
  z.object({ kind: z.literal('automation'), automation: automationDraftSchema }),
  /**
   * A question with options to click (D174), like a terminal assistant asks: when there's a
   * real decision for the person, or something the assistant needs to know to go on.
   */
  z.object({
    kind: z.literal('choices'),
    question: z.string().trim().min(1).max(300),
    options: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(120),
          description: z.string().trim().max(400).default(''),
          /** The assistant's pick; shown first, marked Recommended. */
          recommended: z.boolean().default(false),
        }),
      )
      .min(2)
      .max(5),
  }),
]);
export type ChatProposal = z.infer<typeof chatProposalSchema>;

/**
 * A /command a project's chat can run (D175): one of the project's own skills or commands
 * (its .claude/ folder), or a skill of a plugin switched on for it. Unavailable ones are listed
 * too, with what to do, so the person sees why /name doesn't work.
 */
export const chatCommandSchema = z.object({
  /** Typed after "/", e.g. "plan-project" or "kit:plan-project". */
  command: z.string(),
  description: z.string(),
  /** builtin: Worklyn's own guided kickoff (D177), for projects without a workflow. */
  source: z.enum(['project', 'plugin', 'builtin']),
  /** The plugin's key (name@marketplace), for plugin skills. */
  plugin: z.string().nullable(),
  available: z.boolean(),
  /** Why it can't run here yet, and what to do. */
  note: z.string().nullable(),
});
export type ChatCommand = z.infer<typeof chatCommandSchema>;

/**
 * Worklyn's built-in guided kickoff (D177): an interview with options to click that writes a
 * product brief and the project guide, for projects without a plugin or harness of their own.
 */
export const BUILTIN_KICKOFF = 'worklyn:kickoff';

/** A /command name, as typed after "/" (D175). */
export const COMMAND_NAME = /^[A-Za-z0-9][\w.:-]{0,119}$/;

/** A file or image attached to a message (D71). */
export const attachmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  mime: z.string(),
  size: z.number(),
});
export type Attachment = z.infer<typeof attachmentSchema>;

export const ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;
export const attachmentUploadSchema = z.object({
  name: z.string().trim().min(1).max(200),
  mime: z.string().trim().max(120).default('application/octet-stream'),
  /** File contents, base64 encoded. */
  data: z
    .string()
    .min(1)
    .max(Math.ceil((ATTACHMENT_MAX_BYTES * 4) / 3) + 8),
});
export type AttachmentUpload = z.input<typeof attachmentUploadSchema>;

export const chatMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant']),
  /** A "result" reports back on work this chat started (D205). */
  kind: z.enum(['text', 'task_created', 'goal_created', 'rework', 'task_result', 'goal_result']),
  content: z.string(),
  attachments: z.array(attachmentSchema),
  author: z.object({ id: z.string(), name: z.string() }).nullable(),
  status: z.enum(['pending', 'done', 'failed']),
  error: z.string().nullable(),
  /** The hidden task answering it (assistant replies), or the task it created or reworked. */
  taskId: z.string().nullable(),
  proposal: chatProposalSchema.nullable(),
  /** The draft it drew (D219), in a chat that asks for work. */
  draft: requestDraftViewSchema.nullable().optional(),
  /** What was created from the proposal: a goal, or tasks. */
  proposalResult: z
    .object({
      goalId: z.string().nullable(),
      taskIds: z.array(z.string()),
      /** The agent made from an agent draft (D100). */
      agentId: z.string().nullable().optional(),
      /** The automation made from an automation draft (D110). */
      automationId: z.string().nullable().optional(),
      /** The request sent from a draft (D218). */
      requestId: z.string().nullable().optional(),
      /** All of them, when it was several (D221). */
      requestIds: z.array(z.string()).optional(),
      /** Set aside with "Not now" (D166): folded, and can still be used later. */
      dismissed: z.boolean().optional(),
      /** The option picked from a question (D174), or the person's own answer. */
      choice: z.string().optional(),
    })
    .nullable(),
  /** For assistant replies: where and how it ran. */
  run: z
    .object({
      workerName: z.string().nullable(),
      /** The AI and model that answered (D96). */
      engine: engineIdSchema.nullable(),
      model: z.string().nullable(),
      costUsd: z.number().nullable(),
      agentState: z.string(),
    })
    .nullable(),
  createdAt: z.string(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const conversationPurposeSchema = z.enum([
  'chat',
  'agent',
  'automation',
  'request',
  'study',
  'kit',
]);
export type ConversationPurpose = z.infer<typeof conversationPurposeSchema>;

export const conversationSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  taskId: z.string().nullable(),
  title: z.string(),
  createdBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  updatedAt: z.string(),
  /** True while an answer is being written. */
  busy: z.boolean(),
  /** The AI this chat uses (D96); engine null = the workspace's. */
  ai: aiChoiceSchema,
  /**
   * "agent": designing a new agent with the AI (D100). "request": asking for work in plain
   * words (D218), kept out of the developers' chat list. "study": the AI gets to know the
   * project (D248); its last answer is kept for every agent.
   */
  purpose: conversationPurposeSchema,
  /** The request a developer talks through here (D220). */
  requestId: z.string().nullable().optional(),
});
export type Conversation = z.infer<typeof conversationSchema>;

export const conversationDetailSchema = z.object({
  conversation: conversationSchema,
  messages: z.array(chatMessageSchema),
});
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;

export const conversationInputSchema = z.object({
  projectId: z.string().min(1),
  taskId: z.string().min(1).nullable().default(null),
  purpose: conversationPurposeSchema.default('chat'),
});
export type ConversationInput = z.input<typeof conversationInputSchema>;

export const sendMessageSchema = z.object({
  content: z.string().trim().max(20_000).default(''),
  /**
   * "ask": an answer from a read-only agent. "change": turn it into work: a new task in a
   * project chat, or a new attempt with this feedback in a task chat.
   */
  mode: z.enum(['ask', 'change']).default('ask'),
  /**
   * Who does a change in a project chat: "manager" starts a goal the Manager plans (and you
   * approve); another role creates one task for that agent.
   */
  role: agentRoleSchema.default('manager'),
  /** A custom agent (D73) to make the change; its role is used. */
  agentId: z.string().min(1).optional(),
  /** Uploaded attachments to include (D71). */
  attachmentIds: z.array(z.string()).max(8).default([]),
  /** The AI to answer or do it (D96), remembered for the chat; omitted = unchanged. */
  ai: aiChoiceSchema.optional(),
});
export type SendMessageInput = z.input<typeof sendMessageSchema>;

export const conversationUpdateSchema = z
  .object({
    title: z.string().trim().min(1, 'Give the chat a name').max(120),
    /** The AI this chat uses (D96). */
    ai: aiChoiceSchema,
  })
  .partial();

export const acceptProposalSchema = z.object({
  proposal: chatProposalSchema,
  /** Who runs the goal or tasks (D183): a teammate, or null for the person accepting. */
  assigneeId: z.string().min(1).max(64).nullable().optional(),
  /** Ignore the chat's plan and let the Manager plan the goal, for approval (D183). */
  managerPlans: z.boolean().optional(),
});
export type AcceptProposalInput = z.input<typeof acceptProposalSchema>;
