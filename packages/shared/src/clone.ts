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
});
export type Clone = z.infer<typeof cloneSchema>;

export const cloneInputSchema = z.object({
  mode: cloneModeSchema.optional(),
  profile: z.string().max(8000).optional(),
  /** Lines of "learned" to keep (the rest are forgotten). */
  learned: z.array(z.string().max(500)).max(60).optional(),
});
export type CloneInput = z.infer<typeof cloneInputSchema>;

export const cloneVerdictSchema = z.enum(['accept', 'changes']);
export type CloneVerdict = z.infer<typeof cloneVerdictSchema>;

export const cloneReviewSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  attempt: z.number(),
  /** Whose clone. */
  userId: z.string(),
  status: z.enum(['running', 'done', 'failed', 'stale']),
  verdict: cloneVerdictSchema.nullable(),
  reason: z.string(),
  /** What it would tell the agent (or told it, when it acted). */
  feedback: z.string(),
  acted: z.boolean(),
  humanVerdict: cloneVerdictSchema.nullable(),
  agreed: z.boolean().nullable(),
  createdAt: z.string(),
});
export type CloneReview = z.infer<typeof cloneReviewSchema>;

/** What the clone's run must end with. */
export const cloneAnswerSchema = z.object({
  verdict: cloneVerdictSchema,
  reason: z.string().trim().min(1).max(2000),
  feedback: z.string().trim().max(6000).catch(''),
});
