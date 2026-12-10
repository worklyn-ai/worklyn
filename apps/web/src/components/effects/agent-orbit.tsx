import { motion, useReducedMotion } from 'motion/react';
import type { AgentRole } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';

interface Ring {
  radius: number;
  duration: number;
  /** 1 = clockwise, -1 = counter-clockwise. */
  direction: 1 | -1;
  robots: { role: AgentRole; phase: number }[];
  /** Small "moons" travelling on the ring, as phase angles. */
  moons: number[];
}

const SIZE = 300;
const CENTER = 64;
const ROBOT = 40;

const RINGS: Ring[] = [
  {
    radius: 82,
    duration: 22,
    direction: 1,
    robots: [
      { role: 'architect', phase: 20 },
      { role: 'backend', phase: 200 },
    ],
    moons: [110, 290],
  },
  {
    radius: 136,
    duration: 38,
    direction: -1,
    robots: [
      { role: 'frontend', phase: 70 },
      { role: 'qa', phase: 250 },
    ],
    moons: [0, 160, 330],
  },
];

// Deterministic star field so the render stays pure.
const STARS = Array.from({ length: 22 }, (_, i) => {
  const a = (i * 137.5 * Math.PI) / 180;
  const r = 40 + ((i * 53) % 110);
  return {
    x: SIZE / 2 + Math.cos(a) * r,
    y: SIZE / 2 + Math.sin(a) * r,
    s: i % 5 === 0 ? 2 : 1.2,
    delay: (i % 7) * 0.6,
  };
});

function Orbiter({
  ring,
  phase,
  children,
}: {
  ring: Ring;
  phase: number;
  children: React.ReactNode;
}) {
  const reduce = useReducedMotion();
  const spin = ring.direction * 360;
  return (
    <motion.div
      className="absolute inset-0"
      initial={{ rotate: phase }}
      animate={reduce ? { rotate: phase } : { rotate: phase + spin }}
      transition={{ duration: ring.duration, repeat: Infinity, ease: 'linear' }}
    >
      <div
        className="absolute left-1/2 top-1/2"
        style={{ transform: `translate(-50%, -50%) translateY(-${ring.radius}px)` }}
      >
        {/* Counter-rotate so the passenger stays upright while it travels */}
        <motion.div
          initial={{ rotate: -phase }}
          animate={reduce ? { rotate: -phase } : { rotate: -phase - spin }}
          transition={{ duration: ring.duration, repeat: Infinity, ease: 'linear' }}
        >
          {children}
        </motion.div>
      </div>
    </motion.div>
  );
}

/** The agent team as a small solar system: the Manager at the centre, specialists in orbit. */
export function AgentOrbit() {
  return (
    <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }} aria-hidden>
      {/* Stars */}
      <svg className="absolute inset-0" width={SIZE} height={SIZE}>
        {STARS.map((s, i) => (
          <motion.circle
            key={i}
            cx={s.x}
            cy={s.y}
            r={s.s / 2}
            className="fill-foreground"
            initial={{ opacity: 0.1 }}
            animate={{ opacity: [0.1, 0.5, 0.1] }}
            transition={{ duration: 3.2, repeat: Infinity, delay: s.delay, ease: 'easeInOut' }}
          />
        ))}
      </svg>

      {/* Orbit paths */}
      {RINGS.map((ring) => (
        <div
          key={ring.radius}
          className="absolute left-1/2 top-1/2 rounded-full border border-foreground/10"
          style={{
            width: ring.radius * 2,
            height: ring.radius * 2,
            transform: 'translate(-50%, -50%)',
          }}
        />
      ))}

      {/* Moons travelling the rings */}
      {RINGS.flatMap((ring) =>
        ring.moons.map((phase) => (
          <Orbiter key={`${ring.radius}-${phase}`} ring={ring} phase={phase}>
            <span className="block h-1.5 w-1.5 rounded-full bg-primary/60" />
          </Orbiter>
        )),
      )}

      {/* Core: soft breathing glow behind the Manager */}
      <motion.div
        className="absolute left-1/2 top-1/2 h-28 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/15 blur-2xl"
        animate={{ scale: [1, 1.15, 1], opacity: [0.7, 1, 0.7] }}
        transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
      />
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
        <AgentAvatar role="manager" size={CENTER} badge={false} />
      </div>

      {/* Specialists in orbit */}
      {RINGS.flatMap((ring) =>
        ring.robots.map((r) => (
          <Orbiter key={r.role} ring={ring} phase={r.phase}>
            <span className="block rounded-full bg-background/80 p-1 ring-1 ring-border backdrop-blur">
              <AgentAvatar role={r.role} size={ROBOT} badge={false} />
            </span>
          </Orbiter>
        )),
      )}
    </div>
  );
}
