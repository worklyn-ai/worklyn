import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Loading states that don't flash. The local server usually answers in a few milliseconds,
 * so placeholders only appear when loading actually takes a moment, and then fade in.
 */
export function Delayed({ ms = 200, children }: { ms?: number; children: ReactNode }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return show ? <div className="animate-in fade-in duration-300">{children}</div> : null;
}

/** A soft shimmering shape standing in for content. */
export function Shimmer({ className }: { className?: string }) {
  return <div aria-hidden className={cn('skeleton rounded-md', className)} />;
}

function CardShape({ className }: { className?: string }) {
  return (
    <div className={cn('flex flex-col gap-4 rounded-2xl border bg-card/30 p-5', className)}>
      <div className="flex items-center gap-3">
        <Shimmer className="size-9 rounded-[10px]" />
        <div className="flex flex-1 flex-col gap-2">
          <Shimmer className="h-3.5 w-2/5" />
          <Shimmer className="h-2.5 w-1/4" />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Shimmer className="h-2.5 w-full" />
        <Shimmer className="h-2.5 w-3/4" />
      </div>
      <div className="mt-auto flex justify-between border-t pt-3">
        <Shimmer className="h-2.5 w-20" />
        <Shimmer className="h-2.5 w-12" />
      </div>
    </div>
  );
}

/** A grid of card placeholders, for pages that show cards. */
export function CardsLoading({
  count = 3,
  className,
  cardClassName,
}: {
  count?: number;
  /** Grid columns, e.g. "sm:grid-cols-2 lg:grid-cols-3" (the default). */
  className?: string;
  cardClassName?: string;
}) {
  return (
    <Delayed>
      <div
        role="status"
        aria-label="Loading"
        className={cn('grid gap-4', className ?? 'sm:grid-cols-2 lg:grid-cols-3')}
      >
        {Array.from({ length: count }, (_, i) => (
          <CardShape key={i} className={cardClassName} />
        ))}
      </div>
    </Delayed>
  );
}

/** Row placeholders inside one card, for pages that show lists. */
export function ListLoading({ rows = 4 }: { rows?: number }) {
  return (
    <Delayed>
      <div
        role="status"
        aria-label="Loading"
        className="flex flex-col divide-y rounded-2xl border bg-card/30"
      >
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-5 py-4">
            <Shimmer className="size-2 rounded-full" />
            <div className="flex flex-1 flex-col gap-2">
              <Shimmer className={cn('h-3', i % 2 ? 'w-1/2' : 'w-2/3')} />
              <Shimmer className="h-2.5 w-1/4" />
            </div>
            <Shimmer className="h-5 w-16 rounded-full" />
          </div>
        ))}
      </div>
    </Delayed>
  );
}

/** A detail page placeholder: a heading, then the main card. */
export function DetailLoading() {
  return (
    <Delayed>
      <div role="status" aria-label="Loading" className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <Shimmer className="h-3 w-32" />
          <Shimmer className="h-7 w-2/5" />
          <Shimmer className="h-3 w-1/3" />
        </div>
        <div className="flex flex-col gap-3 rounded-2xl border bg-card/30 p-5">
          <Shimmer className="h-3 w-1/4" />
          <Shimmer className="h-2.5 w-full" />
          <Shimmer className="h-2.5 w-5/6" />
          <Shimmer className="h-2.5 w-2/3" />
        </div>
      </div>
    </Delayed>
  );
}

/**
 * While a page's code loads (rare once pages are preloaded): a thin bar along the top
 * instead of a placeholder that moves the layout.
 */
export function PageProgress() {
  return (
    <Delayed ms={150}>
      <div
        role="progressbar"
        aria-label="Loading page"
        className="page-progress fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden"
      />
    </Delayed>
  );
}
