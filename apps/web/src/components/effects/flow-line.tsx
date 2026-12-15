import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';

/**
 * The sign-in intro (D184): a soft, thick ribbon, close to the page's own tone, is drawn slowly
 * across the bottom like a pen signing, with two relaxed loops, and ends at the Worklyn mark:
 * its five tiles arrive one by one, the middle one in ember. It holds for a moment, then all of
 * it fades and the page is left clean. It plays once.
 */

/** In a 1920×940 frame: in from the left, a small loop, a long glide, a bigger loop, the mark. */
const RIBBON = [
  'M -80 792',
  'C 120 780 300 822 440 802',
  'C 540 788 604 736 594 692',
  'C 584 642 512 642 502 692',
  'C 492 752 562 812 684 814',
  'C 862 818 984 792 1084 762',
  'C 1184 732 1236 652 1206 592',
  'C 1176 532 1072 542 1062 612',
  'C 1052 692 1132 772 1262 792',
  'C 1420 814 1560 800 1690 782',
].join(' ');

/** The mark's tiles at the ribbon's end: the logo's W, five times its size. */
const MARK = { x: 1726, y: 766, step: 24.5, side: 26.5, radius: 7.5 };
const TILES = [0, 1, 2, 3, 4].map((i) => ({
  x: MARK.x + i * MARK.step,
  y: MARK.y + (i % 2) * MARK.step,
  ember: i === 2,
}));

const DRAW = 6500;
const START = 500;
/** How long the finished signature stays before it fades. */
const HOLD = 2600;
/** A soft start and a soft landing, with no rush in between. */
const ease = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;

export function FlowLine({ className }: { className?: string }) {
  const still = useReducedMotion() ?? false;
  const root = useRef<SVGSVGElement>(null);
  const ribbon = useRef<SVGPathElement>(null);

  useEffect(() => {
    const svg = root.current;
    const path = ribbon.current;
    if (!svg || !path) return;
    // Reduced motion: nothing to watch, so nothing is shown.
    if (still) {
      svg.style.display = 'none';
      return;
    }

    let frame = 0;
    let begin = 0;
    const timers: number[] = [];
    const tick = (now: number) => {
      begin ||= now;
      const t = Math.min(1, Math.max(0, (now - begin - START) / DRAW));
      path.style.strokeDashoffset = String(1 - ease(t));
      if (t < 1) {
        frame = requestAnimationFrame(tick);
        return;
      }
      svg.classList.add('flow-signed');
      timers.push(window.setTimeout(() => svg.classList.add('flow-gone'), HOLD));
      timers.push(window.setTimeout(() => (svg.style.display = 'none'), HOLD + 2000));
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [still]);

  return (
    <svg
      ref={root}
      viewBox="0 0 1920 940"
      preserveAspectRatio="xMidYMid slice"
      className={className}
      fill="none"
      aria-hidden
    >
      <path
        ref={ribbon}
        d={RIBBON}
        pathLength={1}
        className="flow-ribbon stroke-foreground/[0.11]"
        strokeWidth={13}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="1 1"
        style={{ strokeDashoffset: 1 }}
      />
      {TILES.map((t, i) => (
        <g key={i} transform={`translate(${t.x} ${t.y}) rotate(45)`}>
          <rect
            x={-MARK.side / 2}
            y={-MARK.side / 2}
            width={MARK.side}
            height={MARK.side}
            rx={MARK.radius}
            style={{ ['--i' as string]: i }}
            className={`flow-tile ${t.ember ? 'fill-ember' : 'fill-foreground/80'}`}
          />
        </g>
      ))}
    </svg>
  );
}
