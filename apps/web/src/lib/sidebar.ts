import { useCallback, useEffect, useState } from 'react';

const KEY = 'worklyn.sidebar.open';

const readOpen = () => {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
};

/** Typing in a field must not toggle the sidebar (Ctrl+B is "bold" in some editors). */
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * Whether the sidebar is open (full width) or closed (icons only). Remembered per browser;
 * Ctrl/⌘+B toggles it.
 */
export function useSidebarOpen() {
  const [open, setOpenState] = useState(readOpen);

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    try {
      localStorage.setItem(KEY, next ? '1' : '0');
    } catch {
      /* private mode: keep it for this visit only */
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'b' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey)
        return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      setOpenState((o) => {
        try {
          localStorage.setItem(KEY, o ? '0' : '1');
        } catch {
          /* ignore */
        }
        return !o;
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return [open, setOpen] as const;
}
