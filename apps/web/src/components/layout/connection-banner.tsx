import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import type { ServerStatus } from '@/hooks/use-health';

/**
 * Says so when the server can't be reached (it is restarting, or its computer is asleep)
 * and when it's back (D94). Work keeps going on the server side; nothing here is lost.
 */
export function ConnectionBanner({
  status,
  recovered,
}: {
  status: ServerStatus;
  recovered: boolean;
}) {
  const state = status === 'offline' ? 'offline' : recovered ? 'back' : null;
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-4"
    >
      <AnimatePresence>
        {state && (
          <motion.div
            key={state}
            initial={{ opacity: 0, y: -12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="glass pointer-events-auto flex max-w-lg items-start gap-3 rounded-2xl px-4 py-3 text-sm shadow-lg"
          >
            {state === 'offline' ? (
              <>
                <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-warning" aria-hidden />
                <div>
                  <p className="font-medium">Reconnecting to Worklyn…</p>
                  <p className="text-xs text-muted-foreground">
                    The server is restarting or its computer is asleep. Running tasks carry on and
                    your unsent messages are kept.
                  </p>
                </div>
              </>
            ) : (
              <>
                <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
                <p className="font-medium">Back online</p>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
