import type { RequestStatus, RequestSummary } from '@worklyn/shared';

const DAY = 86_400_000;
const CLOSED: RequestStatus[] = ['done', 'declined', 'withdrawn'];

/** Today here, as the server writes days: 2027-01-15. */
export function dayOf(d = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Whole days until then; below zero when it passed. */
export const daysUntil = (day: string, today = dayOf()) =>
  Math.round((Date.parse(day) - Date.parse(today)) / DAY);

export function formatDay(day: string): string {
  // Noon, so no time zone moves it to the day before.
  const d = new Date(`${day}T12:00:00`);
  if (Number.isNaN(d.getTime())) return day;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(!sameYear && { year: 'numeric' }),
  });
}

/** Without the year, for days that are near. */
export const shortDay = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export const formatMoment = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export type DueTone = 'late' | 'soon' | 'calm';

/** How close a deadline is, or null when it no longer matters. */
export function dueState(
  r: Pick<RequestSummary, 'dueOn' | 'status'>,
  today = dayOf(),
): { tone: DueTone; text: string } | null {
  if (!r.dueOn || CLOSED.includes(r.status)) return null;
  const n = daysUntil(r.dueOn, today);
  if (n < 0) return { tone: 'late', text: n === -1 ? '1 day late' : `${-n} days late` };
  if (n === 0) return { tone: 'soon', text: 'Due today' };
  if (n === 1) return { tone: 'soon', text: 'Due tomorrow' };
  return { tone: n <= 3 ? 'soon' : 'calm', text: `${n} days left` };
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return dayOf(new Date(y, m - 1, d + n));
}

/** The same day in another month, or that month's last: 31 January, then 28 February. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return dayOf(new Date(y, m - 1 + n, Math.min(d, new Date(y, m + n, 0).getDate())));
}

/** The weeks of a month, Monday first, each day as 2027-01-15. */
export function monthDays(year: number, month: number): string[] {
  const start = new Date(year, month, 1);
  const back = (start.getDay() + 6) % 7;
  const weeks = Math.ceil((back + new Date(year, month + 1, 0).getDate()) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => dayOf(new Date(year, month, 1 - back + i)));
}
