import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/*
 * The welcome film's scenes (D191): line art in a 480×270 frame that draws itself like a pen,
 * with the logo's ember for what matters. Each element starts at its own moment (seconds into
 * the scene), so a scene reads as one drawing being made, not a slide.
 */

const at = (t: number, dur?: number) =>
  ({ '--d': `${t}s`, ...(dur !== undefined && { '--dur': `${dur}s` }) }) as CSSProperties;

/** A line that draws itself. */
function Ink({
  d,
  t,
  dur,
  ember,
  w = 2,
}: {
  d: string;
  t: number;
  dur?: number;
  ember?: boolean;
  w?: number;
}) {
  return (
    <path
      d={d}
      pathLength={1}
      strokeWidth={w}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
      style={at(t, dur)}
      className={cn('film-draw', ember ? 'stroke-ember' : 'stroke-foreground/75')}
    />
  );
}

/** Something that pops in once drawn. */
function Pop({ t, children }: { t: number; children: ReactNode }) {
  return (
    <g className="film-pop" style={at(t)}>
      {children}
    </g>
  );
}

/** A rounded rectangle as one path, so it can be drawn. */
const rr = (x: number, y: number, w: number, h: number, r: number) =>
  `M ${x + r} ${y} H ${x + w - r} Q ${x + w} ${y} ${x + w} ${y + r} V ${y + h - r} Q ${x + w} ${y + h} ${x + w - r} ${y + h} H ${x + r} Q ${x} ${y + h} ${x} ${y + h - r} V ${y + r} Q ${x} ${y} ${x + r} ${y} Z`;

const circle = (cx: number, cy: number, r: number) =>
  `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${r * 2} 0 a ${r} ${r} 0 1 0 ${-r * 2} 0`;

/** 1. You say what you want; the AI answers with options, the recommended one first. */
function Chat() {
  return (
    <g>
      <Ink d={circle(96, 132, 18)} t={0} />
      <Ink d="M 56 214 C 56 180 70 164 96 164 C 122 164 136 180 136 214" t={0.3} />
      <Ink d={rr(150, 50, 230, 62, 14)} t={0.7} dur={1} />
      <Ink d="M 172 112 L 160 130 L 192 112" t={1.4} dur={0.4} />
      <Ink d="M 170 74 H 336" t={1.6} dur={0.6} />
      <Ink d="M 170 92 H 286" t={1.8} dur={0.5} />
      <Pop t={2.3}>
        {[0, 1, 2].map((i) => (
          <circle
            key={i}
            cx={232 + i * 10}
            cy={140}
            r={2.6}
            className="film-blink fill-foreground/50"
            style={at(i * 0.15)}
          />
        ))}
      </Pop>
      <Ink d={rr(214, 154, 210, 80, 14)} t={2.7} dur={1} />
      <Ink d="M 234 176 H 360" t={3.3} dur={0.5} />
      <Ink d={rr(234, 194, 78, 26, 13)} t={3.6} dur={0.6} ember w={2.4} />
      <Ink d={rr(322, 194, 86, 26, 13)} t={3.8} dur={0.6} />
      <Pop t={4.3}>
        <circle cx={250} cy={207} r={4} className="fill-ember" />
      </Pop>
    </g>
  );
}

