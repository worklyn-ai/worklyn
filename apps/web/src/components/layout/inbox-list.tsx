import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { BellOff, CheckCheck, Loader2 } from 'lucide-react';
import type { InboxView, Notification } from '@worklyn/shared';
import { timeAgo } from '@/components/tasks/task-status';
import { useBusinessView } from '@/lib/business-view';
import { useInbox, useMarkInboxRead } from '@/lib/queries';
import { cn } from '@/lib/utils';

const TONE: Record<Notification['tone'], string> = {
  success: 'bg-emerald-500',
  info: 'bg-primary',
  warning: 'bg-amber-500',
  danger: 'bg-destructive',
};

const VIEWS: { id: InboxView; label: string }[] = [
  { id: 'needs', label: 'Needs you' },
  { id: 'all', label: 'All' },
];

const EMPTY: Record<InboxView, { title: string; text: string }> = {
  needs: { title: 'Nothing needs you', text: 'Approvals, warnings and failures show up here.' },
  all: { title: 'Nothing yet', text: 'Results from your tasks and automations arrive here.' },
};

const EMPTY_BUSINESS: typeof EMPTY = {
  needs: { title: 'Nothing needs you', text: 'Questions for you and things to try show up here.' },
  all: { title: 'Nothing yet', text: 'News about your requests arrives here.' },
};

/** What the bell opens; loaded the first time someone looks. */
export function InboxList({ onLeave }: { onLeave: () => void }) {
  const empty = useBusinessView() ? EMPTY_BUSINESS : EMPTY;
  const [view, setView] = useState<InboxView>('needs');
  const inbox = useInbox(view);
  const markRead = useMarkInboxRead();
  const navigate = useNavigate();
  const counts = inbox.data?.pages[0];
  const items = inbox.data?.pages.flatMap((p) => p.items) ?? [];
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = inbox;

  // Older items load when the end of the list comes into view.
  const list = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!end.current || !hasNextPage || isFetchingNextPage) return;
    const seen = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) void fetchNextPage();
      },
      { root: list.current, rootMargin: '120px' },
    );
    seen.observe(end.current);
    return () => seen.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, items.length]);

  const openItem = (n: Notification) => {
    if (!n.readAt) markRead.mutate([n.id]);
    if (!n.link) return;
    onLeave();
    void navigate(n.link);
  };

  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b px-2 py-2">
        <div role="tablist" aria-label="Show" className="flex gap-1">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm transition-colors',
                view === v.id
                  ? 'bg-accent font-medium text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {v.label}
              {v.id === 'needs' && !!counts?.needsYou && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {counts.needsYou}
                </span>
              )}
            </button>
          ))}
        </div>
        {!!counts?.unread && (
          <button
            type="button"
            onClick={() => markRead.mutate(undefined)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <CheckCheck className="size-3.5" />
            Mark all read
          </button>
        )}
      </div>
      {inbox.isPending ? (
        <div className="flex justify-center py-12">
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
          <BellOff className="size-6 text-muted-foreground/60" aria-hidden />
          <p className="text-sm font-medium">
            {inbox.isError ? 'Could not load your Inbox' : empty[view].title}
          </p>
          <p className="text-xs text-muted-foreground">
            {inbox.isError ? 'It tries again by itself.' : empty[view].text}
          </p>
        </div>
      ) : (
        <div ref={list} className="max-h-[min(28rem,70dvh)] overflow-y-auto p-1">
          {items.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => openItem(n)}
              className="flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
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
                    'text-sm leading-snug break-words',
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
                  {n.updates > 1 && ` · ${n.updates} updates`}
                </span>
              </span>
            </button>
          ))}
          {hasNextPage && (
            <button
              ref={end}
              type="button"
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
              className="w-full rounded-lg py-2.5 text-center text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent"
            >
              {isFetchingNextPage ? 'Loading…' : 'Show older'}
            </button>
          )}
        </div>
      )}
    </>
  );
}
