import { useEffect, useRef, useState } from 'react';
import type { RequestSummary } from '@worklyn/shared';
import { DRAFT_SIZE } from '@/components/requests/draft-frame';
import { cn } from '@/lib/utils';

/** Smaller than this it is only grey lines: its right side is cut off instead. */
const READABLE = 0.19;

type Picture = NonNullable<RequestSummary['picture']>;

/** A small look at a request's draft or first picture (D264); it only shows, nothing is clicked. */
export function RequestPicture({ picture, className }: { picture: Picture; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState(0);
  const draft = picture.kind === 'draft';
  useEffect(() => {
    const el = box.current;
    if (!el || !draft) return;
    const watch = new ResizeObserver(([e]) => e && setRoom(e.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, [draft]);

  if (!draft) {
    return (
      <span aria-hidden className={cn('block overflow-hidden bg-muted/40', className)}>
        <img
          src={`/api/attachments/${picture.id}`}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover object-top"
        />
      </span>
    );
  }
  const [w, h] = DRAFT_SIZE[picture.device];
  // A phone's screen stands in the middle; a wide one uses the card's width.
  const width = Math.max(0, picture.device === 'phone' ? Math.min(112, room - 24) : room - 24);
  return (
    <span
      ref={box}
      aria-hidden
      className={cn('flex justify-center overflow-hidden bg-muted/50 pt-3', className)}
    >
      {width > 0 && (
        <span
          className="block shrink-0 overflow-hidden rounded-t-md border border-b-0 bg-white"
          style={{ width }}
        >
          <iframe
            src={`/api/request-drafts/${picture.id}`}
            title=""
            tabIndex={-1}
            loading="lazy"
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            style={{
              width: w,
              height: h,
              transform: `scale(${Math.max(width / w, READABLE)})`,
              transformOrigin: '0 0',
            }}
            className="pointer-events-none block border-0"
          />
        </span>
      )}
    </span>
  );
}
