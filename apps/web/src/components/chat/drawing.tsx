import type { CSSProperties, ReactNode } from 'react';
import { draftBeingDrawn } from '@/lib/answer-text';
import { useLiveText } from '@/lib/live-text';
import { cn } from '@/lib/utils';

/** Left, top, width, height in percent: a simple screen, in the order the AI writes one. */
const PARTS: Record<'phone' | 'wide', [number, number, number, number][]> = {
  phone: [
    [8, 6, 12, 7],
    [25, 7, 42, 5],
    [8, 18, 84, 11],
    [8, 34, 84, 15],
    [8, 52, 84, 15],
    [8, 70, 84, 15],
    [8, 90, 84, 6],
  ],
  wide: [
    [0, 0, 20, 100],
    [25, 8, 28, 8],
    [78, 8, 17, 8],
    [25, 23, 21, 20],
    [49.5, 23, 21, 20],
    [74, 23, 21, 20],
    [25, 50, 70, 42],
  ],
};
/** About how much of a drawing one part stands for, in letters. */
const PER_PART = 1200;

/** In place of small words (D266): the page being drawn; more of it as the AI writes more. */
export function DrawingCard({ text, action }: { text: string; action: ReactNode }) {
  const drawn = draftBeingDrawn(text);
  if (!drawn) return null;
  const phone = drawn.device === 'phone';
  const parts = PARTS[phone ? 'phone' : 'wide'];
  // The last one keeps being drawn: nobody knows how long the drawing will be.
  const at = Math.min(parts.length - 1, Math.floor(drawn.length / PER_PART));
  return (
    <div className="mt-3 w-full max-w-sm overflow-hidden rounded-2xl border">
      <div
        aria-hidden
        className="relative flex h-60 items-center justify-center overflow-hidden bg-muted/40"
      >
        <span className="drawing-dots absolute inset-0" />
        <span
          className={cn(
            'relative overflow-hidden border bg-card',
            phone ? 'h-52 w-26 rounded-2xl' : 'h-44 w-72 rounded-lg',
          )}
        >
          {parts.slice(0, at + 1).map(([left, top, width, height], i) => (
            <span
              key={i}
              className={cn('drawing-part absolute rounded-[4px]', i === at && 'drawing-now')}
              style={
                {
                  left: `${left}%`,
                  top: `${top}%`,
                  width: `${width}%`,
                  height: `${height}%`,
                } as CSSProperties
              }
            />
          ))}
        </span>
        <span className="drawing-light absolute inset-0" />
      </div>
      <div className="flex items-center gap-3 border-t px-3.5 py-3">
        <span className="min-w-0 flex-1" role="status">
          <span className="drawing-words block text-sm font-medium">
            {drawn.kit ? 'Drawing the UI kit…' : 'Drawing the draft…'}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {drawn.title || 'This can take a minute'}
          </span>
        </span>
        <span className="shrink-0 text-muted-foreground">{action}</span>
      </div>
    </div>
  );
}

/** Beside the chat: the versions there are stay clear and usable while the next one is drawn. */
export function useDrawing(taskId: string | null): boolean {
  return !!draftBeingDrawn(useLiveText(taskId ?? '') ?? '');
}
