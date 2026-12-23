import { ServerCog } from 'lucide-react';
import { CUSTOM_CONNECTOR, type ConnectorCatalogEntry } from '@worklyn/shared';
import { cn } from '@/lib/utils';

/** Readable text on a brand color: dark on light colors, white on the rest. */
function inkOn(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#111114' : '#FFFFFF';
}

/**
 * Services with a bundled logo in /integrations/<id>.svg: marks from Simple Icons (CC0, the
 * source OpenHands uses too), served from this server so no request leaves for a CDN. Brand
 * names and logos belong to their owners and only show which service a card is for.
 */
const LOGOS = new Set([
  'linear',
  'atlassian',
  'asana',
  'notion',
  'deepwiki',
  'cloudflare-docs',
  'github',
  'sentry',
  'vercel',
  'netlify',
  'cloudflare-workers',
  'cloudflare-observability',
  'prisma',
  'planetscale',
  'supabase',
  'neon',
  'stripe',
]);

/**
 * Logos in several colours, shown as published, with the share of the tile they fill. Canva,
 * Context7 and PostHog are from their makers; the others from svgl, checked against their sites.
 */
const ART: Record<string, string> = {
  canva: 'size-[82%]',
  context7: 'size-full',
  figma: 'size-[68%]',
  gitlab: 'size-[72%]',
  huggingface: 'size-[78%]',
  posthog: 'size-[76%]',
};

/** App-icon style tile: the service's color with its logo (or initials). */
export function ConnectorTile({
  entry,
  size = 'md',
}: {
  entry: Pick<ConnectorCatalogEntry, 'id' | 'name' | 'color'>;
  size?: 'sm' | 'md' | 'lg';
}) {
  const initials =
    entry.id === CUSTOM_CONNECTOR
      ? null
      : entry.name
          .replace(/&.*/, '')
          .split(/[\s-]+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]!.toUpperCase())
          .join('');
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden font-semibold tracking-tight shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12),0_1px_2px_rgb(0_0_0/0.2)]',
        size === 'lg'
          ? 'size-11 rounded-[13px] text-base'
          : size === 'sm'
            ? 'size-8 rounded-[9px] text-xs'
            : 'size-9 rounded-[10px] text-[13px]',
        // A white tile needs an edge on a white page.
        entry.color === '#FFFFFF' && 'ring-1 ring-border',
      )}
      style={{
        background: entry.color,
        color: inkOn(entry.color),
      }}
    >
      {ART[entry.id] ? (
        <img
          src={`/integrations/${entry.id}.svg`}
          alt=""
          className={cn('object-contain', ART[entry.id])}
        />
      ) : LOGOS.has(entry.id) ? (
        // The mark is painted with the tile's ink through a mask, so it reads on any brand color.
        <span
          className={size === 'lg' ? 'size-6' : 'size-[18px]'}
          style={{
            backgroundColor: inkOn(entry.color),
            mask: `url(/integrations/${entry.id}.svg) center / contain no-repeat`,
            WebkitMask: `url(/integrations/${entry.id}.svg) center / contain no-repeat`,
          }}
        />
      ) : (
        (initials ?? <ServerCog className={size === 'lg' ? 'size-5' : 'size-4'} />)
      )}
    </span>
  );
}
