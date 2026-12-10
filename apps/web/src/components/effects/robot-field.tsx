import { useEffect, useRef } from 'react';
import { AGENT_ROLES } from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';

/** Tile layout: where each robot sits inside one repeating tile, and its tilt. */
const TILE = { w: 280, h: 240, robot: 34 };
const SPOTS: { x: number; y: number; r: number }[] = [
  { x: 22, y: 18, r: -8 },
  { x: 160, y: 46, r: 7 },
  { x: 86, y: 116, r: 4 },
  { x: 214, y: 158, r: -6 },
  { x: 18, y: 190, r: 10 },
];

/**
 * A quiet monochrome pattern of small line robots, one of each agent type, fading out
 * towards the middle so it frames the auth card without competing with it.
 * The robots are drawn once, flattened to one colour and repeated as a background image.
 */
export function RobotField() {
  const source = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const svgs = source.current?.querySelectorAll('svg');
    if (!svgs || !layer.current) return;
    const scale = TILE.robot / 64;
    const c = TILE.robot / 2;
    const groups = [...svgs].map((svg, i) => {
      const spot = SPOTS[i % SPOTS.length]!;
      return `<g transform="translate(${spot.x} ${spot.y}) rotate(${spot.r} ${c} ${c}) scale(${scale})">${svg.innerHTML}</g>`;
    });
    const markup =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE.w}" height="${TILE.h}" viewBox="0 0 ${TILE.w} ${TILE.h}" fill="none">${groups.join('')}</svg>`
        // One colour only: every stroke and fill becomes black; the layer sets the strength.
        .replace(/#[0-9a-fA-F]{3,8}\b|currentColor|var\(--[a-z0-9-]+\)/g, '#000');
    layer.current.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(markup)}")`;
  }, []);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div
        ref={layer}
        className="robot-pattern absolute inset-0"
        style={{ backgroundSize: `${TILE.w}px ${TILE.h}px` }}
      />
      {/* Off-screen source drawings for the tile */}
      <div ref={source} className="invisible absolute -left-[9999px] top-0">
        {AGENT_ROLES.map((role) => (
          <AgentAvatar key={role} role={role} size={64} badge={false} />
        ))}
      </div>
    </div>
  );
}
