import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Maximize2, Minimize2, Minus, Plus, RotateCcw, Scan, X } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/*
 * A small node canvas, like a workflow editor (D101, editable since D102): cards you can drag,
 * lines that follow them, a background you pan, Ctrl + scroll (or pinch) to zoom, fit to
 * screen and full screen. Positions are remembered per canvas. When the parent allows it, a
 * click selects a card (and opens the parent's panel), dragging from a card's dot to another
 * card connects them, and a line can be selected and removed. No library: nodes are plain
 * positioned elements and the lines one SVG, so it stays light and matches the app.
 */

export interface FlowNode {
  id: string;
  /** Where it starts, in canvas units (its top-left corner). */
  x: number;
  y: number;
  content: ReactNode;
  /** Lines can be drawn from this card (dot on its right). */
  source?: boolean;
}

export type FlowEdgeState = 'done' | 'active' | 'idle' | 'on' | 'off';

export interface FlowEdge {
  from: string;
  to: string;
  state: FlowEdgeState;
  /** Can be selected and removed. */
  removable?: boolean;
  /** A word on the line, e.g. "Yes" after an If. */
  label?: string;
  /** Leaves the card this far below (or above) its middle, for cards with several outputs. */
  fromOffset?: number;
}

interface View {
  x: number;
  y: number;
  k: number;
}

type Point = { x: number; y: number };
type Size = { w: number; h: number };

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 1.6;
const DRAG_THRESHOLD = 4;
const PANEL_W = 368;
const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
const edgeKey = (e: Pick<FlowEdge, 'from' | 'to'>) => `${e.from}->${e.to}`;

/** Positions people moved cards to, per canvas. */
function loadPositions(key: string): Record<string, Point> {
  try {
    const raw = localStorage.getItem(`worklyn:flow:${key}`);
    return raw ? (JSON.parse(raw) as Record<string, Point>) : {};
  } catch {
    return {};
  }
}

function savePositions(key: string, positions: Record<string, Point>) {
  try {
    if (Object.keys(positions).length) {
      localStorage.setItem(`worklyn:flow:${key}`, JSON.stringify(positions));
    } else {
      localStorage.removeItem(`worklyn:flow:${key}`);
    }
  } catch {
    /* storage full or blocked: positions just aren't remembered */
  }
}

/** A smooth line from a card's right side to another's left side. */
function edgePath(a: Point, b: Point): string {
  const dx = Math.max(48, Math.abs(b.x - a.x) / 2);
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
}

/** The middle of that line, for its remove button. */
function edgeMid(a: Point, b: Point): Point {
  const dx = Math.max(48, Math.abs(b.x - a.x) / 2);
  // Cubic Bézier at t = 0.5.
  return {
    x: (a.x + 3 * (a.x + dx) + 3 * (b.x - dx) + b.x) / 8,
    y: (a.y + b.y) / 2,
  };
}

const isControl = (el: EventTarget | null) =>
  el instanceof Element &&
  !!el.closest('button, a, input, textarea, select, [role="switch"], [data-no-drag]');

