import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, Send } from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { joinLinks, type ChatMessage, type RequestText } from '@worklyn/shared';
import { DraftGoes, RequestFields, asText, readText } from '@/components/requests/request-fields';
import { RequestStatusBadge } from '@/components/requests/request-status';
import { Also, JoinButton } from '@/components/requests/request-together';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { errorMessage } from '@/lib/api';
import { formatDay } from '@/lib/due';
import { useRequests, useSendParts } from '@/lib/requests';
import { cn } from '@/lib/utils';

/** One big need as several requests (D221): read each, change it or leave it out, send all. */
export function RequestSplitCard({
  conversationId,
  message,
  latest,
  draftNote,
  links,
}: {
  conversationId: string;
  message: ChatMessage;
  latest: boolean;
  draftNote: string | null;
  /** What they pasted in the chat: every part gets it, like the files. */
  links: string[];
}) {
  const send = useSendParts();
  const all = useRequests().data;
  const split = message.proposal?.kind === 'split' ? message.proposal.split : null;
  const [texts, setTexts] = useState<RequestText[]>(
    () => split?.requests.map((r) => ({ ...asText(r), links: joinLinks(r.links, links) })) ?? [],
  );
  const [left, setLeft] = useState<number[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  if (!split) return null;

  const sent = message.proposalResult?.requestIds;
  if (sent) {
    return (
      <div className="mt-3 rounded-2xl border text-sm">
        <p className="flex items-center gap-2 px-4 py-3">
          <CheckCircle2 className="size-4 text-success" />
          Sent to the developers.
        </p>
        <ul className="divide-y border-t">
          {sent.map((id) => {
            const r = all?.find((x) => x.id === id);
            return (
              <li key={id}>
                <Link
                  to={`/requests/${id}`}
                  className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40"
                >
                  <span className="min-w-0 flex-1 truncate">{r?.title ?? 'Open the request'}</span>
                  {r && <RequestStatusBadge status={r.status} />}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" />
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }
  if (!latest) {
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        “{split.title}”: a newer version is below.
      </p>
    );
  }

  const kept = texts.map((_, i) => i).filter((i) => !left.includes(i));
  const submit = () => {
    const parts: { part: number; text: RequestText }[] = [];
    for (const part of kept) {
      const read = readText(texts[part]!);
      if (!read.success) {
        setOpen(part);
        setEditing(true);
        toast.error(read.error.issues[0]?.message ?? 'Check the request');
        return;
      }
      parts.push({ part, text: read.data });
    }
    send.mutate(
      { conversationId, messageId: message.id, parts },
      {
        onSuccess: () => toast.success(parts.length > 1 ? 'Requests sent' : 'Request sent'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <div className="mt-3 rounded-2xl border">
      <div className="border-b px-4 py-3">
        <p className="text-sm font-semibold">{split.title}</p>
        <p className="text-xs text-muted-foreground">
          In {texts.length} parts, the first one first. Leave out what you don’t need now.
        </p>
      </div>
      <ol className="divide-y text-sm">
        {texts.map((text, i) => {
          const on = !left.includes(i);
          const shown = open === i;
          const name = text.title || `Part ${i + 1}`;
          return (
            <li key={i}>
              <div className="flex items-start gap-3 px-4 py-3">
                <Checkbox
                  className="mt-0.5"
                  aria-label={`Send ${name}`}
                  checked={on}
                  onCheckedChange={(v) =>
                    setLeft((l) => (v === true ? l.filter((x) => x !== i) : [...l, i]))
                  }
                />
                <button
                  type="button"
                  aria-expanded={shown}
                  onClick={() => {
                    setOpen(shown ? null : i);
                    setEditing(false);
                  }}
                  className={cn(
                    'flex min-w-0 flex-1 items-start gap-3 text-left',
                    !on && 'opacity-50',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className={cn('block font-medium', !on && 'line-through')}>
                      {i + 1}. {name}
                    </span>
                    {!shown && (
                      <span className="mt-0.5 line-clamp-2 text-muted-foreground">{text.why}</span>
                    )}
                    {!shown && text.dueOn && (
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        By {formatDay(text.dueOn)}
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    className={cn(
                      'mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform',
                      shown && 'rotate-180',
                    )}
                  />
                </button>
              </div>
              {shown && (
                <div className="flex flex-col gap-4 pr-4 pb-4 pl-11">
                  <RequestFields
                    text={text}
                    editing={editing}
                    titled={false}
                    onText={(next) => setTexts((t) => t.map((x, j) => (j === i ? next : x)))}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-fit"
                    onClick={() => setEditing((e) => !e)}
                  >
                    {editing ? 'Preview' : 'Edit'}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <DraftGoes note={draftNote} />
      <div className="border-t px-4 py-3">
        <Button size="sm" disabled={send.isPending || !kept.length} onClick={submit}>
          {send.isPending ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Send className="size-3.5" />
          )}
          {kept.length === 1 ? 'Send 1 request' : `Send ${kept.length} requests`}
        </Button>
      </div>
    </div>
  );
}

/** Someone asked for it already (D221). */
export function ExistingRequestCard({ number }: { number: number }) {
  const r = useRequests().data?.find((x) => x.number === number);
  if (!r) return null;
  return (
    <div className="mt-3 rounded-2xl border p-4 text-sm">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="font-mono">R-{r.number}</span>
        <RequestStatusBadge status={r.status} />
        <Also r={r} />
      </div>
      <p className="mt-2 font-medium">{r.title}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Asked by {r.by?.name ?? 'a former member'}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {(r.canJoin || r.joined) && <JoinButton r={r} />}
        <Button size="sm" variant="ghost" asChild>
          <Link to={`/requests/${r.id}`}>Open it</Link>
        </Button>
      </div>
    </div>
  );
}
