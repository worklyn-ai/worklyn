import { Crown, Palette, Ruler, Server, ShieldCheck, type LucideIcon } from 'lucide-react';
import { useId, type CSSProperties, type ReactNode } from 'react';
import type { AgentLook, AgentRole, AgentState } from '@worklyn/shared';
import { NEON, PoliceCap, Uniform, Visor } from '@/components/agents/agent-police';
import { isDark, mix } from '@/lib/color';
import { useAgentFor } from '@/lib/agent-directory';
import { cn } from '@/lib/utils';

/** One colour per role: the agent's body, and the quiet glows around it. */
export const ROLE_STYLE: Record<AgentRole, { glow: string; icon: LucideIcon }> = {
  manager: { glow: '#ff7a1a', icon: Crown },
  architect: { glow: '#38bdf8', icon: Ruler },
  backend: { glow: '#34d399', icon: Server },
  frontend: { glow: '#f472b6', icon: Palette },
  qa: { glow: '#facc15', icon: ShieldCheck },
};

/** What an agent's face can show: what it is doing, or that its work was accepted. */
export type AgentMood = AgentState | 'done';

interface AgentAvatarProps {
  role: AgentRole;
  state?: AgentMood;
  size?: number;
  /** The role glyph in the corner, shown when the body does not already say the role. */
  badge?: boolean;
  className?: string;
  /** A custom agent (D73); its look and photo are used. */
  agentId?: string | null;
  /** Override the look/photo (the studio's live preview). */
  look?: AgentLook | null;
  photo?: string | null;
}

/** The eyes and marks: black in both themes, white on a dark colour (set on the drawing). */
const INK = 'currentColor';

interface Design {
  /** The round part, which a uniform covers: its middle (the same both ways) and radius. */
  round: { at: number; r: number };
  /** The body: a circle, cut or joined to tell its job. Filled with the lit colour. */
  body: (fill: string) => ReactNode;
  /** Between the eyes. */
  face: { x: number; y: number };
}

/** Every agent is a circle (D211); one detail each says what it does, also without colour. */
const DESIGNS: Record<AgentRole, Design> = {
  // A small moon rests above it, and circles it while it works (see Orbit).
  manager: {
    round: { at: 32, r: 22 },
    body: (c) => <circle cx="32" cy="32" r="22" fill={c} />,
    face: { x: 32, y: 32 },
  },
  // A hard hat: cap and brim.
  architect: {
    round: { at: 32, r: 23 },
    body: (c) => (
      <g fill={c}>
        <path d="M13 19A23 23 0 0 1 51 19Z" />
        <rect x="7" y="17.5" width="50" height="6.5" rx="3.25" />
        <path d="M9.55 27A23 23 0 1 0 54.45 27Z" />
      </g>
    ),
    face: { x: 32, y: 38 },
  },
  // Two layers, like a server, with its light.
  backend: {
    round: { at: 32, r: 23 },
    body: (c) => (
      <>
        <path d="M11.3 42A23 23 0 1 1 52.7 42Z" fill={c} />
        <path d="M13.65 46A23 23 0 0 0 50.35 46Z" fill={c} />
        <circle cx="41" cy="49.8" r="1.8" fill={INK} />
      </>
    ),
    face: { x: 32, y: 28 },
  },
  // Two colours mixing.
  frontend: {
    round: { at: 32, r: 23 },
    body: (c) => (
      <>
        <circle cx="32" cy="32" r="23" fill={c} />
        <path
          d="M35.11 54.79A23 23 0 0 0 54.79 35.11A14 14 0 0 0 35.11 54.79Z"
          fill="#fff"
          fillOpacity="0.45"
        />
      </>
    ),
    face: { x: 30.5, y: 28.5 },
  },
  // The whole of it is a magnifying glass.
  qa: {
    round: { at: 30, r: 21 },
    body: (c) => (
      <>
        <path d="M44 44L53.5 53.5" stroke={c} strokeWidth="8.5" strokeLinecap="round" />
        <circle cx="30" cy="30" r="21" fill={c} />
      </>
    ),
    face: { x: 30, y: 30 },
  },
};

