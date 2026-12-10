import { useRef, type ComponentProps, type PointerEvent } from 'react';
import { cn } from '@/lib/utils';

/** Glass card with a soft highlight that follows the cursor. */
export function SpotlightCard({ className, onPointerMove, ...props }: ComponentProps<'div'>) {
  const ref = useRef<HTMLDivElement>(null);

  const handleMove = (event: PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--x', `${event.clientX - rect.left}px`);
      el.style.setProperty('--y', `${event.clientY - rect.top}px`);
    }
    onPointerMove?.(event);
  };

  return (
    <div
      ref={ref}
      onPointerMove={handleMove}
      className={cn('glass spotlight rounded-2xl', className)}
      {...props}
    />
  );
}
