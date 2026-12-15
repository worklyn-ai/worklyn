import { z } from 'zod';

/**
 * Shadow clone (D185): a person's clone reviews their tasks first, the way they would. Off by
 * default. Shadow: it only suggests, and each of the person's own decisions is compared with
 * its verdict. Act: it may also send work back by itself (never accept, merge or ship).
 */
export const cloneModeSchema = z.enum(['off', 'shadow', 'act']);
export type CloneMode = z.infer<typeof cloneModeSchema>;

export const cloneSchema = z.object({
  mode: cloneModeSchema,
  /** How I work, in the person's own words. */
  profile: z.string(),
  /** Learned from their review comments, newest first. */
  learned: z.array(z.string()),
  /** Decisions compared with the clone's verdict, and how many it agreed with. */
  compared: z.number(),
  agreed: z.number(),
  /** In act mode, it may accept small results (D186). */
  autoAccept: z.boolean(),
  /** It has agreed with you often enough to be allowed that. */
  canAutoAccept: z.boolean(),
});
export type Clone = z.infer<typeof cloneSchema>;

export const cloneInputSchema = z.object({
  mode: cloneModeSchema.optional(),
  profile: z.string().max(8000).optional(),
  /** Lines of "learned" to keep (the rest are forgotten). */
  learned: z.array(z.string().max(500)).max(60).optional(),
  autoAccept: z.boolean().optional(),
});
export type CloneInput = z.infer<typeof cloneInputSchema>;

export const cloneVerdictSchema = z.enum(['accept', 'changes']);
export type CloneVerdict = z.infer<typeof cloneVerdictSchema>;

/** Small accepts unlock after this many compared decisions, at this agreement or more (D186). */
export const CLONE_TRUST = { decisions: 20, agreement: 0.9 } as const;
/** "Small": a quick task, or at most this many files and changed lines. */
export const CLONE_SMALL = { files: 3, lines: 40 } as const;

export const cloneReviewSchema = z.object({
  id: z.string(),
  /** review: a result; answer: a question the agent asked (D186). */
  kind: z.enum(['review', 'answer']),
  /** The agent's question, for an answer. */
  question: z.string(),
  /** For an answer: sure enough to answer in act mode. */
  confident: z.boolean(),
  taskId: z.string(),
  attempt: z.number(),
  /** Whose clone. */
  userId: z.string(),
  status: z.enum(['running', 'done', 'failed', 'stale']),
  verdict: cloneVerdictSchema.nullable(),
  reason: z.string(),
  /** What it would tell the agent (or told it, when it acted); for an answer, the answer. */
  feedback: z.string(),
  acted: z.boolean(),
  humanVerdict: cloneVerdictSchema.nullable(),
  agreed: z.boolean().nullable(),
  createdAt: z.string(),
});
export type CloneReview = z.infer<typeof cloneReviewSchema>;

/** What the clone's answer to a question must end with (D186). */
export const cloneReplySchema = z.object({
  answer: z.string().trim().min(1).max(2000),
  confident: z.boolean().catch(false),
  reason: z.string().trim().max(2000).catch(''),
});

/** What the clone's run must end with. */
export const cloneAnswerSchema = z.object({
  verdict: cloneVerdictSchema,
  reason: z.string().trim().min(1).max(2000),
  feedback: z.string().trim().max(6000).catch(''),
});
