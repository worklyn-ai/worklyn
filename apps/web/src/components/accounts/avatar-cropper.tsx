import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { Minus, Plus } from 'lucide-react';

/** The photo being framed: an object URL and its natural size. */
export interface CropSource {
  src: string;
  width: number;
  height: number;
}

export interface CropFrame {
  zoom: number;
  x: number;
  y: number;
}

const VIEW = 240;
const OUT = 256;
export const MAX_ZOOM = 4;

const baseScale = (s: CropSource) => VIEW / Math.min(s.width, s.height);

/** Keeps the photo covering the whole circle, whatever the zoom. */
function clamp(s: CropSource, f: CropFrame): CropFrame {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, f.zoom));
  const scale = baseScale(s) * zoom;
  const maxX = (s.width * scale - VIEW) / 2;
  const maxY = (s.height * scale - VIEW) / 2;
  return {
    zoom,
    x: Math.min(maxX, Math.max(-maxX, f.x)),
    y: Math.min(maxY, Math.max(-maxY, f.y)),
  };
}

/** Draws the framed circle's square into a small image, ready to upload. */
export async function renderCrop(s: CropSource, f: CropFrame): Promise<string> {
  const img = new Image();
  img.src = s.src;
  await img.decode();
  const scale = baseScale(s) * f.zoom;
  const size = VIEW / scale;
  const sx = s.width / 2 - f.x / scale - size / 2;
  const sy = s.height / 2 - f.y / scale - size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = OUT;
  canvas.height = OUT;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, size, size, 0, 0, OUT, OUT);
  // WebP is smallest; browsers that can't write it give PNG, which the server also takes.
  const webp = canvas.toDataURL('image/webp', 0.9);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
}

/**
 * Frame a photo in a circle: drag to move it, scroll or use the slider to zoom. Arrow keys
 * move it and +/- zoom, for keyboard users.
 */
export function AvatarCropper({
  source,
  frame,
  onFrame,
}: {
  source: CropSource;
  frame: CropFrame;
  onFrame: (f: CropFrame) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const set = (f: CropFrame) => onFrame(clamp(source, f));

  // Wheel zoom needs a non-passive listener so the page doesn't scroll underneath.
  const latest = useRef({ source, frame, onFrame });
  useLayoutEffect(() => {
    latest.current = { source, frame, onFrame };
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { source: s, frame: f, onFrame: emit } = latest.current;
      emit(clamp(s, { ...f, zoom: f.zoom * Math.exp(-e.deltaY * 0.0015) }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { px: e.clientX, py: e.clientY, x: frame.x, y: frame.y };
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    set({ ...frame, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py });
  };
  const endDrag = () => {
    drag.current = null;
    setDragging(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 20 : 6;
    const moves: Record<string, Partial<CropFrame>> = {
      ArrowLeft: { x: frame.x + step },
      ArrowRight: { x: frame.x - step },
      ArrowUp: { y: frame.y + step },
      ArrowDown: { y: frame.y - step },
      '+': { zoom: frame.zoom * 1.1 },
      '=': { zoom: frame.zoom * 1.1 },
      '-': { zoom: frame.zoom / 1.1 },
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    set({ ...frame, ...move });
  };

  const scale = baseScale(source) * frame.zoom;
  return (
    <div className="flex flex-col items-center gap-4">
      <div
        ref={ref}
        role="application"
        aria-label="Photo framing. Drag or use arrow keys to move, plus and minus to zoom."
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        style={{ width: VIEW, height: VIEW }}
        className={`relative touch-none overflow-hidden rounded-2xl bg-black/40 outline-none focus-visible:ring-2 focus-visible:ring-ring/60 ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      >
        <img
          src={source.src}
          alt=""
          draggable={false}
          className="pointer-events-none absolute top-1/2 left-1/2 max-w-none select-none"
          style={{
            width: source.width * scale,
            height: source.height * scale,
            transform: `translate(calc(-50% + ${frame.x}px), calc(-50% + ${frame.y}px))`,
          }}
        />
        {/* Dim everything outside the circle that becomes the photo. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-full shadow-[0_0_0_999px_rgb(0_0_0/0.55)] ring-2 ring-white/80"
        />
      </div>
      <div className="flex w-full max-w-[240px] items-center gap-3">
        <Minus className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <input
          type="range"
          aria-label="Zoom"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={frame.zoom}
          onChange={(e) => set({ ...frame, zoom: Number(e.target.value) })}
          className="range-input flex-1"
        />
        <Plus className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </div>
    </div>
  );
}
