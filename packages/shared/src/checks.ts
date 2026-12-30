import { z } from 'zod';

/* ---------- What a reviewer decided (D116, D261) ---------- */

export const verdictSchema = z.enum(['approve', 'changes', 'reject']);
export type Verdict = z.infer<typeof verdictSchema>;

// Agents like to make the line bold, as a whole or only its first word.
const VERDICT = /VERDICT:[\s*_`]*(APPROVE|CHANGES|REJECT)\b/gi;

/** The last "VERDICT:" line of a review; null when it has none. */
export function reviewVerdict(text: string | null | undefined): Verdict | null {
  const last = [...(text ?? '').matchAll(VERDICT)].at(-1)?.[1]?.toLowerCase();
  return last ? verdictSchema.parse(last) : null;
}

/** The review without its VERDICT line: that is for Worklyn, not for people. */
export const withoutVerdict = (text: string) =>
  text.replace(/^.*VERDICT:[\s*_`]*(APPROVE|CHANGES|REJECT)\b.*$/gim, '').trim();

/* ---------- The project's tests after an agent's work (D262) ---------- */

export const testRunSchema = z.object({
  ok: z.boolean(),
  command: z.string(),
  /** Why it failed, in one line. */
  reason: z.string().nullable(),
  /** The end of the output of a failed run. */
  output: z.string(),
  /** How often the agent went back to repair what they found. */
  fixes: z.number(),
});
export type TestRun = z.infer<typeof testRunSchema>;
