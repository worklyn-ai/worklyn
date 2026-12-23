import { useCallback, useRef, useState } from 'react';

/** How wide a side panel is: null = its normal width; full = the whole window. */
export interface PanelSize {
  width: number | null;
  full: boolean;
}

const MIN = 480;
/** Let go this close to the left side and it fills the window. */
const SNAP = 120;

/** The size for a panel on the right whose left edge is dragged to `x`. */
export function sizeAt(x: number, windowWidth: number, before: PanelSize): PanelSize {
  // Snapped: the last width is kept, to go back to.
  if (x < SNAP) return { ...before, full: true };
  return { width: Math.max(MIN, Math.round(windowWidth - x)), full: false };
}

export function readSize(raw: string | null): PanelSize {
  try {
    const v = JSON.parse(raw ?? '') as Partial<PanelSize> | null;
    return {
      width: typeof v?.width === 'number' && v.width >= MIN ? v.width : null,
      full: v?.full === true,
    };
  } catch {
    return { width: null, full: false };
  }
}

/** A side panel's size, remembered in this browser under `key` (D207). */
export function usePanelSize(key: string) {
  const [size, setSize] = useState<PanelSize>(() => {
    try {
      return readSize(localStorage.getItem(key));
    } catch {
      return { width: null, full: false };
    }
  });
  const latest = useRef(size);
  const change = useCallback((next: PanelSize) => {
    latest.current = next;
    setSize(next);
  }, []);
  const remember = useCallback(() => {
    try {
      localStorage.setItem(key, JSON.stringify(latest.current));
    } catch {
      /* private mode: for this visit only */
    }
  }, [key]);
  const toggleFull = useCallback(() => {
    change({ ...latest.current, full: !latest.current.full });
    remember();
  }, [change, remember]);
  return { size, change, remember, toggleFull };
}
