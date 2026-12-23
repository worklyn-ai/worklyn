import type { PlanWindow } from '@worklyn/shared';

/* Plan limits (D199) in words. */

const KIND: Record<PlanWindow['kind'], string> = {
  session: 'Current session',
  daily: 'Today',
  weekly: 'This week',
  monthly: 'This month',
  other: 'Plan limit',
};

export const windowLabel = (w: PlanWindow) =>
  w.name ? `${KIND[w.kind]} · ${w.name}` : KIND[w.kind];

/** A window that started again since it was read: its old percentage says nothing now. */
export const hasReset = (w: PlanWindow, now: number) =>
  w.resetsAt !== null && Date.parse(w.resetsAt) <= now;

/** "Resets at 1:20 PM", "Resets Mon 3:00 PM" within a week, else the date. */
export function resetText(w: PlanWindow, now: number, locale?: string): string | null {
  if (!w.resetsAt) return null;
  if (hasReset(w, now)) return 'Started again since the last update';
  const at = new Date(w.resetsAt);
  const time = at.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (at.toDateString() === new Date(now).toDateString()) return `Resets at ${time}`;
  if (at.getTime() - now < 6 * 86_400_000) {
    return `Resets ${at.toLocaleDateString(locale, { weekday: 'short' })} ${time}`;
  }
  return `Resets ${at.toLocaleDateString(locale, { month: 'short', day: 'numeric' })}`;
}

/** Close to a limit from 75%, nearly out from 90%: where Claude Code draws them too. */
export const limitTone = (percent: number) =>
  percent >= 90 ? 'critical' : percent >= 75 ? 'warning' : 'normal';

export function agoText(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${Math.floor(seconds / 10) * 10} seconds ago`;
  const [n, unit] =
    seconds < 3600
      ? [Math.floor(seconds / 60), 'minute']
      : seconds < 86_400
        ? [Math.floor(seconds / 3600), 'hour']
        : [Math.floor(seconds / 86_400), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}
