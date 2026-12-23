import { describe, expect, it } from 'vitest';
import type { PlanWindow } from '@worklyn/shared';
import { agoText, limitTone, resetText, windowLabel } from './plan-limits';

const now = new Date(2026, 5, 10, 9, 0).getTime();
const at = (day: number, hour: number): PlanWindow => ({
  kind: 'weekly',
  name: null,
  usedPercent: 40,
  resetsAt: new Date(2026, 5, day, hour, 20).toISOString(),
});
const text = (w: PlanWindow) => resetText(w, now, 'en-US')?.replace(/\s/g, ' ');

describe('plan limits in words (D199)', () => {
  it('says when a limit starts again', () => {
    expect(text(at(10, 13))).toBe('Resets at 1:20 PM');
    expect(text(at(12, 15))).toBe('Resets Fri 3:20 PM');
    expect(text(at(28, 15))).toBe('Resets Jun 28');
    // Its time passed: the old percentage is not shown as if it were still true.
    expect(text(at(10, 8))).toBe('Started again since the last update');
    expect(text({ ...at(10, 8), resetsAt: null })).toBeUndefined();
  });

  it('names a limit, how close it is, and how old the reading is', () => {
    expect(windowLabel(at(10, 13))).toBe('This week');
    expect(windowLabel({ ...at(10, 13), kind: 'session', name: 'Opus' })).toBe(
      'Current session · Opus',
    );
    expect([74, 75, 90].map(limitTone)).toEqual(['normal', 'warning', 'critical']);
    const ago = (s: number) => agoText(new Date(now - s * 1000).toISOString(), now);
    expect([3, 25, 60, 7300, 200_000].map(ago)).toEqual([
      'just now',
      '20 seconds ago',
      '1 minute ago',
      '2 hours ago',
      '2 days ago',
    ]);
  });
});
