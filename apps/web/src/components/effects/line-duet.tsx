import { motion, useReducedMotion } from 'motion/react';

/**
 * The sign-in drawing (D184): a person and a robot reaching toward each other over a desk, a
 * small code mark lighting up between their hands. Drawn as one continuous line, stroke after
 * stroke, then it breathes: the robot blinks and the spark pulses. Still for reduced motion.
 */

const EASE = [0.65, 0, 0.35, 1] as const;

type Stroke = { d: string; at: number; len?: number; accent?: boolean; width?: number };

const STROKES: Stroke[] = [
  // The desk, first: the ground everything stands on.
  { d: 'M24 244 H336', at: 0, len: 1.1, width: 1.2 },
  // The person, facing right.
  { d: 'M104 66 a27 27 0 1 1 -0.1 0', at: 0.35, len: 1.1 },
  { d: 'M80 82 q16 -30 50 -10', at: 0.7, len: 0.6 },
  { d: 'M96 120 q-2 9 -6 13 q-30 9 -38 44 l-4 67', at: 0.9 },
  { d: 'M114 120 q2 9 8 13 q22 8 28 26', at: 1.1 },
  { d: 'M126 158 q26 8 50 -2 q8 -3 12 3', at: 1.35 },
  { d: 'M118 102 q6 5 12 0', at: 1.55, len: 0.4 },
  // The robot, facing left.
  {
    d: 'M232 66 h40 a14 14 0 0 1 14 14 v30 a14 14 0 0 1 -14 14 h-40 a14 14 0 0 1 -14 -14 v-30 a14 14 0 0 1 14 -14 z',
    at: 0.55,
    len: 1.3,
  },
  { d: 'M252 66 v-14', at: 1.0, len: 0.4 },
  { d: 'M252 44 a4 4 0 1 1 -0.1 0', at: 1.15, len: 0.4, accent: true },
  { d: 'M246 124 v10 M258 124 v10', at: 1.2, len: 0.4 },
  {
    d: 'M224 134 h56 a12 12 0 0 1 12 12 v62 a12 12 0 0 1 -12 12 h-56 a12 12 0 0 1 -12 -12 v-62 a12 12 0 0 1 12 -12 z',
    at: 1.0,
    len: 1.3,
  },
  { d: 'M234 176 h36 M234 188 h24', at: 1.6, len: 0.5, width: 1.2 },
  { d: 'M212 160 q-14 8 -24 0 q-6 -4 -8 2', at: 1.45 },
  { d: 'M222 220 v24 M282 220 v24', at: 1.7, len: 0.4 },
  // What they make together: a code mark between their hands.
  {
    d: 'M168 108 l-9 9 l9 9 M198 108 l9 9 l-9 9 M188 104 l-10 26',
    at: 2.0,
    len: 0.9,
    accent: true,
  },
];

export function LineDuet({ className }: { className?: string }) {
  const still = useReducedMotion() ?? false;
  const done = 2.9;
  return (
    <svg
      viewBox="0 0 360 270"
      className={className}
      width={360}
      height={270}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {STROKES.map((s, i) => (
        <motion.path
          key={i}
          d={s.d}
          className={s.accent ? 'stroke-ember' : 'stroke-foreground/75'}
          strokeWidth={s.width ?? 1.6}
          initial={still ? false : { pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{
            pathLength: { duration: s.len ?? 0.9, delay: s.at, ease: EASE },
            opacity: { duration: 0.01, delay: s.at },
          }}
        />
      ))}

      {/* The robot's eyes: they appear, then blink now and then. */}
      {[240, 264].map((cx) => (
        <motion.circle
          key={cx}
          cx={cx}
          cy={96}
          r={3}
          className="fill-foreground/80"
          style={{ transformOrigin: `${cx}px 96px`, transformBox: 'view-box' }}
          initial={still ? false : { opacity: 0 }}
          animate={still ? { opacity: 1 } : { opacity: 1, scaleY: [1, 1, 0.15, 1] }}
          transition={{
            opacity: { delay: 1.5, duration: 0.3 },
            scaleY: { delay: done, duration: 4, repeat: Infinity, times: [0, 0.9, 0.95, 1] },
          }}
        />
      ))}

      {/* The spark where their hands meet, breathing once the drawing is done. */}
      <motion.g
        style={{ transformOrigin: '182px 160px', transformBox: 'view-box' }}
        initial={still ? false : { opacity: 0, scale: 0.4 }}
        animate={still ? { opacity: 1 } : { opacity: [0, 1, 0.55, 1], scale: [0.4, 1.1, 0.95, 1] }}
        transition={{
          delay: 2.3,
          duration: 2.6,
          repeat: still ? 0 : Infinity,
          repeatDelay: 0.8,
          ease: 'easeInOut',
        }}
      >
        <path
          d="M182 146 v-6 M182 174 v6 M168 160 h-6 M196 160 h6"
          className="stroke-ember"
          strokeWidth={1.6}
        />
        <circle cx={182} cy={160} r={2.6} className="fill-ember" />
      </motion.g>
    </svg>
  );
}
