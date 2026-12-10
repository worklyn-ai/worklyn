import { motion } from 'motion/react';
import type { LucideIcon } from 'lucide-react';

/**
 * Empty-state mark: a thin line icon inside a slowly turning hairline arc. Monoline, no
 * filled tile — matches the logo's single-stroke language.
 */
export function EmptyMark({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <div className="relative flex h-20 w-20 items-center justify-center text-foreground">
      <svg viewBox="0 0 80 80" className="absolute inset-0" fill="none" aria-hidden>
        <circle cx="40" cy="40" r="38" className="stroke-border" strokeWidth="1" />
        <motion.circle
          cx="40"
          cy="40"
          r="38"
          className="stroke-primary"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray="40 199"
          style={{ transformOrigin: '40px 40px' }}
          animate={{ rotate: 360 }}
          transition={{ duration: 6, repeat: Infinity, ease: 'linear' }}
        />
      </svg>
      <Icon className="h-8 w-8" strokeWidth={1.25} />
    </div>
  );
}
