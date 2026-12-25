import { useState } from 'react';
import { Loader2, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { RequestActionInput, RequestEvent } from '@worklyn/shared';
import { Markdown } from '@/components/chat/markdown';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { useActOnRequest } from '@/lib/requests';
import { cn } from '@/lib/utils';

/** What someone wrote in a request; they can correct it or take it back (D225). */
export function RequestMessage({ requestId, e }: { requestId: string; e: RequestEvent }) {
  const doIt = useActOnRequest(requestId);
  const [mode, setMode] = useState<'read' | 'edit' | 'delete'>('read');
  const [text, setText] = useState(e.text);
  const run = (action: RequestActionInput) =>
    doIt.mutate(action, {
      onSuccess: () => setMode('read'),
      onError: (err) => toast.error(errorMessage(err)),
    });

  if (e.removed)
    return <p className="mt-1 text-sm text-muted-foreground italic">Message deleted</p>;
  if (mode === 'edit') {
    const save = () => text.trim() && run({ do: 'resay', eventId: e.id, text: text.trim() });
    return (
      <div className="mt-1.5 flex flex-col gap-2">
        <Textarea
          aria-label="Edit your message"
          autoFocus
          value={text}
          onChange={(ev) => setText(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === 'Escape') setMode('read');
            if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) save();
          }}
          className="rounded-xl bg-card"
        />
        <div className="flex gap-2">
          <Button size="sm" disabled={doIt.isPending || !text.trim()} onClick={save}>
            {doIt.isPending && <Loader2 className="size-3.5 animate-spin" />}
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode('read')}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="group mt-1 flex items-start gap-1">
        <div
          className={cn(
            'w-fit max-w-full min-w-0 rounded-xl border bg-card px-3 py-2 [overflow-wrap:anywhere] [&_p]:my-0 [&_p]:text-sm [&_p]:leading-normal',
            e.internal && 'border-dashed border-warning/50',
          )}
        >
          <Markdown text={e.text} />
        </div>
        {e.mine && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Options for your message"
              className="mt-1 grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 transition-opacity outline-none group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100"
            >
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem
                onSelect={() => {
                  setText(e.text);
                  setMode('edit');
                }}
              >
                <Pencil />
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => setMode('delete')}>
                <Trash2 />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {mode === 'delete' && (
        <div className="mt-2 flex items-center gap-2 text-sm">
          Delete it for everyone?
          <Button
            size="sm"
            variant="outline"
            disabled={doIt.isPending}
            onClick={() => run({ do: 'unsay', eventId: e.id })}
          >
            Delete
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode('read')}>
            Keep
          </Button>
        </div>
      )}
    </>
  );
}
