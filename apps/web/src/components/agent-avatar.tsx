import { AnimatePresence, motion } from 'motion/react';
import { Crown, Palette, Ruler, Server, ShieldCheck, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AgentLook, AgentRole, AgentState } from '@worklyn/shared';
import { useAgentFor } from '@/lib/agent-directory';
import { cn } from '@/lib/utils';

/** One accent color per role: head tint, signal lights, eyes and live glows. */
export const ROLE_STYLE: Record<AgentRole, { glow: string; icon: LucideIcon }> = {
  manager: { glow: '#a78bfa', icon: Crown },
  architect: { glow: '#38bdf8', icon: Ruler },
  backend: { glow: '#34d399', icon: Server },
  frontend: { glow: '#fb923c', icon: Palette },
  qa: { glow: '#facc15', icon: ShieldCheck },
};

interface AgentAvatarProps {
  role: AgentRole;
  state?: AgentState;
  size?: number;
  /** Show the small role glyph in the corner. */
  badge?: boolean;
  className?: string;
  /** A custom agent (D73); its look and photo are used. */
  agentId?: string | null;
  /** Override the look/photo (the studio's live preview). */
  look?: AgentLook | null;
  photo?: string | null;
}

// Scale/rotate SVG parts around their own centre.
const own = { transformBox: 'fill-box', transformOrigin: 'center' } as const;
const SW = 2.4;

interface Point {
  cx: number;
  cy: number;
}

/** Each role is a different robot (D54): its own head, props, eyes and signal lights. */
interface Design {
  /** Head outline (gets the role tint). */
  head: (p: { stroke: string; tint: string }) => ReactNode;
  /** Static role props drawn in stroke color (hat, crown, glasses, antennas…). */
  props: (p: { stroke: string; accent: string }) => ReactNode;
  /** Signal lights that pulse while thinking / emit rings while running. */
  lights: (Point & { r: number })[];
  eyes: Point[];
  eyeShape: 'round' | 'square';
  /** Resting mouth path. */
  mouth: string;
  /** Path that "types" while editing. */
  typing: string;
}

