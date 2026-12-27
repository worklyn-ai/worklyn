import { describe, expect, it } from 'vitest';
import type { RequestStatus } from '@worklyn/shared';
import { howFar, planLine, spanIn, timeUsed, weeksFrom, WINDOW_DAYS } from './plan';

const today = '2027-01-13';
const r = (asked: string, dueOn: string | null, status: RequestStatus = 'accepted') => ({
  createdAt: `${asked}T12:00:00`,
  dueOn,
  status,
  progress: null,
});

describe('the plan', () => {
  it('starts on last week’s Monday and moves by four weeks', () => {
    expect(weeksFrom(today, 0)).toBe('2027-01-04');
    expect(weeksFrom('2027-01-17', 0)).toBe('2027-01-04');
    expect(weeksFrom(today, 1)).toBe('2027-02-01');
    expect(weeksFrom(today, -1)).toBe('2026-12-07');
  });

  it('draws a line from asking to the deadline, cut at the edges', () => {
    const from = '2027-01-04';
    expect(spanIn(r('2027-01-06', '2027-01-20'), from, today)).toEqual({
      start: 2,
      end: 17,
      before: false,
      after: false,
      doneEnd: 5,
      lateEnd: null,
    });
    expect(spanIn(r('2026-12-01', '2027-06-01'), from, today)).toMatchObject({
      start: 0,
      end: WINDOW_DAYS,
      before: true,
      after: true,
    });
    expect(spanIn(r('2027-01-06', null), from, today)).toBeNull();
    expect(spanIn(r('2026-12-01', '2026-12-20', 'done'), from, today)).toBeNull();
    expect(spanIn(r('2027-03-01', '2027-03-05'), from, today)).toBeNull();
  });

  it('fills a cut line as far as the whole one', () => {
    const half = { ...r('2027-01-04', '2027-02-14', 'try') };
    // 90% of 42 days is day 37.8; four weeks later that is day 9.8.
    expect(spanIn(half, '2027-01-04', today)!.doneEnd).toBeCloseTo(37.8);
    expect(spanIn(half, '2027-02-01', today)!.doneEnd).toBeCloseTo(9.8);
    expect(spanIn({ ...half, status: 'review' }, '2027-02-01', today)!.doneEnd).toBe(0);
  });

  it('goes on to today when it is late, also when the deadline was before the window', () => {
    expect(spanIn(r('2027-01-05', '2027-01-10'), '2027-01-04', today)).toMatchObject({
      end: 7,
      lateEnd: 10,
    });
    expect(spanIn(r('2026-12-01', '2026-12-20'), '2027-01-04', today)).toMatchObject({
      start: 0,
      end: 0,
      lateEnd: 10,
    });
  });

  it('knows a deadline before the day it was asked', () => {
    expect(spanIn(r('2027-01-12', '2027-01-11', 'done'), '2027-01-04', today)).toMatchObject({
      start: 7,
      end: 8,
    });
  });

  it('says how far a request is, and how much time is gone', () => {
    expect(howFar(r(today, null, 'done'))).toBe(1);
    const building = (done: number) =>
      howFar({ status: 'building', progress: { doing: 'working', done, parts: 4 } });
    expect(building(4)).toBeGreaterThan(building(1));
    expect(building(4)).toBeLessThan(howFar(r(today, null, 'try')));
    expect(timeUsed(r('2027-01-03', '2027-01-23'), today)).toBe(0.5);
    expect(timeUsed(r('2027-01-03', '2027-01-10'), today)).toBe(1);
    expect(timeUsed(r(today, '2027-01-20'), today)).toBe(0);
  });

  it('sums up what is open', () => {
    const all = [
      r('2027-01-01', '2027-01-10'),
      r('2027-01-01', today),
      r('2027-01-01', '2027-01-19'),
      r('2027-01-01', '2027-01-20'),
      r('2027-01-01', '2027-01-02', 'done'),
    ];
    expect(planLine(all, today)).toBe('1 late, 2 due in the next 7 days, 1 later.');
    expect(planLine([], today)).toBe('What is wanted, and by when.');
  });
});
