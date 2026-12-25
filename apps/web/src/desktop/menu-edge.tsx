import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { NARROW, NORMAL, WIDE, widthAt } from './menu-width';

/** The menu's right edge: drag it, or double click for the normal width. */
export function MenuEdge({
  open,
  width,
  room,
  onOpen,
  onWidth,
}: {
  open: boolean;
  width: number;
  /** What the window can give the menu, in pixels. */
  room: () => number;
  onOpen: (open: boolean) => void;
  onWidth: (width: number) => void;
}) {
  const edge = useRef<HTMLDivElement>(null);

  /** Only the width changes while it moves; React hears about it when it is let go. */
  const drag = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const line = edge.current!;
    const desk = line.closest<HTMLElement>('.dt-desk')!;
    const off = e.clientX - line.parentElement!.getBoundingClientRect().right;
    const most = room();
    let shown = open;
    let next = width;
    line.setPointerCapture(e.pointerId);
    line.dataset.moving = '';
    document.body.classList.add('cursor-col-resize', 'select-none');
    const onMove = (ev: globalThis.PointerEvent) => {
      if (Math.abs(ev.clientX - e.clientX) < 3 && next === width) return;
      const to = widthAt(ev.clientX - off, most);
      if (to !== null) {
        next = to;
        desk.style.setProperty('--menu', `${to}px`);
      }
      if ((to !== null) !== shown) {
        shown = !shown;
        onOpen(shown);
      }
    };
    const onUp = () => {
      line.removeEventListener('pointermove', onMove);
      line.removeEventListener('lostpointercapture', onUp);
      delete line.dataset.moving;
      document.body.classList.remove('cursor-col-resize', 'select-none');
      // Closed by dragging: it opens again as wide as it was before.
      if (!shown) desk.style.setProperty('--menu', `${width}px`);
      else if (next !== width) onWidth(next);
    };
    line.addEventListener('pointermove', onMove);
    line.addEventListener('lostpointercapture', onUp);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
    if (!by || !open || e.altKey || e.ctrlKey) return;
    e.preventDefault();
    onWidth(widthAt(Math.max(NARROW, width + by), room()) ?? NARROW);
  };

  return (
    <div
      ref={edge}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Menu width"
      aria-valuemin={NARROW}
      aria-valuemax={WIDE}
      aria-valuenow={width}
      onPointerDown={drag}
      onDoubleClick={() => {
        onOpen(true);
        onWidth(NORMAL);
      }}
      onKeyDown={onKeyDown}
      className="group absolute inset-y-0 -right-1.5 z-10 flex w-2 cursor-col-resize touch-none items-center justify-center outline-none"
    >
      <span className="h-10 w-0.5 rounded-full bg-foreground/30 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-data-moving:opacity-100" />
    </div>
  );
}
