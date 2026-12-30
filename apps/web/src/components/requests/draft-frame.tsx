import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, Minimize2, Monitor, MousePointerClick, Smartphone, Tablet } from 'lucide-react';
import type { DraftDevice, RequestDraftView } from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const DRAFT_SIZE: Record<DraftDevice, [number, number]> = {
  phone: [390, 780],
  web: [1280, 800],
  desktop: [1200, 760],
  page: [960, 720],
};
export const DEVICE_LABEL: Record<DraftDevice, string> = {
  phone: 'Phone screen',
  web: 'Web screen',
  desktop: 'Desktop screen',
  page: 'Page',
};

/** A web screen is one page people open on different devices (D248). */
export type DraftView = 'computer' | 'tablet' | 'phone';
const VIEWS = [
  { id: 'computer', label: 'Computer', icon: Monitor, size: DRAFT_SIZE.web },
  { id: 'tablet', label: 'iPad', icon: Tablet, size: [820, 1106] },
  { id: 'phone', label: 'Phone', icon: Smartphone, size: DRAFT_SIZE.phone },
] as const;

/** Someone on a phone looks at the phone's version first. */
export const firstView = (): DraftView => (window.innerWidth < 640 ? 'phone' : 'computer');

/** Over the whole window, above the menu and the header; Escape goes back. */
export function useWholeWindow() {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const leave = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false);
    window.addEventListener('keydown', leave);
    return () => window.removeEventListener('keydown', leave);
  }, [full]);
  return {
    full,
    toggle: () => setFull((f) => !f),
    place: (content: ReactNode) => (full ? createPortal(content, document.body) : content),
  };
}

/** What Worklyn draws around the page, in the page's own pixels: sides, top, bottom. */
const AROUND = { phone: [10, 38, 20], tablet: [14, 30, 14], desktop: [0, 34, 0], none: [0, 0, 0] };

export interface Picked {
  /** Where it is in the page: the places of its parents, from the top. */
  path: string;
  label: string;
  screen: string;
}

const NO_MARKS: string[] = [];

const text = (v: unknown, max = 80) => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * A draft the AI drew (D219), at its real size and scaled to fit. The frame is locked: it has no
 * access to Worklyn, and the server lets nothing inside it run or load.
 */
