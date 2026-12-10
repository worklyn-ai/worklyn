import { describe, expect, it } from 'vitest';
import {
  automationInputSchema,
  automationUpdateSchema,
  describeSchedule,
  nextRunAt,
  type AutomationSchedule,
} from './automations.js';

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();
const schedule = (s: Partial<AutomationSchedule>): AutomationSchedule => ({
  frequency: 'daily',
  time: '09:00',
  weekday: 1,
  timezone: 'UTC',
  ...s,
});

describe('automation schedules (D110)', () => {
  it('describes schedules in plain words', () => {
    expect(describeSchedule(null)).toBe('Only when you run it');
    expect(describeSchedule(schedule({ frequency: 'hourly', time: '00:15' }))).toBe(
      'Every hour at :15',
    );
    expect(describeSchedule(schedule({}))).toBe('Every day at 09:00');
    expect(describeSchedule(schedule({ frequency: 'weekdays' }))).toBe('Weekdays at 09:00');
    expect(describeSchedule(schedule({ frequency: 'weekly', weekday: 5, time: '18:30' }))).toBe(
      'Fridays at 18:30',
    );
  });

  it('finds the next daily, hourly, weekday and weekly time', () => {
    // 2026-12-04 is a Friday.
    const friday = at('2026-12-04T10:30:00Z');
    expect(iso(nextRunAt(schedule({}), friday))).toBe('2026-12-05T09:00:00.000Z');
    expect(iso(nextRunAt(schedule({ time: '11:00' }), friday))).toBe('2026-12-04T11:00:00.000Z');
    expect(iso(nextRunAt(schedule({ frequency: 'hourly', time: '00:15' }), friday))).toBe(
      '2026-12-04T11:15:00.000Z',
    );
    expect(iso(nextRunAt(schedule({ frequency: 'weekdays' }), friday))).toBe(
      '2026-12-07T09:00:00.000Z',
    );
    expect(iso(nextRunAt(schedule({ frequency: 'weekly', weekday: 3 }), friday))).toBe(
      '2026-12-09T09:00:00.000Z',
    );
    // Exactly at the time: the next one, never the same moment again.
    expect(iso(nextRunAt(schedule({}), at('2026-12-05T09:00:00Z')))).toBe(
      '2026-12-06T09:00:00.000Z',
    );
  });

  it('keeps the wall-clock time in its own time zone, across daylight saving', () => {
    const ny = schedule({ time: '02:30', timezone: 'America/New_York' });
    // Winter: 02:30 in New York is 07:30 UTC.
    expect(iso(nextRunAt(ny, at('2026-12-04T12:00:00Z')))).toBe('2026-12-05T07:30:00.000Z');
    // Summer: 06:30 UTC.
    expect(iso(nextRunAt(ny, at('2026-07-01T12:00:00Z')))).toBe('2026-07-02T06:30:00.000Z');
    const phnomPenh = schedule({ time: '08:00', timezone: 'Asia/Phnom_Penh' });
    expect(iso(nextRunAt(phnomPenh, at('2026-12-04T00:30:00Z')))).toBe('2026-12-04T01:00:00.000Z');
  });

  it('needs a check or something to do, and a change resets nothing it does not name', () => {
    const base = {
      projectId: 'p',
      name: 'Nightly',
      schedule: null,
    };
    expect(automationInputSchema.safeParse({ ...base, action: { kind: 'none' } }).success).toBe(
      false,
    );
    expect(
      automationInputSchema.safeParse({
        ...base,
        check: { command: 'pnpm test' },
        action: { kind: 'none' },
      }).success,
    ).toBe(true);
    expect(automationUpdateSchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' });
  });
});