/** The eyes are typed characters: what the agent does can be read from them alone. */
function Eyes({ mood, x, y, k }: { mood: AgentMood; x: number; y: number; k: number }) {
  const eyes = [x - 6.8, x + 6.8];
  const line = {
    stroke: INK,
    strokeWidth: 3.7 * k,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    fill: 'none',
  } as const;
  switch (mood) {
    case 'thinking': // • • looking around
      return (
        <g className="agent-look" fill={INK}>
          {eyes.map((e) => (
            <circle key={e} cx={e} cy={y} r={2.9 * k} />
          ))}
        </g>
      );
    case 'editing': // | _ a cursor
      return (
        <g {...line}>
          <path d={`M${eyes[0]} ${y - 3.3 * k}v${6.6 * k}`} />
          <path className="agent-caret" d={`M${eyes[1]! - 2.8 * k} ${y + 3.3 * k}h${5.6 * k}`} />
        </g>
      );
    case 'running': // > >
      return (
        <g className="agent-go" {...line}>
          {eyes.map((e) => (
            <path
              key={e}
              d={`M${e - 1.8 * k} ${y - 3.5 * k}l${3.5 * k} ${3.5 * k}l${-3.5 * k} ${3.5 * k}`}
            />
          ))}
        </g>
      );
    case 'waiting_review': // ● ● looking at you
      return (
        <g className="agent-blink" fill={INK}>
          {eyes.map((e) => (
            <circle key={e} cx={e} cy={y} r={3.9 * k} />
          ))}
        </g>
      );
    case 'done': // ^ ^
      return (
        <g {...line}>
          {eyes.map((e) => (
            <path
              key={e}
              d={`M${e - 3 * k} ${y + 1.7 * k}l${3 * k} ${-3.4 * k}l${3 * k} ${3.4 * k}`}
            />
          ))}
        </g>
      );
    case 'failed': // x x
      return (
        <g {...line}>
          {eyes.map((e) => (
            <path
              key={e}
              d={`M${e - 2.4 * k} ${y - 2.4 * k}l${4.8 * k} ${4.8 * k}m0 ${-4.8 * k}l${-4.8 * k} ${4.8 * k}`}
            />
          ))}
        </g>
      );
    default: // ı ı
      return (
        <g className="agent-blink" {...line}>
          {eyes.map((e) => (
            <path key={e} d={`M${e} ${y - 2.5 * k}v${5 * k}`} />
          ))}
        </g>
      );
  }
}

/** The agent's colour as a ball under a light from the upper left. */
function Light({
  id,
  color,
  x,
  y,
  r,
  dark,
}: {
  id: string;
  color: string;
  x: number;
  y: number;
  r: number;
  /** A dark colour gets more light, or it would be lost on a dark page. */
  dark: boolean;
}) {
  return (
    <radialGradient id={id} gradientUnits="userSpaceOnUse" cx={x} cy={y} r={r}>
      <stop offset="0" style={{ stopColor: mix(color, 'white', dark ? 62 : 42) }} />
      <stop offset="0.42" style={{ stopColor: dark ? mix(color, 'white', 16) : color }} />
      <stop offset="1" style={{ stopColor: mix(color, 'black', dark ? 0 : 18) }} />
    </radialGradient>
  );
}

/** Half of the path around a working agent, with its ball while it is on that side. */
function Orbit({
  side,
  color,
  fill,
  r,
}: {
  side: 'back' | 'front';
  color: string;
  fill: string;
  r: number;
}) {
  return (
    <g transform="translate(32 39) rotate(-14)">
      <g className="agent-appear">
        <path
          d={side === 'back' ? 'M-30 0A30 8.5 0 0 1 30 0' : 'M-30 0A30 8.5 0 0 0 30 0'}
          stroke={color}
          strokeWidth="1.6"
          strokeOpacity={side === 'back' ? 0.28 : 0.5}
          strokeLinecap="round"
        />
        <g className={`agent-side-${side}`}>
          <g className="agent-orbit-x">
            <g className="agent-orbit-y">
              <circle r={r} fill={fill} />
            </g>
          </g>
        </g>
      </g>
    </g>
  );
}

/**
 * An agent (D211): a round little body in its colour, lit softly from the upper left, whose
 * typed eyes say what it is doing. While it works a ball circles it, behind and in front, so a
 * busy agent stands out in a long list. Moved by CSS only: many can be on a page.
 */