const DESIGNS: Record<AgentRole, Design> = {
  manager: {
    head: ({ stroke, tint }) => (
      <circle
        cx="32"
        cy="31"
        r="15.5"
        stroke={stroke}
        strokeWidth={SW}
        fill={tint}
        fillOpacity={0.12}
      />
    ),
    props: ({ stroke }) => (
      <>
        {/* Crown */}
        <path
          d="M23 16.5 24.5 9 29 13 32 7.5 35 13 39.5 9 41 16.5"
          stroke={stroke}
          strokeWidth={SW}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {/* Headset: ear cup + mic */}
        <circle cx="15.5" cy="31" r="2.6" stroke={stroke} strokeWidth={SW} />
        <path
          d="M16 33.8C16.5 39.5 20 41.5 24.5 41.5"
          stroke={stroke}
          strokeWidth={SW * 0.8}
          strokeLinecap="round"
        />
        <circle cx="25.5" cy="41.5" r="1.3" fill={stroke} />
        {/* Visor */}
        <rect
          x="21.5"
          y="24"
          width="21"
          height="12"
          rx="6"
          stroke={stroke}
          strokeWidth={SW * 0.8}
        />
      </>
    ),
    lights: [{ cx: 32, cy: 7.5, r: 1.9 }],
    eyes: [
      { cx: 27.5, cy: 30 },
      { cx: 36.5, cy: 30 },
    ],
    eyeShape: 'round',
    mouth: 'M29.5 40.5H35.5',
    typing: 'M28 40.5H37',
  },
  architect: {
    head: ({ stroke, tint }) => (
      <rect
        x="15"
        y="20"
        width="34"
        height="26"
        rx="10"
        stroke={stroke}
        strokeWidth={SW}
        fill={tint}
        fillOpacity={0.12}
      />
    ),
    props: ({ stroke }) => (
      <>
        {/* Hard hat: dome, ridge, brim */}
        <path
          d="M18 20.5C18 12 24 8.5 32 8.5S46 12 46 20.5"
          stroke={stroke}
          strokeWidth={SW}
          strokeLinecap="round"
        />
        <path d="M32 8.5V14.5" stroke={stroke} strokeWidth={SW * 0.8} strokeLinecap="round" />
        <path d="M12.5 21H51.5" stroke={stroke} strokeWidth={SW} strokeLinecap="round" />
        {/* Visor */}
        <rect
          x="20.5"
          y="25"
          width="23"
          height="11"
          rx="5.5"
          stroke={stroke}
          strokeWidth={SW * 0.8}
        />
      </>
    ),
    lights: [{ cx: 32, cy: 16.5, r: 1.7 }],
    eyes: [
      { cx: 27, cy: 30.5 },
      { cx: 37, cy: 30.5 },
    ],
    eyeShape: 'round',
    mouth: 'M28 41H36',
    typing: 'M27 41H37',
  },
  backend: {
    head: ({ stroke, tint }) => (
      <rect
        x="13"
        y="15"
        width="38"
        height="31"
        rx="6"
        stroke={stroke}
        strokeWidth={SW}
        fill={tint}
        fillOpacity={0.12}
      />
    ),
    props: ({ stroke }) => (
      <>
        {/* Twin antennas */}
        <path d="M22.5 15V9.5M41.5 15V9.5" stroke={stroke} strokeWidth={SW} strokeLinecap="round" />
        {/* Side ports */}
        <path d="M13 26V35M51 26V35" stroke={stroke} strokeWidth={SW * 1.6} strokeLinecap="round" />
        {/* Screen visor */}
        <rect
          x="18.5"
          y="21"
          width="27"
          height="12.5"
          rx="3"
          stroke={stroke}
          strokeWidth={SW * 0.8}
        />
      </>
    ),
    lights: [
      { cx: 22.5, cy: 7.5, r: 2 },
      { cx: 41.5, cy: 7.5, r: 2 },
    ],
    eyes: [
      { cx: 26.5, cy: 27.2 },
      { cx: 37.5, cy: 27.2 },
    ],
    eyeShape: 'square',
    // Vent slots as a mouth
    mouth: 'M22 40H26M29.5 40H34.5M38 40H42',
    typing: 'M29.5 40H34.5',
  },
  frontend: {
    head: ({ stroke, tint }) => (
      <rect
        x="15"
        y="16"
        width="34"
        height="30"
        rx="15"
        stroke={stroke}
        strokeWidth={SW}
        fill={tint}
        fillOpacity={0.12}
      />
    ),
    props: ({ stroke }) => (
      <>
        {/* Curly antenna */}
        <path
          d="M32 16C29 12.5 30 9.5 33.5 9.2"
          stroke={stroke}
          strokeWidth={SW}
          strokeLinecap="round"
        />
        {/* Round designer glasses */}
        <circle cx="26.3" cy="29" r="5.2" stroke={stroke} strokeWidth={SW * 0.85} />
        <circle cx="37.7" cy="29" r="5.2" stroke={stroke} strokeWidth={SW * 0.85} />
        <path
          d="M31.5 28.6H32.5M21.1 28.5H18M42.9 28.5H46"
          stroke={stroke}
          strokeWidth={SW * 0.85}
          strokeLinecap="round"
        />
      </>
    ),
    lights: [{ cx: 35.5, cy: 8.8, r: 2.1 }],
    eyes: [
      { cx: 26.3, cy: 29 },
      { cx: 37.7, cy: 29 },
    ],
    eyeShape: 'round',
    mouth: 'M28 39.5Q32 42.8 36 39.5',
    typing: 'M28 40H36',
  },
  qa: {
    head: ({ stroke, tint }) => (
      <rect
        x="15"
        y="16"
        width="34"
        height="30"
        rx="12"
        stroke={stroke}
        strokeWidth={SW}
        fill={tint}
        fillOpacity={0.12}
      />
    ),
    props: ({ stroke, accent }) => (
      <>
        {/* Short antenna */}
        <path d="M32 16V10.5" stroke={stroke} strokeWidth={SW} strokeLinecap="round" />
        {/* Magnifying-glass monocle with handle */}
        <circle cx="38.5" cy="29" r="6" stroke={accent} strokeWidth={SW * 0.9} />
        <path d="M42.8 33.3 48.5 39" stroke={stroke} strokeWidth={SW * 1.3} strokeLinecap="round" />
      </>
    ),
    lights: [{ cx: 32, cy: 8.5, r: 2 }],
    eyes: [
      { cx: 25.5, cy: 29 },
      { cx: 38.5, cy: 29 },
    ],
    eyeShape: 'round',
    mouth: 'M27 40.5H33',
    typing: 'M26 40.5H35',
  },
};

