import { useEffect, useRef, useState } from 'react';
import { MousePointerClick } from 'lucide-react';
import type { DraftDevice, RequestDraftView } from '@worklyn/shared';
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

export interface Picked {
  label: string;
  screen: string;
}

const text = (v: unknown, max = 80) => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * A draft the AI drew (D219), at its real size and scaled to fit. The frame is locked: it has no
 * access to Worklyn, and the server lets nothing inside it run or load.
 */
export function DraftFrame({
  draft,
  pointing = false,
  onPick,
  screen,
  onScreen,
  className,
}: {
  draft: RequestDraftView;
  /** Clicking says what was clicked, in place of using it. */
  pointing?: boolean;
  onPick?: (picked: Picked) => void;
  /** The screen to open on, so a new version shows the place someone was looking at. */
  screen?: string;
  onScreen?: (name: string) => void;
  className?: string;
}) {
  const opened = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [screens, setScreens] = useState<string[]>([]);
  const [current, setCurrent] = useState('');
  const [full, height] = DRAFT_SIZE[draft.device];
  // A page is text and tables: on a phone it gets narrower, so it can still be read.
  const width = draft.device === 'page' && room.w ? Math.min(full, Math.max(480, room.w)) : full;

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
        onPick?.({ label: text(m.label), screen: text(m.screen, 40) });
      }
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, [onPick, onScreen, screen]);

  // The frame has no address of its own, so there is none to name here.
  const tell = (m: object) => frame.current?.contentWindow?.postMessage(m, '*');
  useEffect(() => tell({ type: 'worklyn-point', on: pointing }), [pointing]);

  const phone = draft.device === 'phone';
  const scale = Math.min(1, room.w / width, phone ? room.h / height : 1) || 0;
  // A wide draft uses all the height there is; a phone keeps its shape.
  const tall = phone || !scale ? height : Math.max(200, room.h / scale);

  return (
    <div className={cn('flex min-h-0 flex-col gap-3', className)}>
      {screens.length > 1 && (
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Screens">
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
      <div ref={box} className="flex min-h-0 flex-1 justify-center overflow-hidden">
        <div
          style={{ width: width * scale, height: tall * scale }}
          className={cn(
            'shrink-0 overflow-hidden border bg-white',
            phone ? 'rounded-[1.75rem]' : 'rounded-xl',
          )}
        >
          <iframe
            ref={frame}
            key={draft.id}
            src={`/api/request-drafts/${draft.id}`}
            title={`Draft: ${draft.title}`}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            onLoad={() => tell({ type: 'worklyn-point', on: pointing })}
            style={{ width, height: tall, transform: `scale(${scale})`, transformOrigin: '0 0' }}
            className="block border-0"
          />
        </div>
      </div>
      {pointing && (
        <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <MousePointerClick className="size-3.5" />
          Click what should change
        </p>
      )}
    </div>
  );
}