export function AgentAvatar({
  role,
  state = 'idle',
  size = 64,
  badge = true,
  className,
  agentId,
  look: lookOverride,
  photo: photoOverride,
}: AgentAvatarProps) {
  // Each agent can have its own body, colour or face photo (D73).
  const known = useAgentFor(role, agentId);
  const look = lookOverride !== undefined ? lookOverride : (known?.look ?? null);
  const photo = photoOverride !== undefined ? photoOverride : (known?.photo ?? null);
  const { icon: Icon, glow } = ROLE_STYLE[role];
  const id = useId().replace(/[^\w-]/g, '');
  // Each one blinks in its own time.
  const beat = [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 47, 7) / 10;
  const body = look?.body ?? role;
  const police = look?.outfit === 'police';
  // The cap takes the place of the hard hat, so that body is drawn plain.
  const design = DESIGNS[police && body === 'architect' ? 'manager' : body];
  // Higher under a cap, which leaves room for the uniform.
  const face = police ? { x: design.face.x, y: 27 } : design.face;
  const failed = state === 'failed';
  const working = state === 'thinking' || state === 'editing' || state === 'running';
  const color = failed ? 'var(--destructive)' : (look?.color ?? glow);
  const dark = !failed && !!look && isDark(look.color);
  const lit = `url(#${id}-b)`;
  const ballLit = `url(#${id}-m)`;
  // Small ones get bigger eyes and a bigger ball.
  const small = size < 26;
  const orbit = { color, fill: ballLit, r: small ? 5 : 4 };

  return (
    <div
      className={cn('relative shrink-0', className)}
      style={{ width: size, height: size, '--beat': `-${beat}s` } as CSSProperties}
    >
      <svg
        viewBox="0 0 64 64"
        width={size}
        height={size}
        fill="none"
        aria-hidden
        className="relative overflow-visible"
        style={{ color: dark ? '#fff' : '#141414' }}
      >
        <defs>
          <Light id={`${id}-b`} color={color} x={23} y={17} r={43} dark={dark} />
          <Light id={`${id}-m`} color={color} x={-1.4} y={-1.6} r={6} dark={dark} />
          {police && !photo && (
            <clipPath id={`${id}-u`}>
              <circle cx={design.round.at} cy={design.round.at} r={design.round.r} />
            </clipPath>
          )}
          {photo && (
            <clipPath id={`${id}-c`}>
              <circle cx="32" cy="32" r="22" />
            </clipPath>
          )}
          {/* Light from the upper left, shade around the lower right: a photo or cloth on a ball. */}
          {(photo || police) && (
            <radialGradient id={`${id}-g`} gradientUnits="userSpaceOnUse" cx="23" cy="17" r="42">
              <stop stopColor="#fff" stopOpacity="0.42" />
              <stop offset="0.36" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.62" stopOpacity="0" />
              <stop offset="1" stopOpacity="0.5" />
            </radialGradient>
          )}
          {police && (
            <linearGradient id={`${id}-k`} x1="0" y1="0" x2="1" y2="1">
              <stop stopColor="#3b4d78" />
              <stop offset="1" stopColor="#131c33" />
            </linearGradient>
          )}
          <radialGradient id={`${id}-s`}>
            <stop stopOpacity="0.26" />
            <stop offset="1" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* It stands on something, where there is room to see it. */}
        {size >= 40 && (
          <ellipse
            className={working ? 'agent-shadow' : undefined}
            cx="32"
            cy="59.5"
            rx="17"
            ry="3.4"
            fill={`url(#${id}-s)`}
          />
        )}
        {working && <Orbit side="back" {...orbit} />}
        <g
          key={state}
          className={`agent-${failed ? 'failed' : state === 'done' ? 'done' : working ? 'working' : 'still'}`}
        >
          {/* A little smaller under a cap, so the cap fits. */}
          <g transform={police ? 'translate(3.2 6.4) scale(0.9)' : undefined}>
            {photo ? (
              <>
                <circle cx="32" cy="32" r="24" fill={lit} />
                <image
                  href={photo}
                  x="10"
                  y="10"
                  width="44"
                  height="44"
                  preserveAspectRatio="xMidYMid slice"
                  clipPath={`url(#${id}-c)`}
                  style={failed ? { filter: 'grayscale(1)' } : undefined}
                />
                <circle cx="32" cy="32" r="22" fill={`url(#${id}-g)`} />
              </>
            ) : (
              <>
                {body === 'manager' && !working && !police && (
                  <g transform="translate(32 3.8)">
                    <g className="agent-float">
                      <circle r="3.8" fill={ballLit} />
                    </g>
                  </g>
                )}
                {design.body(lit)}
                {police && <Uniform id={id} color={color} {...face} small={small} body={body} />}
                {police && <Visor {...face} alert={failed} />}
                {/* With nothing to do it looks around; the body follows a little, like a head turning. */}
                <g
                  className={state === 'idle' ? 'agent-gaze' : undefined}
                  style={police ? { color: failed ? '#f87171' : NEON } : undefined}
                >
                  <g className="agent-appear">
                    <Eyes mood={state} {...face} k={small ? 1.25 : 1} />
                  </g>
                </g>
              </>
            )}
            {police && (
              <PoliceCap
                id={id}
                x={photo ? 32 : face.x}
                y={photo ? -1 : -4.5}
                small={small}
                working={working}
                chief={!photo && body === 'manager'}
              />
            )}
          </g>
        </g>
        {working && <Orbit side="front" {...orbit} />}
        {state === 'waiting_review' && (
          <circle
            className="agent-beat"
            cx="52"
            cy="12"
            r="6"
            fill="var(--ember)"
            stroke="var(--card)"
            strokeWidth="3"
          />
        )}
      </svg>

      {/* Role glyph: a line icon on a small circle, where it can be read. */}
      {badge && size >= 48 && (photo || body !== role) && (
        <span
          className="absolute -right-0.5 -bottom-0.5 flex items-center justify-center rounded-full bg-background text-muted-foreground"
          style={{ padding: size * 0.05, boxShadow: 'inset 0 0 0 1px var(--border)' }}
        >
          <Icon style={{ width: size * 0.17, height: size * 0.17 }} strokeWidth={1.75} />
        </span>
      )}
    </div>
  );
}
