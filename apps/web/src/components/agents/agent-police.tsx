import type { AgentRole } from '@worklyn/shared';
import { mix } from '@/lib/color';

/** The radio's light, the visor's edge and the eyes behind it. */
export const NEON = '#5eead4';

/** Cyber police (D216): a dark screen in front of the eyes, which glow through it. */
export function Visor({ x, y, alert }: { x: number; y: number; alert: boolean }) {
  return (
    <>
      <rect
        x={x - 18.5}
        y={y - 7.5}
        width="37"
        height="15"
        rx="7.5"
        fill="#0b1220"
        stroke={alert ? '#f87171' : NEON}
        strokeOpacity="0.75"
        strokeWidth="1.2"
      />
      <path
        d={`M${x - 12} ${y - 5}h13`}
        stroke="#fff"
        strokeOpacity="0.28"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </>
  );
}

/** Square camouflage patches, measured from the middle of the face. */
const CAMO = {
  dark: 'M-24 9h7v4h4v5h-8v-4h-3ZM-19 20h6v5h-6ZM11 10h5v4h6v4h-8v-3h-3ZM12 21h7v4h-7Z',
  light: 'M-14 9h4v5h-4ZM-23 15h4v4h-4ZM18 8h5v4h-5ZM10 17h4v4h-4ZM17 19h4v3h-4Z',
};

/** Its uniform (D216): camouflage in the agent's own colour, and a vest over it. */
export function Uniform({
  id,
  color,
  x,
  y,
  small,
  body,
}: {
  id: string;
  color: string;
  x: number;
  y: number;
  small: boolean;
  body: AgentRole;
}) {
  return (
    <g clipPath={`url(#${id}-u)`}>
      <g transform={`translate(${x} ${y})`}>
        <path d="M-26 3Q0 13 26 3V30H-26Z" style={{ fill: mix(color, '#1f2a24', 34) }} />
        <path d={CAMO.dark} style={{ fill: mix(color, '#0f1613', 66) }} />
        <path d={CAMO.light} style={{ fill: mix(color, '#f3eed5', 48) }} />
        {/* The Designer keeps its two colours, on a sleeve. */}
        {body === 'frontend' && <circle cx="17" cy="18" r="9" fill="#fff" fillOpacity="0.45" />}
        {/* The vest: shoulder straps, front, and what is on it where it can be seen. */}
        <path
          d="M-11 4L-7 8.5Q0 11.5 7 8.5L11 4L9.2 12V30H-9.2V12Z"
          fill="#161d2b"
          stroke="#4b5a75"
          strokeWidth="0.8"
        />
        {!small && (
          <>
            <path d="M0 10.5V26" stroke="#4b5a75" strokeWidth="0.9" />
            <g fill="#33415f" stroke="#7485a6" strokeWidth="0.6">
              <rect x="-7.8" y="17" width="6.4" height="5.4" rx="1" />
              <rect x="1.4" y="17" width="6.4" height="5.4" rx="1" />
            </g>
            <path d="M-7.8 18.9h6.4M1.4 18.9h6.4" stroke="#7485a6" strokeWidth="0.6" />
            <path d="M-6.7 11.8h4.2v2q0 1.6 -2.1 2.2q-2.1 -0.6 -2.1 -2.2Z" fill="#fbbf24" />
            <rect x="2.3" y="12" width="4.8" height="3.4" rx="0.8" fill="#0b1220" />
            <circle cx="5.6" cy="13.7" r="1" fill={NEON} />
          </>
        )}
        {/* The Engine's two layers meet at a belt. */}
        {body === 'backend' && (
          <>
            <path d="M-26 17H26" stroke="#0b1220" strokeWidth="4.4" />
            <rect x="-3" y="14.6" width="6" height="4.8" rx="1" fill="#fbbf24" />
          </>
        )}
      </g>
      {/* Shade on the lower right, so it stays a ball. */}
      <circle cx="32" cy="32" r="24" fill={`url(#${id}-g)`} fillOpacity="0.55" />
    </g>
  );
}

/** Its cap: badge in the middle, a red and a blue light that take turns while it works. */
export function PoliceCap({
  id,
  x,
  y,
  small,
  working,
  chief,
}: {
  id: string;
  x: number;
  y: number;
  small: boolean;
  working: boolean;
  /** The Commander's has gold on the brim. */
  chief: boolean;
}) {
  const light = small ? 3 : 2.1;
  return (
    <g transform={`translate(${x} ${y})`}>
      <g stroke="#64748b" strokeWidth="0.8" strokeLinejoin="round">
        <path d="M-16.5 13C-25 7.5 -20 0.5 0 -3.5C20 0.5 25 7.5 16.5 13Z" fill={`url(#${id}-k)`} />
        <path d="M-17 11.5Q0 7 17 11.5L17.5 18Q0 13.5 -17.5 18Z" fill="#0b1220" />
        <path d="M-18.5 17.5Q0 12.5 18.5 17.5Q13 22.5 0 21.5Q-13 22.5 -18.5 17.5Z" fill="#111a2e" />
      </g>
      {chief && (
        <path
          d="M-14.5 18.6Q0 14.6 14.5 18.6"
          stroke="#fbbf24"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      )}
      <path
        d="M0 -0.5L1.9 3L5.8 3.6L3 6.4L3.6 10.3L0 8.5L-3.6 10.3L-3 6.4L-5.8 3.6L-1.9 3Z"
        fill="#fbbf24"
        stroke="#fde68a"
        strokeWidth="0.5"
      />
      <circle
        className={working ? 'agent-siren' : undefined}
        cx="-11.5"
        cy="12.6"
        r={light}
        fill="#f43f5e"
      />
      <circle
        className={working ? 'agent-siren agent-siren-late' : undefined}
        cx="11.5"
        cy="12.6"
        r={light}
        fill="#3b82f6"
      />
    </g>
  );
}
