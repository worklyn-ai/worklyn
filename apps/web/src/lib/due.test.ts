import { describe, expect, it } from 'vitest';
import { addDays, addMonths, daysUntil, dueState, monthDays } from './due';

describe('deadlines', () => {
  it('moves by days and months across their ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2027-01-15', -1)).toBe('2026-12-15');
  });

  const at = (dueOn: string | null, status: 'building' | 'done' = 'building') =>
    dueState({ dueOn, status }, '2027-01-15');

  it('says how close one is', () => {
    expect(at('2027-01-14')).toEqual({ tone: 'late', text: '1 day late' });
    expect(at('2027-01-10')?.text).toBe('5 days late');
    expect(at('2027-01-15')).toEqual({ tone: 'soon', text: 'Due today' });
    expect(at('2027-01-18')).toEqual({ tone: 'soon', text: '3 days left' });
    expect(at('2027-02-15')).toEqual({ tone: 'calm', text: '31 days left' });
  });

  it('says nothing without a date or once it is done', () => {
    expect(at(null)).toBeNull();
    expect(at('2027-01-01', 'done')).toBeNull();
  });

  it('counts days over a clock change', () => {
    expect(daysUntil('2027-04-01', '2027-03-01')).toBe(31);
  });

  it('fills whole weeks, Monday first', () => {
    const jan = monthDays(2027, 0);
    expect(jan[0]).toBe('2026-12-28');
    expect(jan.length % 7).toBe(0);
    expect(jan).toContain('2027-01-31');
    expect(monthDays(2027, 1)).toHaveLength(28);
  });
});