export function DraftFrame({
  draft,
  src = `/api/request-drafts/${draft.id}`,
  pointing = false,
  marks = NO_MARKS,
  onPick,
  screen,
  onScreen,
  view = 'computer',
  onView,
  className,
}: {
  draft: Pick<RequestDraftView, 'id' | 'title' | 'device'>;
  /** Another drawing than a request's draft: the UI kit (D254). */
  src?: string;
  /** Clicking says what was clicked, in place of using it. */
  pointing?: boolean;
  /** Places already picked, shown with their numbers (D265). */
  marks?: string[];
  onPick?: (picked: Picked) => void;
  /** The screen to open on, so a new version shows the place someone was looking at. */
  screen?: string;
  onScreen?: (name: string) => void;
  /** For a web screen: the device to see it on, and how to pick another. */
  view?: DraftView;
  onView?: (view: DraftView) => void;
  className?: string;
}) {
  const opened = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [screens, setScreens] = useState<string[]>([]);
  const [current, setCurrent] = useState('');
  const web = draft.device === 'web';
  const shape = web ? view : draft.device;
  const around =
    AROUND[shape === 'phone' || shape === 'tablet' || shape === 'desktop' ? shape : 'none'];
  const [side, top, bottom] = around as [number, number, number];
  const [full, height] = web ? VIEWS.find((v) => v.id === view)!.size : DRAFT_SIZE[draft.device];
  const width =
    // A page is text and tables: on a phone it gets narrower, so it can still be read.
    draft.device === 'page' && room.w
      ? Math.min(full, Math.max(480, room.w))
      : // With the room of a real window, a web screen uses all of it.
        shape === 'computer'
        ? Math.min(1920, Math.max(full, room.w))
        : full;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(([e]) => {
      if (e) setRoom({ w: e.contentRect.width, h: e.contentRect.height });
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as Record<string, unknown> | null;
      if (m?.type === 'worklyn-screens' && Array.isArray(m.names)) {
        setScreens([...new Set(m.names.slice(0, 8).map((n) => text(n, 40)))].filter(Boolean));
        const now = text(m.current, 40);
        const first = !opened.current;
        opened.current = true;
        if (first && screen && screen !== now && m.names.includes(screen)) {
          frame.current.contentWindow?.postMessage({ type: 'worklyn-go', name: screen }, '*');
          return;
        }
        setCurrent(now);
        onScreen?.(now);
      }
      if (m?.type === 'worklyn-picked') {
        onPick?.({
          path: text(m.path, 400),
          label: text(m.label),
          screen: text(m.screen, 40),
        });
      }
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, [onPick, onScreen, screen]);

  // The frame has no address of its own, so there is none to name here.
  const tell = (m: object) => frame.current?.contentWindow?.postMessage(m, '*');
  useEffect(() => tell({ type: 'worklyn-point', on: pointing }), [pointing]);
  useEffect(() => tell({ type: 'worklyn-marks', paths: marks }), [marks]);

  const held = shape === 'phone' || shape === 'tablet';
  const [outerW, outerH] = [width + 2 * side, height + top + bottom];
  const scale = Math.min(1, room.w / outerW, held ? room.h / outerH : 1) || 0;
  // A wide draft uses all the height there is; a phone or tablet keeps its shape.
  const tall = held || !scale ? height : Math.max(200, room.h / scale - top - bottom);

  return (
    <div className={cn('flex min-h-0 flex-col gap-3', className)}>
      {(screens.length > 1 || (web && onView)) && (
        <div className="flex items-start gap-3">
          {screens.length > 1 && (
            <div
              className="flex min-w-0 flex-1 flex-wrap gap-1"
              role="tablist"
              aria-label="Screens"
            >
              {screens.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={s === current}
                  onClick={() => tell({ type: 'worklyn-go', name: s })}
                  className={cn(
                    'rounded-full px-3 py-1 text-xs transition-colors',
                    s === current
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          {web && onView && (
            <div
              role="radiogroup"
              aria-label="See it on"
              className="ml-auto flex shrink-0 rounded-lg border p-0.5"
            >
              {VIEWS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={view === id}
                  aria-label={label}
                  title={label}
                  onClick={() => onView(id)}
                  className={cn(
                    'grid h-7 w-9 place-items-center rounded-md transition-colors',
                    view === id
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="size-4" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div ref={box} className="flex min-h-0 flex-1 justify-center overflow-hidden">
        <div style={{ width: outerW * scale, height: (tall + top + bottom) * scale }}>
          <div
            style={{
              width: outerW,
              height: tall + top + bottom,
              transform: `scale(${scale})`,
              transformOrigin: '0 0',
            }}
            className={cn(
              'relative overflow-hidden',
              held ? 'border border-neutral-700 bg-neutral-950' : 'border bg-white',
              shape === 'phone' && 'rounded-[3rem]',
              shape === 'tablet' && 'rounded-[2rem]',
              !held && 'rounded-xl',
            )}
          >
            {shape === 'phone' && (
              <div
                aria-hidden
                className="flex items-center justify-between px-8 text-[13px] font-semibold text-white"
                style={{ height: top }}
              >
                9:41
                <span className="h-5 w-24 rounded-full bg-black" />
                <span className="flex h-2.5 w-5 rounded-[3px] border border-white/80 p-px">
                  <span className="w-3/4 rounded-[1px] bg-white" />
                </span>
              </div>
            )}
            {shape === 'tablet' && <div aria-hidden style={{ height: top }} />}
            {shape === 'desktop' && (
              <div
                aria-hidden
                className="flex items-center gap-2 border-b bg-neutral-100 px-4 text-xs text-neutral-600"
                style={{ height: top }}
              >
                <span className="size-3 rounded-full bg-neutral-300" />
                <span className="size-3 rounded-full bg-neutral-300" />
                <span className="size-3 rounded-full bg-neutral-300" />
                <span className="flex-1 truncate pr-16 text-center">{draft.title}</span>
              </div>
            )}
            <iframe
              ref={frame}
              key={draft.id}
              src={src}
              title={`Draft: ${draft.title}`}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              onLoad={() => {
                tell({ type: 'worklyn-point', on: pointing });
                tell({ type: 'worklyn-marks', paths: marks });
              }}
              style={{ width, height: tall, marginLeft: side }}
              className={cn(
                'block border-0 bg-white',
                shape === 'phone' && 'rounded-[2.2rem]',
                shape === 'tablet' && 'rounded-xl',
              )}
            />
            {shape === 'phone' && (
              <span
                aria-hidden
                className="absolute bottom-2 left-1/2 h-1 w-28 -translate-x-1/2 rounded-full bg-white/50"
              />
            )}
          </div>
        </div>
      </div>
      {pointing && (
        <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <MousePointerClick className="size-3.5" />
          Click everything that should change
        </p>
      )}
    </div>
  );
}

/** A draft inside a page (D248): on any device, and over the whole window. */
export function DraftViewer({
  draft,
  src,
  className,
}: {
  draft: Pick<RequestDraftView, 'id' | 'title' | 'device'>;
  src?: string;
  className?: string;
}) {
  const { full, toggle, place } = useWholeWindow();
  const [view, setView] = useState<DraftView>(firstView);
  return place(
    <div
      className={cn(
        'flex min-h-0 flex-col gap-2',
        full ? 'fixed inset-0 z-50 bg-background p-4' : className,
      )}
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{draft.title}</p>
        <Button variant="ghost" size="sm" onClick={toggle}>
          {full ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          {full ? 'Leave full screen' : 'Full screen'}
        </Button>
      </div>
      <DraftFrame draft={draft} src={src} view={view} onView={setView} className="flex-1" />
    </div>,
  );
}