export function FlowCanvas({
  storageKey,
  nodes,
  edges,
  height = 560,
  label,
  className,
  selectedId = null,
  onSelect,
  onConnect,
  canConnect,
  onEdgeRemove,
  onNodeRemove,
  toolbar,
  panel,
  hint,
  onFullChange,
  fitMin,
}: {
  /** Remembers card positions under this key, e.g. "goal:<id>". */
  storageKey: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  height?: number;
  /** What the canvas shows, for screen readers. */
  label: string;
  className?: string;
  /** The selected card; a click selects, a click on the background clears. */
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  /** A line drawn from one card to another. */
  onConnect?: (from: string, to: string) => void;
  /** Why a line can't go there, or null when it can. */
  canConnect?: (from: string, to: string) => string | null;
  onEdgeRemove?: (edge: FlowEdge) => void;
  /** Delete or Backspace on the selected card. */
  onNodeRemove?: (id: string) => void;
  /** Top left, over the canvas. */
  toolbar?: ReactNode;
  /** Right side, over the canvas, e.g. the selected card's settings. */
  panel?: ReactNode;
  /** Bottom left help text. */
  hint?: string;
  /** Full screen turned on or off, e.g. to move a panel into the canvas. */
  onFullChange?: (full: boolean) => void;
  /**
   * Fitting never zooms out further than this; a wider canvas starts from its left side
   * instead, readable, and the rest is a pan away.
   */
  fitMin?: number;
}) {
  const reduce = useReducedMotion();
  const frame = useRef<HTMLDivElement>(null);
  const [moved, setMoved] = useState<Record<string, Point>>(() => loadPositions(storageKey));
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [full, setFull] = useState(false);
  /**
   * Where full screen goes: the page, or the dialog the canvas is in. A dialog keeps clicks,
   * typing and focus inside itself, so full screen must stay inside it to work.
   */
  const [host, setHost] = useState<HTMLElement | null>(null);
  const toggleFull = () => {
    if (!full) setHost(frame.current?.closest<HTMLElement>('[role="dialog"]') ?? document.body);
    setFull((f) => !f);
  };
  const [grabbing, setGrabbing] = useState<{ kind: 'pan' | 'node'; id?: string } | null>(null);
  const [link, setLink] = useState<{
    from: string;
    at: Point;
    target: string | null;
    error: string | null;
  } | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const fitted = useRef(false);
  /** The view before it moved to show the selected card, to go back to. */
  const beforeAutoPan = useRef<View | null>(null);
  /** The person panned or zoomed, so the view stays where they put it. */
  const touched = useRef(false);
  const viewRef = useRef(view);
  useLayoutEffect(() => {
    viewRef.current = view;
  }, [view]);

  const pos = useCallback((n: FlowNode): Point => moved[n.id] ?? { x: n.x, y: n.y }, [moved]);
  const panelOpen = !!panel;

  /* ---------- View changes ---------- */

  // One glide at a time: a new one (or a jump) stops the one still running.
  const glideFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(glideFrame.current), []);
  const glide = useCallback(
    (next: View, animate = true) => {
      cancelAnimationFrame(glideFrame.current);
      if (!animate || reduce) return setView(next);
      const from = viewRef.current;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / 260);
        const e = 1 - (1 - t) ** 3;
        setView({
          k: from.k + (next.k - from.k) * e,
          x: from.x + (next.x - from.x) * e,
          y: from.y + (next.y - from.y) * e,
        });
        if (t < 1) glideFrame.current = requestAnimationFrame(step);
      };
      glideFrame.current = requestAnimationFrame(step);
    },
    [reduce],
  );

  const fit = useCallback(
    (animate = true) => {
      const el = frame.current;
      if (!el || !nodes.length) return;
      beforeAutoPan.current = null;
      touched.current = false;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of nodes) {
        const p = pos(n);
        const s = sizes[n.id] ?? { w: 240, h: 120 };
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x + s.w);
        maxY = Math.max(maxY, p.y + s.h);
      }
      const pad = 48;
      // Leave room for the panel and the toolbar.
      const W = el.clientWidth - (panelOpen ? PANEL_W + 12 : 0);
      const top = toolbar ? 44 : 0;
      const H = el.clientHeight - top;
      const whole = clampZoom(
        Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxY - minY), 1),
      );
      // Never shrunk past readable: a long flow starts from its left, the rest a pan away.
      const k = fitMin && whole < fitMin ? fitMin : whole;
      glide(
        {
          k,
          x: k === whole ? (W - (maxX - minX) * k) / 2 - minX * k : pad - minX * k,
          y: top + (H - (maxY - minY) * k) / 2 - minY * k,
        },
        animate,
      );
    },
    [nodes, pos, sizes, panelOpen, toolbar, glide, fitMin],
  );

  // Fit once every card has its size.
  useLayoutEffect(() => {
    if (fitted.current || nodes.some((n) => !sizes[n.id])) return;
    fitted.current = true;
    fit(false);
  }, [sizes, nodes, fit]);

  // Fit again when the frame changes size (full screen, the window, the sidebar, the page
  // settling after load), unless the person has moved the view or a card is selected.
  const fitRef = useRef(fit);
  useLayoutEffect(() => {
    fitRef.current = fit;
  }, [fit]);
  useEffect(() => {
    if (fitted.current) fit(false);
    onFullChange?.(full);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full]);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let last = { w: el.clientWidth, h: el.clientHeight };
    const ro = new ResizeObserver(() => {
      const now = { w: el.clientWidth, h: el.clientHeight };
      if (now.w === last.w && now.h === last.h) return;
      last = now;
      if (fitted.current && !touched.current && !beforeAutoPan.current) fitRef.current(false);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [full]);

  // A card that came by itself (a repair QA asked for, D261) is shown too, on the same terms.
  const shown = useRef(0);
  const sized = nodes.every((n) => sizes[n.id]) ? nodes.length : 0;
  useEffect(() => {
    if (!sized) return;
    const more = shown.current > 0 && sized > shown.current;
    shown.current = sized;
    if (more && !selectedId && !touched.current && !beforeAutoPan.current) fitRef.current();
  }, [sized, selectedId]);

  // Bring the selected card into view when it is hidden (e.g. a new one, or behind the panel).
  // When the panel closes, the view glides back to where it was, unless the person moved it.
  const selectedKnown = !!(selectedId && sizes[selectedId]);
  useEffect(() => {
    const el = frame.current;
    if (!selectedId) {
      if (beforeAutoPan.current) glide(beforeAutoPan.current);
      beforeAutoPan.current = null;
      return;
    }
    const n = nodes.find((x) => x.id === selectedId);
    const s = n && sizes[n.id];
    if (!el || !n || !s) return;
    const v = viewRef.current;
    const p = pos(n);
    const left = p.x * v.k + v.x;
    const top = p.y * v.k + v.y;
    const right = left + s.w * v.k;
    const bottom = top + s.h * v.k;
    const W = el.clientWidth - (panelOpen ? PANEL_W + 12 : 0);
    const H = el.clientHeight;
    // Move only as far as needed, so the rest of the workflow stays where it was.
    const m = 24;
    let dx = right > W - m ? W - m - right : 0;
    if (left + dx < m) dx = m - left;
    let dy = bottom > H - m ? H - m - bottom : 0;
    if (top + dy < m) dy = m - top;
    if (!dx && !dy) return;
    beforeAutoPan.current ??= v;
    glide({ ...v, x: v.x + dx, y: v.y + dy });
    // Only when the selection changes or its size first becomes known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, selectedKnown]);

  /* ---------- Card sizes ---------- */

  const observer = useMemo(
    () =>
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver((entries) => {
            setSizes((prev) => {
              let next = prev;
              for (const e of entries) {
                const el = e.target as HTMLElement;
                const id = el.dataset.node!;
                const s = { w: el.offsetWidth, h: el.offsetHeight };
                if (!s.w && !s.h) continue;
                if (prev[id]?.w !== s.w || prev[id]?.h !== s.h) {
                  if (next === prev) next = { ...prev };
                  next[id] = s;
                }
              }
              return next;
            });
          }),
    [],
  );
  useEffect(() => () => observer?.disconnect(), [observer]);
  const measureRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !observer) return;
      observer.observe(el);
      // A card that leaves (or moves into full screen) must not report a size of zero.
      return () => observer.unobserve(el);
    },
    [observer],
  );

  /* ---------- Zoom ---------- */

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const el = frame.current;
    if (!el) return;
    beforeAutoPan.current = null;
    touched.current = true;
    setView((v) => {
      const k = clampZoom(v.k * factor);
      const px = cx ?? el.clientWidth / 2;
      const py = cy ?? el.clientHeight / 2;
      // Keep the point under the cursor still.
      return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
    });
  }, []);

  // Ctrl + scroll (and trackpad pinch) zooms; a plain scroll still scrolls the page.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // The panel and other controls scroll as usual.
      if (e.target instanceof Element && e.target.closest('[data-no-drag]')) return;
      if (!e.ctrlKey && !e.metaKey && !full) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        zoomAt(Math.exp(-e.deltaY * 0.0022), e.clientX - r.left, e.clientY - r.top);
      } else {
        // Full screen: scrolling moves around, like a workflow editor.
        beforeAutoPan.current = null;
        touched.current = true;
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, full]);

  /* ---------- Pan, drag, connect ---------- */

  const gesture = useRef<{
    kind: 'pan' | 'node' | 'link';
    id?: string;
    startX: number;
    startY: number;
    origin: Point;
    dragged: boolean;
    el: HTMLElement;
    pointerId: number;
  } | null>(null);
  const suppressClick = useRef(false);

  const toCanvas = (clientX: number, clientY: number): Point => {
    const r = frame.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - r.left - v.x) / v.k, y: (clientY - r.top - v.y) / v.k };
  };

  /**
   * Whether an event really happened on the canvas. Menus, dropdowns and pickers opened from a
   * card or the side panel render in a portal, outside it, but React still bubbles their events
   * through here: handling them would start a pan, capture the pointer, and swallow the choice.
   */
  const onCanvas = (target: EventTarget | null) =>
    target instanceof Node && !!frame.current?.contains(target);

  const onPointerDown = (e: ReactPointerEvent, nodeId?: string) => {
    if (e.button !== 0 || !onCanvas(e.target) || isControl(e.target)) return;
    const n = nodeId ? nodes.find((x) => x.id === nodeId) : undefined;
    gesture.current = {
      kind: n ? 'node' : 'pan',
      ...(n && { id: n.id }),
      startX: e.clientX,
      startY: e.clientY,
      origin: n ? pos(n) : { x: view.x, y: view.y },
      dragged: false,
      el: e.currentTarget as HTMLElement,
      pointerId: e.pointerId,
    };
    e.stopPropagation();
  };

  const onLinkDown = (e: ReactPointerEvent, from: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = frame.current!;
    gesture.current = {
      kind: 'link',
      id: from,
      startX: e.clientX,
      startY: e.clientY,
      origin: { x: 0, y: 0 },
      dragged: true,
      el,
      pointerId: e.pointerId,
    };
    el.setPointerCapture(e.pointerId);
    setSelectedEdge(null);
    setLink({ from, at: toCanvas(e.clientX, e.clientY), target: null, error: null });
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'link') {
      const hit = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((el) => el.closest<HTMLElement>('[data-node]'))
        .find((el) => el && el.dataset.node !== g.id);
      const target = hit?.dataset.node ?? null;
      setLink({
        from: g.id!,
        at: toCanvas(e.clientX, e.clientY),
        target,
        error: target ? (canConnect?.(g.id!, target) ?? null) : null,
      });
      return;
    }
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (!g.dragged) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      g.dragged = true;
      setGrabbing({ kind: g.kind, ...(g.id && { id: g.id }) });
      // Captured only once it is a drag, so a plain click still reaches the card.
      g.el.setPointerCapture(g.pointerId);
    }
    if (g.kind === 'pan') {
      beforeAutoPan.current = null;
      touched.current = true;
      setView((v) => ({ ...v, x: g.origin.x + dx, y: g.origin.y + dy }));
    } else if (g.id) {
      const k = viewRef.current.k;
      setMoved((m) => ({ ...m, [g.id!]: { x: g.origin.x + dx / k, y: g.origin.y + dy / k } }));
    }
  };

  const onPointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    setGrabbing(null);
    if (!g) return;
    if (g.kind === 'link') {
      if (link?.target && !link.error) onConnect?.(g.id!, link.target);
      setLink(null);
      return;
    }
    if (!g.dragged) {
      // A click: select the card, or clear the selection on the background.
      setSelectedEdge(null);
      onSelect?.(g.kind === 'node' ? g.id! : null);
      return;
    }
    // A drag is not a click on anything inside the card.
    suppressClick.current = true;
    setTimeout(() => (suppressClick.current = false), 0);
    if (g.kind === 'node') setMoved((m) => (savePositions(storageKey, m), m));
  };

  const resetLayout = () => {
    savePositions(storageKey, {});
    setMoved({});
    fitted.current = false;
  };

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // An open menu or list closes first, as usual.
      if (document.querySelector('[role="menu"], [role="listbox"]')) return;
      // Esc never reaches a dialog around the canvas (it would close it): it first clears
      // the selection, then leaves full screen.
      e.preventDefault();
      e.stopPropagation();
      if (selectedId) onSelect?.(null);
      else setFull(false);
    };
    // Before anything else hears it.
    window.addEventListener('keydown', onKey, true);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = '';
    };
  }, [full, selectedId, onSelect]);

  /* ---------- Lines ---------- */

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const outPoint = (id: string): Point | null => {
    const n = byId.get(id);
    const s = sizes[id];
    if (!n || !s) return null;
    const p = pos(n);
    return { x: p.x + s.w, y: p.y + s.h / 2 };
  };
  const inPoint = (id: string): Point | null => {
    const n = byId.get(id);
    const s = sizes[id];
    if (!n || !s) return null;
    const p = pos(n);
    return { x: p.x, y: p.y + s.h / 2 };
  };
  const lines = edges.flatMap((edge) => {
    const out = outPoint(edge.from);
    const to = inPoint(edge.to);
    if (!out || !to) return [];
    const from = edge.fromOffset ? { x: out.x, y: out.y + edge.fromOffset } : out;
    return [{ edge, key: edgeKey(edge), from, to, d: edgePath(from, to) }];
  });
  const picked = lines.find((l) => l.key === selectedEdge && l.edge.removable);
  const pickedMid = picked && edgeMid(picked.from, picked.to);

  const linkFrom = link && outPoint(link.from);
  const linkTo = link && (link.target && !link.error ? inPoint(link.target) : link.at);

  const grid = 22 * view.k;
  const hasMoved = Object.keys(moved).length > 0;

  const canvas = (
    <div
      ref={frame}
      role="group"
      aria-label={label}
      tabIndex={0}
      onPointerDown={(e) => onPointerDown(e)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget || (e.target as Element).tagName === 'svg') fit();
      }}
      onClickCapture={(e) => {
        // After a drag, the click that ends it is not a click on what is under the pointer.
        if (suppressClick.current && onCanvas(e.target)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === '+' || e.key === '=') zoomAt(1.2);
        if (e.key === '-') zoomAt(1 / 1.2);
        if (e.key === '0') fit();
        if (e.key === 'Escape' && (selectedId || selectedEdge)) {
          e.preventDefault();
          setSelectedEdge(null);
          onSelect?.(null);
        }
        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (picked) {
            onEdgeRemove?.(picked.edge);
            setSelectedEdge(null);
          } else if (selectedId) onNodeRemove?.(selectedId);
        }
      }}
      className={cn(
        'relative touch-none overflow-hidden rounded-xl outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/40',
        grabbing?.kind === 'pan' ? 'cursor-grabbing' : 'cursor-grab',
        link && 'cursor-crosshair',
        className,
        // After className, so full screen is always solid.
        full && 'fixed inset-3 z-50 rounded-2xl border bg-background shadow-2xl sm:inset-6',
      )}
      style={{
        ...(!full && { height }),
        backgroundImage:
          'radial-gradient(circle, color-mix(in oklab, var(--foreground) 11%, transparent) 1px, transparent 1.2px)',
        backgroundSize: `${grid}px ${grid}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{
          transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.k})`,
          willChange: grabbing ? 'transform' : undefined,
        }}
      >
        <svg
          className="pointer-events-none absolute top-0 left-0 overflow-visible"
          width={1}
          height={1}
          aria-hidden
        >
          {lines.map(({ edge, key, d, from, to }) => {
            const chosen = picked?.key === key;
            return (
              <g key={key}>
                {edge.removable && onEdgeRemove && (
                  // A wide, invisible line that is easy to click.
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    className="peer cursor-pointer"
                    style={{ pointerEvents: 'stroke' }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      setSelectedEdge(chosen ? null : key);
                      frame.current?.focus({ preventScroll: true });
                    }}
                  />
                )}
                <path
                  d={d}
                  fill="none"
                  strokeWidth={chosen ? 2.5 : edge.state === 'active' ? 2 : 1.5}
                  strokeLinecap="round"
                  className={cn(
                    'transition-[stroke] duration-150',
                    edge.state === 'done' && 'stroke-success/55',
                    edge.state === 'active' && 'stroke-running/60',
                    edge.state === 'on' && 'stroke-primary/35',
                    (edge.state === 'idle' || edge.state === 'off') && 'stroke-muted-foreground/35',
                    edge.removable && 'peer-hover:stroke-primary/70',
                    chosen && 'stroke-primary!',
                  )}
                  strokeDasharray={edge.state === 'idle' && !chosen ? '4 6' : undefined}
                />
                {!reduce && (edge.state === 'active' || edge.state === 'on') && (
                  <circle
                    r={edge.state === 'active' ? 3.5 : 2.5}
                    className={edge.state === 'active' ? 'fill-running' : 'fill-primary'}
                    opacity={edge.state === 'active' ? 0.95 : 0.5}
                  >
                    <animateMotion
                      dur={edge.state === 'active' ? '1.8s' : '4.5s'}
                      repeatCount="indefinite"
                      path={d}
                    />
                  </circle>
                )}
                <circle cx={from.x} cy={from.y} r={3.5} className="fill-background stroke-border" />
                <circle cx={to.x} cy={to.y} r={3.5} className="fill-background stroke-border" />
              </g>
            );
          })}
          {link && linkFrom && linkTo && (
            <path
              d={edgePath(linkFrom, linkTo)}
              fill="none"
              strokeWidth={2}
              strokeDasharray="6 5"
              strokeLinecap="round"
              className={link.error ? 'stroke-destructive' : 'stroke-primary'}
            />
          )}
        </svg>

        {/* Words on lines. */}
        {lines.map(({ edge, key, from, to }) => {
          if (!edge.label) return null;
          const mid = edgeMid(from, to);
          return (
            <span
              key={`label:${key}`}
              className={cn(
                'pointer-events-none absolute top-0 left-0 rounded-full border bg-background px-1.5 py-px text-[10px] font-semibold tracking-wide text-muted-foreground uppercase shadow-xs',
                (edge.state === 'done' || edge.state === 'active') &&
                  'border-primary/30 text-foreground',
              )}
              style={{ transform: `translate(${mid.x}px, ${mid.y}px) translate(-50%, -50%)` }}
            >
              {edge.label}
            </span>
          );
        })}

        {nodes.map((n) => {
          const p = pos(n);
          const dragging = grabbing?.kind === 'node' && grabbing.id === n.id;
          const selected = selectedId === n.id;
          const isTarget = link?.target === n.id;
          return (
            <div
              key={n.id}
              ref={measureRef}
              data-node={n.id}
              onPointerDown={(e) => onPointerDown(e, n.id)}
              className={cn(
                'group/node absolute top-0 left-0 cursor-grab rounded-2xl transition-[filter,box-shadow] duration-150',
                dragging && 'z-10 cursor-grabbing drop-shadow-xl',
                selected && 'z-[5] ring-2 ring-primary ring-offset-2 ring-offset-background',
                isTarget &&
                  (link.error
                    ? 'ring-2 ring-destructive/70 ring-offset-2 ring-offset-background'
                    : 'ring-2 ring-primary/70 ring-offset-2 ring-offset-background'),
              )}
              style={{ transform: `translate3d(${p.x}px, ${p.y}px, 0)` }}
            >
              {n.content}
              {n.source && onConnect && (
                <button
                  type="button"
                  aria-label="Drag to connect"
                  data-no-drag
                  onPointerDown={(e) => onLinkDown(e, n.id)}
                  className={cn(
                    'absolute top-1/2 -right-2 flex size-4 -translate-y-1/2 cursor-crosshair items-center justify-center rounded-full border-2 border-primary bg-background opacity-0 shadow-sm transition-[opacity,scale] duration-150 group-hover/node:opacity-100 hover:scale-125 focus-visible:opacity-100',
                    (selected || link?.from === n.id) && 'opacity-100',
                  )}
                >
                  <span className="size-1.5 rounded-full bg-primary" />
                </button>
              )}
            </div>
          );
        })}

        {/* Remove a selected line. */}
        {picked && pickedMid && onEdgeRemove && (
          <button
            type="button"
            data-no-drag
            aria-label="Remove this link"
            onClick={() => {
              onEdgeRemove(picked.edge);
              setSelectedEdge(null);
            }}
            className="absolute top-0 left-0 z-20 flex size-6 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-md transition-colors hover:border-destructive/50 hover:text-destructive"
            style={{
              transform: `translate(${pickedMid.x - 12}px, ${pickedMid.y - 12}px) scale(${1 / view.k})`,
            }}
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      {/* While drawing a line: why it can't go there. */}
      {link?.error && (
        <div className="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-full border border-destructive/40 bg-background/95 px-3 py-1 text-xs text-destructive shadow-sm">
          {link.error}
        </div>
      )}

      {toolbar && (
        <div data-no-drag className="absolute top-3 left-3 z-20 flex items-center gap-1.5">
          {toolbar}
        </div>
      )}

      <AnimatePresence>
        {panel && (
          <motion.aside
            data-no-drag
            initial={reduce ? false : { opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, x: 24 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="absolute top-3 right-3 bottom-3 z-30 flex cursor-auto flex-col overflow-hidden rounded-2xl border bg-background/95 shadow-xl backdrop-blur select-text"
            style={{ width: `min(${PANEL_W}px, calc(100% - 24px))` }}
          >
            {panel}
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Controls */}
      <div
        data-no-drag
        className="absolute bottom-3 z-20 flex items-center gap-0.5 rounded-full border bg-background/85 p-1 shadow-sm backdrop-blur transition-[right] duration-200"
        style={{ right: panelOpen ? PANEL_W + 24 : 12 }}
      >
        <CanvasButton label="Zoom out" onClick={() => zoomAt(1 / 1.2)}>
          <Minus className="size-3.5" />
        </CanvasButton>
        <span className="w-10 text-center font-mono text-[11px] text-muted-foreground tabular-nums">
          {Math.round(view.k * 100)}%
        </span>
        <CanvasButton label="Zoom in" onClick={() => zoomAt(1.2)}>
          <Plus className="size-3.5" />
        </CanvasButton>
        <span className="mx-0.5 h-4 w-px bg-border" />
        <CanvasButton label="Fit to screen" onClick={() => fit()}>
          <Scan className="size-3.5" />
        </CanvasButton>
        {hasMoved && (
          <CanvasButton label="Tidy up (reset layout)" onClick={resetLayout}>
            <RotateCcw className="size-3.5" />
          </CanvasButton>
        )}
        <CanvasButton label={full ? 'Exit full screen (Esc)' : 'Full screen'} onClick={toggleFull}>
          {full ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </CanvasButton>
      </div>
      {!panelOpen && (
        <p
          data-no-drag
          className="pointer-events-none absolute bottom-4 left-4 hidden text-[11px] text-muted-foreground/70 sm:block"
        >
          {hint ?? 'Drag cards to move them'} ·{' '}
          {full ? 'Scroll to move around' : 'Ctrl + scroll to zoom'}
        </p>
      )}
    </div>
  );

  if (!full) return canvas;
  // Full screen lives at the page root (or the root of the dialog it is in): a frosted card
  // around the canvas would otherwise hold a fixed element inside itself.
  return (
    <>
      {/* Keeps the page from jumping while the canvas is full screen. */}
      <div style={{ height }} aria-hidden />
      {createPortal(
        <>
          <div
            className="fixed inset-0 z-40 bg-background/70 backdrop-blur-sm"
            aria-hidden
            onClick={() => setFull(false)}
          />
          {canvas}
        </>,
        host ?? document.body,
      )}
    </>
  );
}

function CanvasButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          onClick={onClick}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
