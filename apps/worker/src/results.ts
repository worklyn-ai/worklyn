import type { RuntimeEvent } from '@worklyn/shared';

type Done = Extract<RuntimeEvent, { type: 'done' }>;

const plus = (a: number | null, b: number | null) =>
  a === null && b === null ? null : (a ?? 0) + (b ?? 0);

/** What Worklyn reads in a report: a verdict, a missing key, a question, something to remember. */
const MARKS = /VERDICT:|NEEDS SECRET:|```worklyn-/;

/**
 * Two reports of one run (D262): Claude Code reports again each time something it left in the
 * background ends, and the last one is often a line like "the server stopped". That replaced the
 * real report. The report stays, and a short later one is added to it.
 */
export function joinReports(first: string, second: string): string {
  const a = first.trim();
  const b = second.trim();
  if (!a || a === b) return b;
  if (!b) return a;
  const dropsMark = MARKS.test(a) && !MARKS.test(b);
  return b.length >= a.length / 2 && !dropsMark ? b : `${a}\n\n${b}`;
}

/** One result out of several of the same process: its cost counts up, its tokens start again. */
export function sameRun(before: Done | null, next: Done): Done {
  if (!before) return next;
  return {
    ...next,
    summary: joinReports(before.summary, next.summary),
    turns: plus(before.turns, next.turns),
    costUsd: next.costUsd ?? before.costUsd,
    tokensIn: plus(before.tokensIn, next.tokensIn),
    tokensOut: plus(before.tokensOut, next.tokensOut),
  };
}

/**
 * The work and a repair after it (D262), as one result. A continued session may report the cost
 * of the whole session or only of the repair: a repair that "costs" more than all the work did
 * is the first kind. Codex counts the tokens of the whole session (`wholeSession`), the others
 * only those of the repair.
 */
export function withRepair(work: Done | null, repair: Done, wholeSession = false): Done {
  if (!work) return repair;
  const tokens = (before: number | null, now: number | null) =>
    wholeSession ? (now ?? before) : plus(before, now);
  const whole = work.costUsd !== null && (repair.costUsd ?? 0) >= work.costUsd;
  return {
    ...repair,
    summary: `${work.summary.trim()}\n\n**After the tests failed:** ${repair.summary.trim()}`,
    turns: plus(work.turns, repair.turns),
    costUsd: whole ? repair.costUsd : plus(work.costUsd, repair.costUsd),
    tokensIn: tokens(work.tokensIn, repair.tokensIn),
    tokensOut: tokens(work.tokensOut, repair.tokensOut),
  };
}
