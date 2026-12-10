import { z } from 'zod';

/* ---------- Usage (D131): what the AI did and what it cost, from Worklyn's own records ---------- */

/** Usage over a period: `since` is an instant; days are counted in the viewer's time zone. */
export const usageQuerySchema = z.object({
  since: z
    .string()
    .datetime({ offset: true })
    .refine((s) => Date.now() - Date.parse(s) <= 400 * 86_400_000, 'At most 400 days back'),
  /** The viewer's offset from UTC in minutes (as Date.getTimezoneOffset, negated): for days. */
  tzOffset: z.coerce.number().int().min(-840).max(840).default(0),
  /** "team": every person and machine (owners only). */
  view: z.enum(['me', 'team']).default('me'),
});
export type UsageQuery = z.input<typeof usageQuerySchema>;

export const usageTotalsSchema = z.object({
  runs: z.number(),
  tokensIn: z.number(),
  tokensOut: z.number(),
  costUsd: z.number(),
  failed: z.number(),
  /** Runs that stopped at their agent's turn limit (D130). */
  turnLimit: z.number(),
});
export type UsageTotals = z.infer<typeof usageTotalsSchema>;

const slice = usageTotalsSchema.extend({ key: z.string(), label: z.string() });

export const usageRunSchema = z.object({
  taskId: z.string(),
  title: z.string(),
  engine: z.string().nullable(),
  costUsd: z.number(),
  tokens: z.number(),
  status: z.string(),
  turnLimit: z.boolean(),
  endedAt: z.string().nullable(),
});

export const usageSchema = z.object({
  since: z.string(),
  /**
   * What ran on these machines, with their AI accounts: for "me", your own machines (your
   * account paid); for "team", every machine.
   */
  totals: usageTotalsSchema,
  byEngine: z.array(slice),
  byProject: z.array(slice),
  /** One entry per day with runs, oldest first; key = YYYY-MM-DD in the viewer's time zone. */
  byDay: z.array(slice),
  /** The costliest runs. */
  top: z.array(usageRunSchema),
  /** "me": work you asked for that ran on a machine that isn't yours (someone else's account). */
  elsewhere: usageTotalsSchema.nullable(),
  /** "team": per person whose machines ran the work (null key = Shared machines). */
  byPerson: z.array(slice).nullable(),
  /** "team": per machine. */
  byMachine: z.array(slice).nullable(),
});
export type Usage = z.infer<typeof usageSchema>;
