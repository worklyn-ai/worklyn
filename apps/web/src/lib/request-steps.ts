import type { RequestStatus, RequestSummary } from '@worklyn/shared';

/** The way of every request, from asked to done. */
export const STEPS = ['Sent', 'Accepted', 'Building', 'Try it', 'Done'];
export const STEP_OF: Partial<Record<RequestStatus, number>> = {
  review: 0,
  question: 0,
  approval: 0,
  accepted: 1,
  building: 2,
  try: 3,
  done: 4,
};

/** How far along that way it is, from 0 to 1; its finished parts count while it is built. */
export function wayDone(r: Pick<RequestSummary, 'status' | 'progress'>): number {
  const step = STEP_OF[r.status];
  if (step === undefined) return 0;
  if (r.status === 'done') return 1;
  const parts = r.status === 'building' && r.progress && r.progress.parts > 1 ? r.progress : null;
  // In the middle of its step; between its start and end when there are parts to count.
  return (step + (parts ? 0.15 + 0.7 * (parts.done / parts.parts) : 0.5)) / STEPS.length;
}

const NEWS_MS = 2 * 86_400_000;

/** What is under way, what waits for the person first, and what was done in the last two days. */
export function underWay(list: RequestSummary[], now = Date.now()): RequestSummary[] {
  return list
    .filter(
      (r) =>
        STEP_OF[r.status] !== undefined &&
        (r.status !== 'done' || now - Date.parse(r.updatedAt) < NEWS_MS),
    )
    .sort(
      (a, b) =>
        Number(b.needsYou) - Number(a.needsYou) ||
        Number(a.status === 'done') - Number(b.status === 'done') ||
        wayDone(b) - wayDone(a) ||
        b.number - a.number,
    );
}
