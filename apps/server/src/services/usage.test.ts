import { describe, expect, it } from 'vitest';
import { dayKey, hitTurnLimit, num } from './usage.js';

describe('usage (D131)', () => {
  it('reads costs stored as text as numbers, so they add up', () => {
    // cost_usd is a text column: "0.18" + "0.19" must be 0.37, not "0.180.19".
    expect(num('0.18342239999999999')).toBeCloseTo(0.1834224);
    expect(num('51527')).toBe(51527);
    expect(num(12)).toBe(12);
    expect(num(null)).toBeNull();
    expect(num('')).toBeNull();
    expect(num('abc')).toBeNull();
  });

  it("counts a run on the viewer's own day", () => {
    // 23:30 UTC is already the next day in Phnom Penh (UTC+7) and still the same day in New York.
    expect(dayKey('2026-12-07T23:30:00.000Z', 7 * 60)).toBe('2026-12-08');
    expect(dayKey('2026-12-07T23:30:00.000Z', -5 * 60)).toBe('2026-12-07');
    expect(dayKey('2026-12-07T23:30:00.000Z', 0)).toBe('2026-12-07');
  });

  it('recognises runs that stopped at the turn limit (D130)', () => {
    expect(hitTurnLimit('The agent used all its 80 turns before finishing. Its work…')).toBe(true);
    expect(hitTurnLimit('Agent reported an error')).toBe(false);
    expect(hitTurnLimit(null)).toBe(false);
  });
});
