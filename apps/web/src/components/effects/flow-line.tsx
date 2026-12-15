import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';

/**
 * The sign-in intro (D184): one calm line, drawn once like a pen signature across the page,
 * through the way work goes in Worklyn, ending at Ship. A glowing pen tip leads it and each
 * step appears as the tip reaches it; then everything rests. One eased timeline drives it all,
 * frame by frame, so the stroke, the tip and the steps never drift apart.
 */

/** A single wave in a 1920×940 frame: in from the left, under the brand, out to Ship. */
const PATH =
  'M -40 770 C 160 770 270 702 430 702 C 600 702 680 640 840 640 C 1000 640 1050 734 1210 734 C 1390 734 1490 664 1640 642 C 1730 630 1790 606 1826 574';

const STEPS: { label: string; near: [number, number]; above?: boolean }[] = [
  { label: 'Decide in chat', near: [190, 752] },
  { label: 'Goal', near: [430, 702], above: true },
  { label: 'Plan', near: [640, 688] },
  { label: 'Agents build', near: [840, 640], above: true },
  { label: 'You review', near: [1210, 734] },
  { label: 'Ship', near: [1826, 574], above: true },
];

const DURATION = 4200;
const START = 350;
/** Slow in, glide, slow out: a pen settling at the end. */
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export function FlowLine({ className }: { className?: string }) {
  const still = useReducedMotion() ?? false;
  const line = useRef<SVGPathElement>(null);
  const tip = useRef<SVGGElement>(null);
  const steps = useRef<(SVGGElement | null)[]>([]);

  useEffect(() => {
    const path = line.current;
    const pen = tip.current;
    if (!path || !pen) return;
    const total = path.getTotalLength();

    // Where each step sits on the line, as a share of its length.
    const samples = Array.from({ length: 500 }, (_, i) => {
      const p = path.getPointAtLength((i / 499) * total);
      return { x: p.x, y: p.y, at: i / 499 };
    });
    const placed = STEPS.map((s) =>
      samples.reduce((best, p) =>
        (p.x - s.near[0]) ** 2 + (p.y - s.near[1]) ** 2 <
        (best.x - s.near[0]) ** 2 + (best.y - s.near[1]) ** 2
          ? p
          : best,
      ),
    );
    placed.forEach((p, i) => {
      steps.current[i]?.setAttribute('transform', `translate(${p.x} ${p.y})`);
    });

    const show = (i: number) => steps.current[i]?.classList.add('flow-step-on');
    if (still) {
      path.style.strokeDashoffset = '0';
      placed.forEach((_, i) => show(i));
      pen.style.opacity = '0';
      return;
    }

    let frame = 0;
    let begin = 0;
    const tick = (now: number) => {
      begin ||= now;
      const t = Math.min(1, Math.max(0, (now - begin - START) / DURATION));
      const k = ease(t);
      path.style.strokeDashoffset = String(1 - k);
      const p = path.getPointAtLength(k * total);
      pen.setAttribute('transform', `translate(${p.x} ${p.y})`);
      pen.style.opacity = t <= 0 ? '0' : t < 1 ? '1' : '0';
      placed.forEach((s, i) => {
        if (k >= s.at - 0.004) show(i);
      });
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [still]);

  return (
    <svg
      viewBox="0 0 1920 940"
      preserveAspectRatio="xMidYMid slice"
      className={className}
      fill="none"
      aria-hidden
    >
      <defs>
        <linearGradient id="flow-ink" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="currentColor" stopOpacity="0" />
          <stop offset="0.12" stopColor="currentColor" stopOpacity="0.35" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0.55" />
        </linearGradient>
        <radialGradient id="flow-tip">
          <stop offset="0" stopColor="var(--ember)" stopOpacity="0.55" />
          <stop offset="1" stopColor="var(--ember)" stopOpacity="0" />
        </radialGradient>
      </defs>

      <g className="text-foreground">
        <path
          ref={line}
          d={PATH}
          pathLength={1}
          stroke="url(#flow-ink)"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeDasharray="1 1"
          style={{ strokeDashoffset: 1 }}
        />
      </g>

      {STEPS.map((s, i) => {
        const last = i === STEPS.length - 1;
        return (
          <g
            key={s.label}
            ref={(el) => {
              steps.current[i] = el;
            }}
          >
            <g className="flow-step">
              {last && <circle r={16} fill="url(#flow-tip)" className="flow-ship-glow" />}
              <circle
                r={last ? 5 : 4}
                className={last ? 'fill-ember' : 'fill-background stroke-foreground/55'}
                strokeWidth={1.4}
              />
              <text
                y={s.above ? -18 : 22}
                textAnchor={last ? 'end' : 'middle'}
                dx={last ? 6 : 0}
                dominantBaseline="middle"
                className={
                  last
                    ? 'fill-foreground text-[13px] font-medium'
                    : 'fill-muted-foreground text-[13px]'
                }
              >
                {s.label}
              </text>
            </g>
          </g>
        );
      })}

      {/* The pen tip, leading the stroke. */}
      <g ref={tip} style={{ opacity: 0 }}>
        <circle r={14} fill="url(#flow-tip)" />
        <circle r={3} className="fill-ember" />
      </g>
    </svg>
  );
}
