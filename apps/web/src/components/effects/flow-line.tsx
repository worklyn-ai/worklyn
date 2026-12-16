import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';

/**
 * The sign-in intro (D184, D189): one line written across the page with a broad-nib pen, thick
 * and thin as it turns, with five loops on the way. Inside each loop, once the pen has closed
 * it, a word of Worklyn's flow appears: Chat, Plan, Agents, Review, Ship. The line leaves at the
 * top right, holds for a moment, then fades, and the page is left clean. It plays once.
 */

type Pt = [number, number];

/** Points on an oval, from one angle to another (degrees, y down), for one loop of the pen. */
function loop(cx: number, cy: number, rx: number, ry: number, from: number, to: number): Pt[] {
  const steps = 9;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });
}

/** A loop and the word written inside it. */
interface Stop {
  word: string;
  at: Pt;
  points: Pt[];
}
const STOPS: Stop[] = [
  { word: 'Chat', at: [612, 722], points: loop(612, 722, 40, 44, 62, -240) },
  { word: 'Plan', at: [1054, 518], points: loop(1054, 518, 46, 40, 128, -204) },
  { word: 'Agents', at: [1128, 136], points: loop(1128, 136, 48, 44, 24, -262) },
  { word: 'Review', at: [1402, 132], points: loop(1402, 132, 48, 42, 70, -240) },
  { word: 'Ship', at: [1692, 128], points: loop(1692, 128, 42, 44, 70, -238) },
];

/** In a 1920×940 frame, after the hand-drawn sketch: in from the bottom left, out at the top right. */
const ROUTE: (Pt | Stop)[] = [
  [26, 862],
  [64, 800],
  [126, 748],
  [214, 726],
  [334, 734],
  [462, 756],
  [548, 772],
  STOPS[0]!,
  [690, 772],
  [784, 770],
  [858, 750],
  [912, 696],
  [962, 616],
  [996, 556],
  STOPS[1]!,
  [1006, 452],
  [1020, 386],
  [1050, 326],
  [1102, 270],
  [1150, 226],
  [1176, 184],
  STOPS[2]!,
  [1196, 182],
  [1284, 181],
  STOPS[3]!,
  [1474, 180],
  [1562, 179],
  [1640, 178],
  STOPS[4]!,
  [1744, 160],
  [1786, 112],
  [1822, 62],
  [1880, 22],
];

/** Pen shape: the nib's slant, and its thinnest and widest marks. */
const NIB = (-38 * Math.PI) / 180;
const THIN = 1.2;
const WIDE = 10.5;

const DRAW = 7200;
const START = 450;
/** How long the finished line stays before it fades. */
const HOLD = 2800;
/** A soft start and a soft landing, with no rush in between. */
const ease = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;

interface Stroke {
  /** Centre, left edge and right edge of the line, evenly spaced along it. */
  mid: Pt[];
  left: Pt[];
  right: Pt[];
  /** Where along the line (0–1) each loop closes. */
  closes: number[];
}

