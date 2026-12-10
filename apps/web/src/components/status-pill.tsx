import { motion } from 'motion/react';
import type { ServerStatus } from '@/hooks/use-health';
import { cn } from '@/lib/utils';

/** The Worklyn server runs on this same computer (opened at localhost). */
const LOCAL_SERVER = /^(localhost|127(\.\d+){3}|\[::1\]|::1|.+\.localhost)$/i.test(
  window.location.hostname,
);

/** "Local online" when the server is on this computer, "Server online" when it is shared. */
export function statusText(status: ServerStatus): string {
  if (status === 'checking') return 'Connecting…';
  const where = LOCAL_SERVER ? 'Local' : 'Server';
  return `${where} ${status === 'online' ? 'online' : 'offline'}`;
}

interface StatusPillProps {
  status: ServerStatus;
  version?: string;
  /** Render without the pill border/background. */
  bare?: boolean;
  /** Only the dot; the label stays for screen readers. */
  compact?: boolean;
}

export function StatusPill({ status, version, bare = false, compact = false }: StatusPillProps) {
  const color =
    status === 'online' ? 'bg-success' : status === 'offline' ? 'bg-destructive' : 'bg-warning';

  return (
    <div
      role="status"
      className={cn(
        'inline-flex items-center gap-2 text-xs text-muted-foreground',
        !bare && 'glass rounded-full px-3 py-1.5',
      )}
    >
      <span className="relative flex h-2 w-2">
        {status !== 'offline' && (
          <motion.span
            className={cn('absolute inline-flex h-full w-full rounded-full', color)}
            animate={{ scale: [1, 2.6], opacity: [0.7, 0] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
          />
        )}
        <span className={cn('relative inline-flex h-2 w-2 rounded-full', color)} />
      </span>
      <span className={cn('font-medium text-foreground/90', compact && 'sr-only')}>
        {statusText(status)}
      </span>
      {!compact && version && status === 'online' && (
        <span className="font-mono text-[11px] text-muted-foreground">v{version}</span>
      )}
    </div>
  );
}
