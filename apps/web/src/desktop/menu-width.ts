/** How wide the menu is, in pixels: as it comes, and how far it can be dragged. */
export const NORMAL = 232;
export const NARROW = 176;
export const WIDE = 420;
/** Dragged under this, the menu closes to its icons. */
const SHUT = 112;

/**
 * The width for where the mouse is, or null for the icons only. `room` is what the window can
 * give: the pages that are open side by side all keep their place.
 */
export function widthAt(x: number, room: number): number | null {
  if (x < SHUT) return null;
  return Math.round(Math.max(NARROW, Math.min(x, WIDE, room)));
}

/** What was kept from last time, if it still makes sense. */
export function widthOf(kept: string | null): number {
  const n = Number(kept);
  return n >= NARROW && n <= WIDE ? n : NORMAL;
}

const KEY = 'worklyn.desk.menu';

export function keptWidth(): number {
  try {
    return widthOf(localStorage.getItem(KEY));
  } catch {
    return NORMAL;
  }
}

export function keepWidth(width: number) {
  try {
    localStorage.setItem(KEY, String(width));
  } catch {
    // Not kept in private windows; fine.
  }
}