/** 2. A goal becomes a plan; its steps tick off, and nothing starts until you approve. */
function Plan() {
  const rows = [0, 1, 2, 3];
  return (
    <g>
      <Ink d={rr(140, 26, 190, 214, 12)} t={0} dur={1.2} />
      <Ink d="M 162 56 H 256" t={0.9} w={3} dur={0.5} />
      {rows.map((i) => {
        const y = 92 + i * 34;
        return (
          <g key={i}>
            <Ink d={rr(162, y - 9, 18, 18, 5)} t={1.2 + i * 0.25} dur={0.5} />
            <Ink d={`M 194 ${y} H ${304 - (i % 2) * 34}`} t={1.3 + i * 0.25} dur={0.5} />
            <Ink
              d={`M 166 ${y} L 170 ${y + 5} L 177 ${y - 5}`}
              t={2.5 + i * 0.3}
              dur={0.35}
              ember
              w={2.6}
            />
          </g>
        );
      })}
      <Pop t={4.0}>
        <g transform="rotate(-8 372 200)">
          <rect x={318} y={184} width={110} height={34} rx={17} className="fill-ember" />
          <path
            d="M 336 201 L 342 207 L 352 195"
            className="fill-none stroke-background"
            strokeWidth={2.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 362 196 H 412 M 362 206 H 398"
            className="fill-none stroke-background/80"
            strokeWidth={2.4}
            strokeLinecap="round"
          />
        </g>
      </Pop>
    </g>
  );
}

const BRANCHES = [
  'M 240 70 C 240 112 120 104 120 146',
  'M 240 70 V 146',
  'M 240 70 C 240 112 360 104 360 146',
];

/** 3. Agents take the plan's tasks, each on its own branch and its own machine. */
function Agents() {
  return (
    <g>
      <Ink d={circle(240, 52, 16)} t={0} ember w={2.4} />
      <Pop t={0.6}>
        <circle cx={240} cy={52} r={5} className="fill-ember" />
      </Pop>
      {BRANCHES.map((d, i) => (
        <Ink key={i} d={d} t={0.7 + i * 0.15} dur={0.9} />
      ))}
      {[120, 240, 360].map((x, i) => (
        <g key={x}>
          <Ink d={rr(x - 22, 150, 44, 36, 9)} t={1.6 + i * 0.25} dur={0.7} />
          <Ink d={`M ${x} 150 V 140`} t={2.0 + i * 0.25} dur={0.3} />
          <Pop t={2.2 + i * 0.25}>
            <circle cx={x} cy={137} r={3.2} className="fill-ember" />
            <circle
              cx={x - 8}
              cy={167}
              r={2.6}
              className="film-blink fill-foreground/80"
              style={at(1 + i * 0.4)}
            />
            <circle
              cx={x + 8}
              cy={167}
              r={2.6}
              className="film-blink fill-foreground/80"
              style={at(1 + i * 0.4)}
            />
          </Pop>
          <Ink d={`M ${x - 36} 222 H ${x + 36}`} t={2.4 + i * 0.2} dur={0.5} />
          <Ink
            d={`M ${x - 16} 222 L ${x - 12} 200 H ${x + 12} L ${x + 16} 222`}
            t={2.6 + i * 0.2}
            dur={0.6}
          />
        </g>
      ))}
      {/* Work flowing down each branch. */}
      {BRANCHES.map((d, i) => (
        <Pop key={`s${i}`} t={3.2 + i * 0.2}>
          <circle r={3.4} className="fill-ember">
            <animateMotion dur="1.4s" repeatCount="indefinite" path={d} begin={`${i * 0.35}s`} />
          </circle>
        </Pop>
      ))}
    </g>
  );
}

/** 4. You review the result: what changed, line by line, then accept it. */
function Review() {
  const lines = [
    { add: false, w: 150 },
    { add: true, w: 186 },
    { add: true, w: 120 },
    { add: false, w: 168 },
    { add: true, w: 140 },
  ];
  return (
    <g>
      <Ink d={rr(90, 30, 300, 186, 12)} t={0} dur={1.2} />
      <Ink d="M 90 58 H 390" t={0.9} dur={0.6} />
      <Pop t={1.0}>
        {[0, 1, 2].map((i) => (
          <circle key={i} cx={106 + i * 12} cy={44} r={3.4} className="fill-foreground/30" />
        ))}
      </Pop>
      {lines.map((l, i) => {
        const y = 82 + i * 24;
        return (
          <g key={i}>
            <Ink
              d={l.add ? `M 106 ${y} H 116 M 111 ${y - 5} V ${y + 5}` : `M 106 ${y} H 116`}
              t={1.3 + i * 0.2}
              dur={0.3}
              ember={l.add}
            />
            <Ink d={`M 128 ${y} H ${128 + l.w}`} t={1.4 + i * 0.2} dur={0.5} />
          </g>
        );
      })}
      <Ink d={circle(338, 166, 28)} t={2.6} dur={0.8} w={2.4} />
      <Ink d="M 358 186 L 384 212" t={3.1} dur={0.4} w={3.4} />
      <Ink d="M 324 166 L 334 176 L 352 156" t={3.5} dur={0.5} ember w={3.2} />
    </g>
  );
}

/** The Worklyn mark: five tiles in a W, the middle one ember. */
const TILES = [0, 1, 2, 3, 4].map((i) => ({ x: 356 + i * 15, y: 128 + (i % 2) * 15 }));

/** 5. Accepted work comes together, and ships when you say so. */
function Ship() {
  return (
    <g>
      <Ink d="M 30 80 C 130 80 160 135 250 135" t={0} dur={1.2} />
      <Ink d="M 30 135 H 250" t={0.2} dur={1.2} />
      <Ink d="M 30 190 C 130 190 160 135 250 135" t={0.4} dur={1.2} />
      <Pop t={1.0}>
        {[
          [70, 80],
          [70, 135],
          [70, 190],
          [130, 88],
          [130, 135],
          [130, 182],
        ].map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={4.5}
            className="fill-background stroke-foreground/75"
            strokeWidth={2}
          />
        ))}
      </Pop>
      <Ink d="M 250 135 H 336" t={1.6} dur={0.7} ember w={3.4} />
      {TILES.map((t, i) => (
        <Pop key={i} t={2.3 + i * 0.14}>
          <rect
            x={t.x - 7}
            y={t.y - 7}
            width={14}
            height={14}
            rx={3.5}
            transform={`rotate(45 ${t.x} ${t.y})`}
            className={i === 2 ? 'fill-ember' : 'fill-foreground'}
          />
        </Pop>
      ))}
      <Ink d={circle(386, 135, 58)} t={3.2} dur={1.2} ember w={1.4} />
    </g>
  );
}

export const SCENES = [
  {
    word: 'Chat',
    title: 'Start with a chat',
    text: 'Say what you want built. The AI asks what it needs, with options to click.',
    Art: Chat,
  },
  {
    word: 'Plan',
    title: 'Agree on a plan',
    text: 'The Manager turns your goal into steps. Nothing starts until you approve.',
    Art: Plan,
  },
  {
    word: 'Agents',
    title: 'Agents build it',
    text: 'Each task runs on its own branch, on your own machines. Watch them work live.',
    Art: Agents,
  },
  {
    word: 'Review',
    title: 'You review',
    text: 'See exactly what changed, try it, then accept or send it back.',
    Art: Review,
  },
  {
    word: 'Ship',
    title: 'Ship when you say so',
    text: 'Accepted work comes together, and reaches your main branch only with your yes.',
    Art: Ship,
  },
];
