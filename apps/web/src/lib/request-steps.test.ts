import type { RequestSummary } from '@worklyn/shared';
import { describe, expect, it } from 'vitest';
import { underWay, wayDone } from './request-steps';

const now = Date.parse('2026-12-27T12:00:00Z');
const r = (number: number, status: RequestSummary['status'], more: Partial<RequestSummary> = {}) =>
  ({
    number,
    status,
    progress: null,
    needsYou: false,
    updatedAt: '2026-12-27T08:00:00Z',
    ...more,
  }) as RequestSummary;
const parts = (done: number) => ({ progress: { doing: 'working' as const, done, parts: 4 } });

describe('how far requests are (D247)', () => {
  it('moves on with every step, and with every finished part', () => {
    const way = [
      r(1, 'review'),
      r(1, 'accepted'),
      r(1, 'building', parts(0)),
      r(1, 'building', parts(2)),
      r(1, 'building', parts(4)),
      r(1, 'try'),
      r(1, 'done'),
    ].map(wayDone);
    expect(way).toEqual([...way].sort((a, b) => a - b));
    expect(new Set(way).size).toBe(way.length);
    expect(way.at(-1)).toBe(1);
  });

  it('shows what waits for the person first, and what was just done last', () => {
    const list = [
      r(1, 'done'),
      r(2, 'done', { updatedAt: '2026-12-20T08:00:00Z' }),
      r(3, 'review'),
      r(4, 'building'),
      r(5, 'question', { needsYou: true }),
      r(6, 'declined'),
      r(7, 'later'),
    ];
    expect(underWay(list, now).map((x) => x.number)).toEqual([5, 4, 3, 1]);
  });
});
