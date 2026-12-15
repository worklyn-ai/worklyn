import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';

/**
 * The sign-in intro (D184), made of the logo: a pen draws the Worklyn "W" across the page, and
 * at each corner one of the mark's tiles lands, one per step of the way work goes. When the pen
 * is done the line fades away, and after a moment the tiles leave one by one, left to right,
 * like work handed down the team. It plays once and leaves the page clean.
 */

/** The W's corners in a 1920×940 frame, flatter than the mark, under the brand and the form, clear of the divider. */
const CORNERS = [
  { x: 190, y: 650, label: 'Decide in chat' },
  { x: 545, y: 735, label: 'Plan' },
  { x: 900, y: 650, label: 'Agents build', ember: true },
  { x: 1345, y: 735, label: 'You review' },
  { x: 1790, y: 650, label: 'Ship' },
];
const PATH = `M ${CORNERS.map((c) => `${c.x} ${c.y}`).join(' L ')}`;

/** Where each corner falls along the line, as a share of its length. */
const AT = (() => {
  const lengths = CORNERS.slice(1).map((c, i) =>
    Math.hypot(c.x - CORNERS[i]!.x, c.y - CORNERS[i]!.y),
  );
  const total = lengths.reduce((a, b) => a + b, 0);
  let run = 0;
  return [0, ...lengths.map((l) => (run += l) / total)];
})();

const DURATION = 6000;
const START = 600;
/** How long the finished W stays before the tiles leave. */
const HOLD = 1400;
const SIDE = 26;
/** A soft start and a soft landing, with no rush in between. */
const ease = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;

export function FlowLine({ className }: { className?: string }) {
  const still = useReducedMotion() ?? false;
  const line = useRef<SVGPathElement>(null);
  const tip = useRef<SVGGElement>(null);
  const root = useRef<SVGSVGElement>(null);
  const tiles = useRef<(SVGGElement | null)[]>([]);

  useEffect(() => {
    const path = line.current;
    const pen = tip.current;
    const svg = root.current;
    if (!path || !pen || !svg) return;
    const total = path.getTotalLength();
    const land = (i: number) => tiles.current[i]?.classList.add('flow-tile-on');

    // Reduced motion: nothing to watch, so nothing is shown.
    if (still) {
      svg.style.display = 'none';
      return;
    }

    let frame = 0;
    let begin = 0;
    let leave = 0;
    const tick = (now: number) => {
      begin ||= now;
      const t = Math.min(1, Math.max(0, (now - begin - START) / DURATION));
      const k = ease(t);
      path.style.strokeDashoffset = String(1 - k);
      const p = path.getPointAtLength(k * total);
      pen.setAttribute('transform', `translate(${p.x} ${p.y})`);
      pen.style.opacity = t > 0 && t < 0.985 ? '1' : '0';
      AT.forEach((at, i) => {
        if (t > 0 && k >= at - 0.003) land(i);
      });
      if (t < 1) {
        frame = requestAnimationFrame(tick);
      } else {
        // Done: the line goes, then the tiles leave one by one.
        svg.classList.add('flow-done');
        leave = window.setTimeout(() => svg.classList.add('flow-gone'), HOLD);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(leave);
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
      <defs>
        <radialGradient id="flow-tip">
          <stop offset="0" stopColor="var(--ember)" stopOpacity="0.6" />
          <stop offset="1" stopColor="var(--ember)" stopOpacity="0" />
        </radialGradient>
      </defs>

      <path
        ref={line}
        d={PATH}
        pathLength={1}
        className="flow-ink stroke-foreground/40"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="1 1"
        style={{ strokeDashoffset: 1 }}
      />

      {CORNERS.map((c, i) => (
        <g
          key={c.label}
          transform={`translate(${c.x} ${c.y})`}
          ref={(el) => {
            tiles.current[i] = el;
          }}
        >
          <g className="flow-tile" style={{ ['--i' as string]: i }}>
            <rect
              x={-SIDE / 2}
              y={-SIDE / 2}
              width={SIDE}
              height={SIDE}
              rx={6}
              transform="rotate(45)"
              className={c.ember ? 'fill-ember' : 'fill-foreground/85'}
            />
          </g>
          <text
            y={-34}
            textAnchor="middle"
            style={{ ['--i' as string]: i }}
            className="flow-label fill-muted-foreground text-[13px] font-medium"
          >
            {c.label}
          </text>
        </g>
      ))}

      {/* The pen tip, leading the stroke. */}
      <g ref={tip} className="flow-tip" style={{ opacity: 0 }}>
        <circle r={16} fill="url(#flow-tip)" />
        <circle r={3} className="fill-ember" />
      </g>
    </svg>
  );
}
