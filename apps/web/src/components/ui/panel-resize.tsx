import { useRef, type KeyboardEvent } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { sizeAt, type usePanelSize } from '@/lib/panel-width';
import { cn } from '@/lib/utils';

type Panel = ReturnType<typeof usePanelSize>;

/**
 * The left edge of a right-hand panel: drag it to any width, near the left side for full
 * screen; double-click switches full screen (D207). Put it last in the panel, so opening the
 * panel still focuses its first field. On a phone the panel already fills the screen.
 */
export function PanelEdge({
  panel,
  onDragging,
}: {
  panel: Panel;
  /** While dragging the panel follows at once, without easing. */
  onDragging: (dragging: boolean) => void;
}) {
  const start = useRef<number | null>(null);
  const moved = useRef(false);
  const { size, change, remember, toggleFull } = panel;

  const end = () => {
    if (start.current === null) return;
    start.current = null;
    onDragging(false);
    if (moved.current) remember();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      return toggleFull();
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    // From the size it is going to, not where the easing is now.
    const width = size.full
      ? innerWidth
      : (size.width ?? e.currentTarget.parentElement!.offsetWidth);
    const step = size.full ? 144 : 48;
    const left = innerWidth - Math.min(width, innerWidth);
    change(sizeAt(left + (e.key === 'ArrowLeft' ? -step : step), innerWidth, size));
    remember();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Panel width: drag, or use the arrow keys"
      title="Drag to resize · double-click for full screen"
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = e.clientX;
        moved.current = false;
      }}
      onPointerMove={(e) => {
        if (start.current === null) return;
        // A click or double-click with a shaky hand isn't a drag.
        if (!moved.current && Math.abs(e.clientX - start.current) < 4) return;
        if (!moved.current) onDragging(true);
        moved.current = true;
        change(sizeAt(e.clientX, innerWidth, size));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={toggleFull}
      onKeyDown={onKeyDown}
      className="group absolute inset-y-0 left-0 z-20 hidden w-3 cursor-ew-resize touch-none items-center justify-center outline-none sm:flex"
    >
      <span className="h-10 w-1 rounded-full bg-foreground/15 transition-[height,background-color] duration-200 group-hover:h-16 group-hover:bg-foreground/50 group-focus-visible:h-16 group-focus-visible:bg-ring group-active:bg-foreground/70" />
    </div>
  );
}

/** Full screen, next to the panel's close button. */
export function PanelFullButton({ panel, className }: { panel: Panel; className?: string }) {
  const { full } = panel.size;
  const label = full ? 'Exit full screen' : 'Full screen';
  const Icon = full ? Minimize2 : Maximize2;
  return (
    <button
      type="button"
      onClick={panel.toggleFull}
      aria-label={label}
      title={label}
      className={cn(
        'absolute top-3 right-12 hidden size-8 place-items-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:grid',
        className,
      )}
    >
      <Icon className="size-4" />
    </button>
  );
}
