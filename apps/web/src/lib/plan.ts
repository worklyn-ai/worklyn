import type { RequestStatus, RequestSummary } from '@worklyn/shared';
import { addDays, dayOf, daysUntil, dueState } from './due';

type Planned = Pick<RequestSummary, 'createdAt' | 'dueOn' | 'status' | 'progress'>;

/** Six weeks fit side by side and still show single days. */
export const WINDOW_DAYS = 42;

/** The weeks shown: from last week's Monday, moved by four weeks at a time. */
export function weeksFrom(today: string, shift: number): string {
  const weekday = (new Date(`${today}T12:00:00`).getDay() + 6) % 7;
  return addDays(today, -weekday - 7 + shift * 28);
}

const SHARE: Partial<Record<RequestStatus, number>> = {
  review: 0.06,
  question: 0.06,
  approval: 0.12,
  accepted: 0.2,
  try: 0.9,
  done: 1,
};

/** How far a request is, 0 to 1: its step, and while it is built the parts that are done. */
export function howFar(r: Pick<Planned, 'status' | 'progress'>): number {
  if (r.status !== 'building') return SHARE[r.status] ?? 0;
  const { done = 0, parts = 0 } = r.progress ?? {};
  return 0.3 + (parts ? 0.5 * (done / parts) : 0);
}

/** How much of the time between asking and the deadline has passed, 0 to 1. */
export function timeUsed(r: Pick<Planned, 'createdAt' | 'dueOn'>, today = dayOf()): number {
  if (!r.dueOn) return 0;
  const all = daysUntil(r.dueOn, dayOf(new Date(r.createdAt)));
  const left = daysUntil(r.dueOn, today);
  if (left <= 0 || all <= 0) return left <= 0 ? 1 : 0;
  return Math.min(1, Math.max(0, 1 - left / all));
}

export interface Span {
  /** Days from the start of the window; the end is after the last day. */
  start: number;
  end: number;
  /** It began before the window, or ends after it. */
  before: boolean;
  after: boolean;
  /** How far the work is on it: also right when the line is cut at an edge. */
  doneEnd: number;
  /** Until when it is late, when it is. */
  lateEnd: number | null;
}

/** Where a request's line is in the window, from the day it was asked to its deadline. */
export function spanIn(r: Planned, from: string, today = dayOf()): Span | null {
  if (!r.dueOn) return null;
  const due = daysUntil(r.dueOn, from);
  const asked = Math.min(due, daysUntil(dayOf(new Date(r.createdAt)), from));
  const late = dueState(r, today)?.tone === 'late' ? daysUntil(today, from) + 1 : null;
  if (asked >= WINDOW_DAYS || (late ?? due + 1) <= 0) return null;
  const inside = (n: number) => Math.min(WINDOW_DAYS, Math.max(0, n));
  return {
    start: inside(asked),
    end: inside(due + 1),
    doneEnd: inside(asked + howFar(r) * (due + 1 - asked)),
    before: asked < 0,
    after: due + 1 > WINDOW_DAYS,
    lateEnd: late === null ? null : inside(late),
  };
}

/** The state of the plan in one line. */
export function planLine(list: Pick<Planned, 'dueOn' | 'status'>[], today = dayOf()): string {
  const left = list.flatMap((r) => (dueState(r, today) ? [daysUntil(r.dueOn!, today)] : []));
  if (!left.length) return 'What is wanted, and by when.';
  const late = left.filter((n) => n < 0).length;
  const week = left.filter((n) => n >= 0 && n < 7).length;
  const later = left.length - late - week;
  const parts = [
    late && `${late} late`,
    week && `${week} due in the next 7 days`,
    later && `${later} later`,
  ].filter(Boolean);
  return `${parts.join(', ')}.`;
}
