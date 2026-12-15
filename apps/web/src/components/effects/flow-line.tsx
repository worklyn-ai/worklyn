import { useLayoutEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

/**
 * The sign-in page's flow line (D184): one hand-drawn line across the whole page, through the
 * way work goes in Worklyn. It draws itself, each step appearing as the line reaches it; then a
 * light keeps travelling along it, and every step glows as the light passes.
 */

/** Drawn in a 1920×940 frame, like a pen across the page, with a loop at each turn. */
const PATH = [
  'M 64 84',
  'C 84 150 140 204 262 205',
  'C 336 204 352 114 304 114',
  'C 252 116 258 222 306 240',
  'C 420 252 600 236 684 300',
  'C 738 340 742 392 686 394',
  'C 612 398 602 318 702 310',
  'C 832 300 884 346 910 452',
  'C 938 566 904 652 930 732',
  'C 962 806 1052 852 1182 822',
  'C 1246 802 1242 704 1206 712',
  'C 1168 722 1186 806 1236 808',
  'C 1402 812 1506 760 1702 812',
  'C 1832 846 1924 756 1900 690',
  'C 1878 626 1800 640 1770 700',
].join(' ');

/** The steps, placed at the nearest point of the line to where they're aimed. */
const STEPS: { label: string; near: [number, number]; dx: number; dy: number; end?: boolean }[] = [
  { label: 'Decide in chat', near: [200, 204], dx: -8, dy: 26, end: true },
  { label: 'Goal', near: [470, 246], dx: 0, dy: -16 },
  { label: 'Plan', near: [640, 395], dx: -14, dy: 6, end: true },
  { label: 'Agents build', near: [922, 600], dx: -14, dy: 4, end: true },
  { label: 'You review', near: [1206, 712], dx: 0, dy: -16 },
  { label: 'Ship', near: [1770, 700], dx: -12, dy: 4, end: true },
];

const DRAW = 3.4;
const LOOP = 9;

type Placed = {
  label: string;
  x: number;
  y: number;
  at: number;
  dx: number;
  dy: number;
  end?: boolean;
};

export function FlowLine({ className }: { className?: string }) {
  const still = useReducedMotion() ?? false;
  const ref = useRef<SVGPathElement>(null);
  const [steps, setSteps] = useState<Placed[]>([]);

  useLayoutEffect(() => {
    const path = ref.current;
    if (!path) return;
    const total = path.getTotalLength();
    const samples = Array.from({ length: 600 }, (_, i) => {
      const p = path.getPointAtLength((i / 599) * total);
      return { x: p.x, y: p.y, at: i / 599 };
    });
    setSteps(
      STEPS.map((s) => {
        let best = samples[0]!;
        let d = Infinity;
        for (const p of samples) {
          const e = (p.x - s.near[0]) ** 2 + (p.y - s.near[1]) ** 2;
          if (e < d) [d, best] = [e, p];
        }
        return { ...s, ...best };
      }),
    );
  }, []);

  return (
    <svg
      viewBox="0 0 1920 940"
      preserveAspectRatio="xMidYMid slice"
      className={className}
      fill="none"
      aria-hidden
    >
      <defs>
        <filter id="flow-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>

      {/* The line itself, drawn like a pen stroke. */}
      <motion.path
        ref={ref}
        d={PATH}
        className="stroke-foreground/30"
        strokeWidth={1.4}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        initial={still ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: DRAW, ease: 'linear', delay: 0.2 }}
      />

      {/* Once drawn, a light keeps travelling along it: work moving through. */}
      {!still && (
        <g
          style={{
            ['--flow-delay' as string]: `${DRAW + 0.2}s`,
            ['--flow-loop' as string]: `${LOOP}s`,
          }}
        >
          <path
            d={PATH}
            pathLength={1}
            className="flow-comet stroke-ember"
            strokeWidth={6}
            strokeLinecap="round"
            filter="url(#flow-glow)"
            opacity={0.55}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={PATH}
            pathLength={1}
            className="flow-comet stroke-ember"
            strokeWidth={1.8}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      )}

      {steps.map((s) => (
        <motion.g
          key={s.label}
          initial={still ? false : { opacity: 0, scale: 0.4 }}
          animate={{ opacity: 1, scale: 1 }}
          style={{ transformOrigin: `${s.x}px ${s.y}px`, transformBox: 'view-box' }}
          transition={{ delay: 0.2 + s.at * DRAW, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          {!still && (
            <circle
              cx={s.x}
              cy={s.y}
              r={7}
              className="flow-ring stroke-ember"
              strokeWidth={1.5}
              style={{ animationDelay: `${DRAW + 0.2 + s.at * LOOP}s` }}
            />
          )}
          <circle
            cx={s.x}
            cy={s.y}
            r={5}
            className={
              still ? 'fill-background stroke-foreground/60' : 'flow-node stroke-foreground/60'
            }
            strokeWidth={1.4}
            style={still ? undefined : { animationDelay: `${DRAW + 0.2 + s.at * LOOP}s` }}
          />
          <text
            x={s.x + s.dx}
            y={s.y + s.dy}
            textAnchor={s.end ? 'end' : 'middle'}
            dominantBaseline="middle"
            className="fill-muted-foreground text-[13px] font-medium tracking-wide"
          >
            {s.label}
          </text>
        </motion.g>
      ))}
    </svg>
  );
}
