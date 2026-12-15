import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** A card surface: solid, hairline border (D179). The name stays for its many callers. */
export function SpotlightCard({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('glass rounded-2xl', className)} {...props} />;
}
