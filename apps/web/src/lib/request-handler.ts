import type { RequestCandidate } from '@worklyn/shared';

/** Why this person: what they have now, and what they know (D253). */
export function whyThem(c: RequestCandidate): string {
  return [
    c.before !== null && `built R-${c.before}, which this follows`,
    c.open === 0 ? 'no open requests' : `${c.open} open ${c.open === 1 ? 'request' : 'requests'}`,
    c.before === null && c.last !== null && `finished R-${c.last} in this project`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** The first name is enough on a button. */
export const firstName = (name: string | undefined) => name?.trim().split(/\s+/)[0] || 'them';
