import { lazy, Suspense, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useInbox } from '@/lib/queries';

const InboxList = lazy(async () => ({ default: (await import('./inbox-list')).InboxList }));

/** Your Inbox (D110, D204): what needs you, and everything else, one line per task. */
export function InboxBell() {
  const [open, setOpen] = useState(false);
  const needsYou = useInbox('needs').data?.pages[0]?.needsYou ?? 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative size-9 rounded-full"
          aria-label={needsYou ? `Inbox, ${needsYou} need you` : 'Inbox'}
        >
          <motion.span
            key={needsYou}
            initial={needsYou ? { rotate: -18 } : false}
            animate={{ rotate: 0 }}
            transition={{ type: 'spring', stiffness: 500, damping: 8 }}
            className="flex"
          >
            <Bell className="size-[18px]" />
          </motion.span>
          <AnimatePresence>
            {needsYou > 0 && (
              <motion.span
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0 }}
                transition={{ type: 'spring', stiffness: 500, damping: 24 }}
                className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground ring-2 ring-background tabular-nums"
              >
                {needsYou > 99 ? '99+' : needsYou}
              </motion.span>
            )}
          </AnimatePresence>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Inbox"
        className="w-[min(24rem,calc(100vw-1rem))] overflow-hidden p-0"
      >
        <Suspense
          fallback={<Loader2 className="mx-auto my-16 size-4 animate-spin text-muted-foreground" />}
        >
          <InboxList onLeave={() => setOpen(false)} />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}