/**
 * A line-drawn robot per role (D54) whose motion reflects what the agent is doing:
 * thinking (signal lights glow, eyes look around), editing (mouth types), running (signal
 * rings from the lights), waiting for review (amber marker), failed (eyes shut, red).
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
  // Each agent can have its own robot, colour or face photo (D73).
  const known = useAgentFor(role, agentId);
  const appearance = lookOverride !== undefined ? lookOverride : (known?.look ?? null);
  const photo = photoOverride !== undefined ? photoOverride : (known?.photo ?? null);
  const { icon: Icon } = ROLE_STYLE[role];
  const glow = appearance?.color ?? ROLE_STYLE[role].glow;
  const d = DESIGNS[appearance?.body ?? role];
  const failed = state === 'failed';
  const active = state === 'thinking' || state === 'editing' || state === 'running';
  const stroke = failed ? 'var(--destructive)' : 'currentColor';
  const accent = failed ? 'var(--destructive)' : glow;

  const look =
    state === 'thinking'
      ? { x: [-1.5, 1.5, -1.5], y: -0.8 }
      : state === 'editing'
        ? { x: [-1, 1, -1], y: 1 }
        : { x: 0, y: 0 };

  return (
    <div
      className={cn('relative shrink-0 text-foreground/85', className)}
      style={{ width: size, height: size }}
    >
      {/* Soft halo only while the agent is actually working */}
      <AnimatePresence>
        {active && (
          <motion.div
            key="halo"
            className="absolute inset-[14%] rounded-full blur-xl"
            style={{ background: glow }}
            initial={{ opacity: 0 }}
            animate={{ opacity: [0.1, 0.28, 0.1] }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.8, repeat: Infinity }}
          />
        )}
      </AnimatePresence>

      {photo ? (
        <motion.div
          className="relative h-full w-full overflow-hidden rounded-full"
          style={{
            boxShadow: `0 0 0 ${Math.max(1.5, size * 0.035)}px ${failed ? 'var(--destructive)' : glow}`,
          }}
          animate={failed ? { x: [0, -2.5, 2.5, -2, 2, 0] } : { y: [0, -1.2, 0] }}
          transition={
            failed ? { duration: 0.5 } : { duration: 3.2, repeat: Infinity, ease: 'easeInOut' }
          }
          whileHover={{ rotate: -4 }}
        >
          <img
            src={photo}
            alt=""
            draggable={false}
            className={cn('h-full w-full object-cover', failed && 'grayscale')}
          />
        </motion.div>
      ) : (
        <motion.svg
          viewBox="0 0 64 64"
          width={size}
          height={size}
          fill="none"
          aria-hidden
          className="relative overflow-visible"
          animate={
            failed
              ? { x: [0, -2.5, 2.5, -2, 2, 0] }
              : state === 'editing'
                ? { y: [0, -0.8, 0] }
                : { y: [0, -1.2, 0] }
          }
          transition={
            failed
              ? { duration: 0.5 }
              : { duration: state === 'editing' ? 0.6 : 3.2, repeat: Infinity, ease: 'easeInOut' }
          }
          whileHover={{ rotate: -4 }}
        >
          {/* Neck + shoulders */}
          <path
            d="M27 46V49M37 46V49M21.5 53Q32 49 42.5 53"
            stroke={stroke}
            strokeWidth={SW}
            strokeLinecap="round"
          />

          {d.head({ stroke, tint: accent })}
          {d.props({ stroke, accent })}

          {/* Signal lights */}
          {d.lights.map((l, i) => (
            <motion.circle
              key={i}
              cx={l.cx}
              cy={l.cy}
              r={l.r}
              stroke={stroke}
              strokeWidth={SW * 0.8}
              fill={state === 'thinking' || state === 'running' ? accent : 'var(--background)'}
              style={own}
              animate={
                state === 'thinking'
                  ? { scale: [1, 1.3, 1] }
                  : state === 'running'
                    ? { opacity: [1, 0.35, 1] }
                    : { scale: 1, opacity: 1 }
              }
              transition={{
                duration: state === 'running' ? 0.5 : 1.2,
                repeat: Infinity,
                delay: i * 0.2,
              }}
            />
          ))}
          <AnimatePresence>
            {state === 'running' &&
              d.lights.map((l, i) => (
                <motion.circle
                  key={`ring-${i}`}
                  cx={l.cx}
                  cy={l.cy}
                  r={l.r}
                  stroke={glow}
                  strokeWidth="1.4"
                  style={own}
                  initial={{ scale: 1, opacity: 0.9 }}
                  animate={{ scale: 3.2, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 1.1, repeat: Infinity, ease: 'easeOut', delay: i * 0.25 }}
                />
              ))}
          </AnimatePresence>

          {/* Eyes */}
          <motion.g
            animate={look}
            transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
          >
            {d.eyes.map((e, i) => {
              const blink = failed ? { scaleY: 0.2 } : { scaleY: [1, 1, 0.1, 1, 1] };
              const timing = failed
                ? { duration: 0.2 }
                : {
                    duration: 4,
                    times: [0, 0.9, 0.93, 0.96, 1],
                    repeat: Infinity,
                    delay: i * 0.02,
                  };
              return d.eyeShape === 'square' ? (
                <motion.rect
                  key={i}
                  x={e.cx - 2.4}
                  y={e.cy - 2.4}
                  width="4.8"
                  height="4.8"
                  rx="1"
                  fill={accent}
                  style={own}
                  animate={blink}
                  transition={timing}
                />
              ) : (
                <motion.ellipse
                  key={i}
                  cx={e.cx}
                  cy={e.cy}
                  rx="2.3"
                  ry="2.5"
                  fill={accent}
                  style={own}
                  animate={blink}
                  transition={timing}
                />
              );
            })}
          </motion.g>

          {/* Mouth: types while editing */}
          {state === 'editing' ? (
            <motion.path
              d={d.typing}
              stroke={accent}
              strokeWidth={SW}
              strokeLinecap="round"
              style={own}
              animate={{ scaleX: [0.3, 1, 0.55, 0.85, 0.3] }}
              transition={{ duration: 1.3, repeat: Infinity, ease: 'easeInOut' }}
            />
          ) : (
            <path d={d.mouth} stroke={stroke} strokeWidth={SW} strokeLinecap="round" />
          )}
        </motion.svg>
      )}

      {/* Role glyph: bare line icon on a small circle */}
      {badge && (
        <span
          className="absolute -bottom-0.5 -right-0.5 flex items-center justify-center rounded-full bg-background text-muted-foreground"
          style={{ padding: size * 0.05, boxShadow: 'inset 0 0 0 1px var(--border)' }}
        >
          <Icon style={{ width: size * 0.17, height: size * 0.17 }} strokeWidth={1.75} />
        </span>
      )}

      {/* Thought dots */}
      <AnimatePresence>
        {state === 'thinking' && (
          <motion.div
            key="dots"
            className="absolute -top-1 left-[64%] flex gap-[3px]"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
          >
            {[0, 1, 2].map((i) => (
              <motion.span
                key={i}
                className="block rounded-full"
                style={{
                  width: Math.max(3, size * 0.05),
                  height: Math.max(3, size * 0.05),
                  background: glow,
                }}
                animate={{ y: [0, -3, 0], opacity: [0.4, 1, 0.4] }}
                transition={{ duration: 0.8, repeat: Infinity, delay: i * 0.15 }}
              />
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Waiting for review: a small pulsing marker */}
      <AnimatePresence>
        {state === 'waiting_review' && (
          <motion.span
            key="review"
            className="absolute right-[6%] top-[4%] h-2.5 w-2.5 rounded-full bg-warning"
            style={{ boxShadow: '0 0 0 2px var(--background)' }}
            initial={{ scale: 0 }}
            animate={{ scale: [1, 1.3, 1] }}
            exit={{ scale: 0 }}
            transition={{ duration: 1.4, repeat: Infinity }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
