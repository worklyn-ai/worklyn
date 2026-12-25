import type { Task } from '@worklyn/shared';
import { describe, expect, it } from 'vitest';
import { dayOf, lanesOf } from './crew';

const at = (h: number, m = 0) => new Date(2026, 5, 10, h, m).getTime();
const task = (role: string, from: number | null, to: number | null, status = 'merged') =>
  ({
    role,
    agentId: null,
    status,
    latestExecution: from && {
      startedAt: new Date(from).toISOString(),
      endedAt: to && new Date(to).toISOString(),
    },
  }) as unknown as Task;

describe('the day of the crew (D231)', () => {
  it('has a row for each agent that worked today, in order', () => {
    const now = at(15);
    const lanes = lanesOf(
      [
        task('qa', at(14), null, 'running'),
        task('backend', at(11), at(12)),
        task('backend', at(9), at(10)),
        task('frontend', at(9) - 86_400_000, at(10) - 86_400_000),
        task('manager', null, null, 'ready'),
        // Its computer went away: nobody knows when it ended.
        task('architect', at(9), null, 'failed'),
      ],
      now,
    );
    expect(lanes.map((l) => l.key)).toEqual(['backend', 'qa']);
    expect(lanes[0]!.runs.map((r) => r.from)).toEqual([at(9), at(11)]);
    expect(lanes[1]!.runs[0]).toMatchObject({ live: true, to: now });
  });

  it('cuts what began yesterday at midnight', () => {
    const [lane] = lanesOf([task('qa', at(0) - 7_200_000, at(2))], at(9));
    expect(lane!.runs[0]!.from).toBe(at(0));
  });

  it('shows a working day, and more when work goes on longer', () => {
    expect(dayOf([], at(12))).toEqual({ from: at(8), to: at(18) });
    expect(dayOf(lanesOf([task('qa', at(6, 20), at(7))], at(12)), at(12)).from).toBe(at(6));
    expect(dayOf([], at(19, 30)).to).toBe(at(21));
    expect(dayOf([], at(23, 30)).to).toBe(at(24));
    expect(dayOf([], at(3)).from).toBe(at(3));
  });
});
