import { motion } from 'motion/react';
import { cn } from '@/lib/utils';

/*
 * The Worklyn mark: five rounded tiles that form a "W", like tasks handed along a team.
 * The tiles follow the text color (white on dark, black on light); the middle one is the
 * ember, as on worklyn.team (D158).
 */

/** Tile centers in the 32×32 box, in the order the W is drawn. */
const TILES = [
  { x: 6.2, y: 13.55 },
  { x: 11.1, y: 18.45 },
  { x: 16, y: 13.55 },
  { x: 20.9, y: 18.45 },
  { x: 25.8, y: 13.55 },
] as const;
const SIDE = 5.3;
const RADIUS = 1.5;

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

export function LogoMark({
  size = 42,
  draw = true,
  working = false,
  className,
}: {
  size?: number;
  /** The tiles arrive one after another on mount. */
  draw?: boolean;
  /** A highlight keeps moving along the W, e.g. while the app loads. */
  working?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden
      className={cn('shrink-0 overflow-visible text-foreground', className)}
    >
      {TILES.map((t, i) => (
        <g key={i} transform={`translate(${t.x} ${t.y}) rotate(45)`}>
          <motion.rect
            x={-SIDE / 2}
            y={-SIDE / 2}
            width={SIDE}
            height={SIDE}
            rx={RADIUS}
            fill={i === 2 ? 'var(--ember)' : 'currentColor'}
            initial={draw ? { scale: 0.3, opacity: 0 } : false}
            animate={
              working ? { scale: [1, 1.14, 1], opacity: [0.55, 1, 0.55] } : { scale: 1, opacity: 1 }
            }
            transition={
              working
                ? { duration: 1.5, repeat: Infinity, delay: i * 0.14, ease: 'easeInOut' }
                : { duration: 0.5, delay: 0.06 + i * 0.075, ease: EASE_OUT }
            }
          />
        </g>
      ))}
    </svg>
  );
}

const WORDMARK = 'Worklyn';

/**
 * The name, revealed letter by letter like a subtitle: each letter rises and comes into
 * focus just after the one before. It starts while the tiles are still arriving, so the
 * two read as one motion. (Reduced motion: MotionConfig shows it at once.)
 */
function Wordmark({ animate }: { animate: boolean }) {
  return (
    <span
      aria-label={WORDMARK}
      className="flex font-brand text-[23px] leading-none font-semibold tracking-[-0.02em]"
    >
      {[...WORDMARK].map((letter, i) => (
        <motion.span
          key={i}
          aria-hidden
          className="inline-block"
          initial={animate ? { opacity: 0, y: 7, filter: 'blur(5px)' } : false}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ duration: 0.5, delay: 0.32 + i * 0.055, ease: EASE_OUT }}
        >
          {letter}
        </motion.span>
      ))}
    </span>
  );
}

export function Logo({ animate = true }: { animate?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <LogoMark size={50} draw={animate} className="-mx-1" />
      <Wordmark animate={animate} />
    </div>
  );
}
