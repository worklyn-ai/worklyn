import { useState } from 'react';
import { CheckCircle2, ChevronDown, Frame, SquarePen } from 'lucide-react';
import { Link } from 'react-router';
import type { DraftListItem } from '@worklyn/shared';
import { toast } from 'sonner';
import { EmptyMark } from '@/components/effects/empty-mark';
import { DeleteButton } from '@/components/delete-button';
import { DEVICE_LABEL, DRAFT_SIZE } from '@/components/requests/draft-frame';
import { timeAgo } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { ListLoading } from '@/components/ui/loading';
import { errorMessage } from '@/lib/api';
import { useDeleteDraft, useDrafts } from '@/lib/requests';
import { cn } from '@/lib/utils';

/** Each one is a page of its own, so only a few open at once. */
const PAGE = 9;
const HEIGHT = 176;

function Preview({ d }: { d: DraftListItem }) {
  const [w, h] = DRAFT_SIZE[d.device];
  const scale = d.device === 'phone' ? 0.42 : 0.3;
  return (
    <span
      aria-hidden
      className="flex justify-center overflow-hidden border-b bg-muted/40 pt-4"
      style={{ height: HEIGHT }}
    >
      <span
        className="shrink-0 overflow-hidden rounded-t-lg border border-b-0 bg-white"
        style={{ width: w * scale, height: HEIGHT }}
      >
        <iframe
          src={`/api/request-drafts/${d.id}`}
          title=""
          tabIndex={-1}
          loading="lazy"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: '0 0' }}
          className="pointer-events-none block border-0"
        />
      </span>
    </span>
  );
}

/** Every draft of mine (D220), also those that were never sent. */
export function BusinessDraftsPage() {
  const drafts = useDrafts();
  const remove = useDeleteDraft();
  const [shown, setShown] = useState(PAGE);
  const list = drafts.data ?? [];
  return (
    <div className="flex flex-col gap-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Drafts</h1>
        <p className="mt-1 text-muted-foreground">
          What you drew with the AI. Others see one only when you send it.
        </p>
      </header>
      {drafts.isPending ? (
        <ListLoading rows={3} />
      ) : drafts.isError ? (
        <p className="text-sm text-destructive">{errorMessage(drafts.error)}</p>
      ) : !list.length ? (
        <div className="flex flex-col items-center gap-4 rounded-2xl border px-6 py-20 text-center">
          <EmptyMark icon={Frame} />
          <div>
            <p className="text-lg font-semibold">No drafts yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Describe a screen in a chat, and the AI draws it.
            </p>
          </div>
          <Button asChild>
            <Link to="/chat">
              <SquarePen className="size-4" />
              New chat
            </Link>
          </Button>
        </div>
      ) : (
        <>
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {list.slice(0, shown).map((d) => (
              <li key={d.id} className="relative">
                <Link
                  to={`/chat/${d.conversationId}?draft=${d.id}`}
                  className="block overflow-hidden rounded-2xl border bg-card outline-none transition-colors hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <Preview d={d} />
                  <span className="flex flex-col gap-1 p-4">
                    <span className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{d.title}</span>
                      {d.confirmed && (
                        <CheckCircle2
                          aria-label="Confirmed"
                          className="size-4 shrink-0 text-success"
                        />
                      )}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {DEVICE_LABEL[d.device]}, version {d.version} · {timeAgo(d.createdAt)}
                    </span>
                    <span
                      className={cn(
                        'truncate text-xs text-muted-foreground',
                        !d.request && 'pr-20',
                      )}
                    >
                      {d.projectName} ·{' '}
                      {d.request ? `Sent with R-${d.request.number}` : 'Not sent yet'}
                    </span>
                  </span>
                </Link>
                {/* One that was sent stays with its request. */}
                {!d.request && (
                  <span className="absolute right-2 bottom-2">
                    <DeleteButton
                      title="Delete this draft?"
                      description={
                        d.version > 1
                          ? 'All its versions are deleted for good. The chat where you made it stays.'
                          : 'It is deleted for good. The chat where you made it stays.'
                      }
                      pending={remove.isPending}
                      onConfirm={() =>
                        remove.mutate(d.id, {
                          onSuccess: () => toast.success('Draft deleted. Its chat is still there.'),
                          onError: (err) => toast.error(errorMessage(err)),
                        })
                      }
                    />
                  </span>
                )}
              </li>
            ))}
          </ul>
          {list.length > shown && (
            <Button
              variant="ghost"
              className="self-center text-muted-foreground"
              onClick={() => setShown(shown + PAGE)}
            >
              <ChevronDown className="size-4" />
              Show more
            </Button>
          )}
        </>
      )}
    </div>
  );
}