/** The pen's path, as a smooth curve through every point (centripetal Catmull–Rom). */
function buildStroke(): Stroke {
  const pts: Pt[] = [];
  const stopEnds: number[] = [];
  for (const part of ROUTE) {
    if (Array.isArray(part)) pts.push(part);
    else {
      pts.push(...part.points);
      stopEnds.push(pts.length - 1);
    }
  }

  // A dense curve through the points, with the index where each point is reached.
  const dense: Pt[] = [pts[0]!];
  const reached: number[] = [0];
  const at = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))]!;
  for (let i = 0; i < pts.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const knot = (a: Pt, b: Pt) => Math.max(1e-3, Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5);
    const t1 = knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    for (let s = 1; s <= 16; s++) {
      const t = t1 + ((t2 - t1) * s) / 16;
      const mix = (a: Pt, b: Pt, ta: number, tb: number): Pt => {
        const u = (tb - t) / (tb - ta);
        return [a[0] * u + b[0] * (1 - u), a[1] * u + b[1] * (1 - u)];
      };
      const a1 = mix(p0, p1, 0, t1);
      const a2 = mix(p1, p2, t1, t2);
      const a3 = mix(p2, p3, t2, t3);
      const b1 = mix(a1, a2, 0, t2);
      const b2 = mix(a2, a3, t1, t3);
      dense.push(mix(b1, b2, t1, t2));
    }
    reached.push(dense.length - 1);
  }

  // Lengths along it, then evenly spaced samples, so the pen moves at an even pace.
  const len: number[] = [0];
  for (let i = 1; i < dense.length; i++) {
    len.push(
      len[i - 1]! + Math.hypot(dense[i]![0] - dense[i - 1]![0], dense[i]![1] - dense[i - 1]![1]),
    );
  }
  const total = len[len.length - 1]!;
  const count = Math.round(total / 3);
  const mid: Pt[] = [];
  let j = 0;
  for (let k = 0; k <= count; k++) {
    const want = (total * k) / count;
    while (j < len.length - 2 && len[j + 1]! < want) j++;
    const span = len[j + 1]! - len[j]! || 1;
    const u = (want - len[j]!) / span;
    mid.push([
      dense[j]![0] + (dense[j + 1]![0] - dense[j]![0]) * u,
      dense[j]![1] + (dense[j + 1]![1] - dense[j]![1]) * u,
    ]);
  }

  // Width like a broad nib: thin moving along its slant, wide across it; tapered at both ends.
  const left: Pt[] = [];
  const right: Pt[] = [];
  mid.forEach((p, k) => {
    const a = mid[Math.max(0, k - 1)]!;
    const b = mid[Math.min(mid.length - 1, k + 1)]!;
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const f = k / count;
    const taper = Math.min(1, f / 0.05) * Math.min(1, (1 - f) / 0.08);
    const half =
      ((THIN + (WIDE - THIN) * Math.abs(Math.sin(angle - NIB))) * (0.35 + 0.65 * taper)) / 2;
    const nx = -Math.sin(angle) * half;
    const ny = Math.cos(angle) * half;
    left.push([p[0] + nx, p[1] + ny]);
    right.push([p[0] - nx, p[1] - ny]);
  });

  return { mid, left, right, closes: stopEnds.map((i) => len[reached[i]!]! / total) };
}

const STROKE = buildStroke();

/** The ink so far: the outline from the start to `upTo` samples along the line. */
function inkUpTo(upTo: number): string {
  if (upTo < 1) return '';
  const r = (p: Pt) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  const out = [`M${r(STROKE.left[0]!)}`];
  for (let k = 1; k <= upTo; k++) out.push(`L${r(STROKE.left[k]!)}`);
  for (let k = upTo; k >= 0; k--) out.push(`L${r(STROKE.right[k]!)}`);
  return `${out.join('')}Z`;
}

export function FlowLine({ className }: { className?: string }) {
  const still = useReducedMotion() ?? false;
  const root = useRef<SVGSVGElement>(null);
  const ink = useRef<SVGPathElement>(null);
  const tip = useRef<SVGCircleElement>(null);
  const words = useRef<(SVGTextElement | null)[]>([]);

  useEffect(() => {
    const svg = root.current;
    const path = ink.current;
    const pen = tip.current;
    if (!svg || !path || !pen) return;
    // Reduced motion: nothing to watch, so nothing is shown.
    if (still) {
      svg.style.display = 'none';
      return;
    }

    const last = STROKE.mid.length - 1;
    let frame = 0;
    let begin = 0;
    const timers: number[] = [];
    const tick = (now: number) => {
      begin ||= now;
      const t = Math.min(1, Math.max(0, (now - begin - START) / DRAW));
      const done = ease(t);
      const k = Math.round(done * last);
      path.setAttribute('d', inkUpTo(k));
      const p = STROKE.mid[k]!;
      pen.setAttribute('cx', p[0].toFixed(1));
      pen.setAttribute('cy', p[1].toFixed(1));
      pen.style.opacity = t > 0 && t < 1 ? '1' : '0';
      STROKE.closes.forEach((at, i) => {
        if (done >= at) words.current[i]?.classList.add('flow-word-in');
      });
      if (t < 1) {
        frame = requestAnimationFrame(tick);
        return;
      }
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
      aria-hidden
    >
      <path ref={ink} className="flow-ink fill-foreground/[0.2]" fillRule="nonzero" />
      <circle ref={tip} r={4.2} className="flow-tip fill-ember" style={{ opacity: 0 }} />
      {STOPS.map((s, i) => (
        <text
          key={s.word}
          ref={(el) => {
            words.current[i] = el;
          }}
          x={s.at[0]}
          y={s.at[1]}
          textAnchor="middle"
          dominantBaseline="central"
          className="flow-word fill-foreground/55 text-[15px] font-medium tracking-tight"
        >
          {s.word}
        </text>
      ))}
    </svg>
  );
}
