import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useNavigate } from 'react-router';
import { Bell, BellOff, CheckCheck } from 'lucide-react';
import type { Notification } from '@worklyn/shared';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useInbox, useMarkInboxRead } from '@/lib/queries';
import { cn } from '@/lib/utils';

const TONE: Record<Notification['tone'], string> = {
  success: 'bg-emerald-500',
  info: 'bg-primary',
  warning: 'bg-amber-500',
  danger: 'bg-destructive',
};

/** Your Inbox (D110): what automations did for you, newest first. */
export function InboxBell() {
  const inbox = useInbox();
  const markRead = useMarkInboxRead();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const items = inbox.data?.items ?? [];
  const unread = inbox.data?.unread ?? 0;

  const openItem = (n: Notification) => {
    if (!n.readAt) markRead.mutate([n.id]);
    if (n.link) void navigate(n.link);
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative size-9 rounded-full"
          aria-label={unread ? `Inbox, ${unread} unread` : 'Inbox'}
        >
          <motion.span
            key={unread}
            initial={unread ? { rotate: -18 } : false}
            animate={{ rotate: 0 }}
            transition={{ type: 'spring', stiffness: 500, damping: 8 }}
            className="flex"
          >
            <Bell className="size-[18px]" />
          </motion.span>
          <AnimatePresence>
            {unread > 0 && (
              <motion.span
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0 }}
                transition={{ type: 'spring', stiffness: 500, damping: 24 }}
                className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground ring-2 ring-background tabular-nums"
              >
                {unread > 9 ? '9+' : unread}
              </motion.span>
            )}
          </AnimatePresence>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[22rem] p-0">
        <div className="flex items-center justify-between border-b px-4 py-2.5">
          <span className="text-sm font-semibold">Inbox</span>
          {unread > 0 && (
            <button
              type="button"
              onClick={() => markRead.mutate(undefined)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <CheckCheck className="size-3.5" />
              Mark all read
            </button>
          )}
        </div>
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <BellOff className="size-6 text-muted-foreground/60" aria-hidden />
            <p className="text-sm font-medium">Nothing yet</p>
            <p className="text-xs text-muted-foreground">
              Results from your automations arrive here.
            </p>
          </div>
        ) : (
          <div className="max-h-[26rem] overflow-y-auto py-1">
            {items.map((n) => (
              <DropdownMenuItem
                key={n.id}
                onSelect={() => openItem(n)}
                className="mx-1 flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5"
              >
                <span
                  className={cn(
                    'mt-1.5 size-2 shrink-0 rounded-full transition-opacity',
                    TONE[n.tone],
                    n.readAt && 'opacity-25',
                  )}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span
                    className={cn(
                      'text-sm leading-snug',
                      n.readAt ? 'text-muted-foreground' : 'font-medium',
                    )}
                  >
                    {n.title}
                  </span>
                  {n.body && (
                    <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span>
                  )}
                  <span className="text-[11px] text-muted-foreground/70">
                    {timeAgo(n.createdAt)}
                  </span>
                </span>
              </DropdownMenuItem>
            ))}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
