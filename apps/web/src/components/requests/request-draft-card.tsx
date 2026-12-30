import { useState } from 'react';
import { CheckCircle2, ExternalLink, Frame, Loader2, Send } from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  joinLinks,
  type ChatMessage,
  type RequestDraftView,
  type RequestText,
} from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { useSendRequest } from '@/lib/requests';
import { DEVICE_LABEL } from './draft-frame';
import { DraftGoes, RequestFields, asText, readText } from './request-fields';
import { KindMark } from './request-status';

/** A draft in the chat (D219): opens beside it. */
export function DraftChip({
  draft,
  onOpen,
}: {
  draft: RequestDraftView;
  onOpen: (id: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(draft.id)}
      className="mt-3 flex w-full max-w-sm items-center gap-3 rounded-2xl border p-3 text-left transition-colors hover:bg-accent/40"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border text-ember">
        <Frame className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{draft.title}</span>
        <span className="block text-xs text-muted-foreground">
          {DEVICE_LABEL[draft.device]}, version {draft.version}
        </span>
      </span>
      {draft.confirmed && <CheckCircle2 aria-label="Confirmed" className="size-4 text-success" />}
    </button>
  );
}

/** What the AI wrote from the talk (D218): read it, edit it, and send it to the developers. */
export function RequestDraftCard({
  conversationId,
  message,
  latest,
  sentBefore,
  draftNote,
  links,
}: {
  conversationId: string;
  message: ChatMessage;
  /** The newest draft of this chat; older ones are only history. */
  latest: boolean;
  /** This chat sent a request already: sending again changes it. */
  sentBefore: boolean;
  /** The confirmed draft's name; '' when a draft waits to be confirmed; null without drafts. */
  draftNote: string | null;
  /** What they pasted in the chat: it goes along, unless they take it out. */
  links: string[];
}) {
  const send = useSendRequest();
  const draft = message.proposal?.kind === 'request' ? message.proposal.request : null;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState<RequestText | null>(
    draft && { ...asText(draft), links: joinLinks(draft.links, links) },
  );
  if (!draft || !text) return null;

  const sent = message.proposalResult?.requestId;
  if (sent) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border p-3 text-sm">
        <CheckCircle2 className="size-4 text-success" />
        Sent to the developers.
        <Link to={`/requests/${sent}`} className="inline-flex items-center gap-1 text-primary">
          Follow it <ExternalLink className="size-3" />
        </Link>
      </div>
    );
  }
  if (!latest) {
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        “{draft.title}”: a newer version is below.
      </p>
    );
  }

  const submit = () => {
    const parsed = readText(text);
    if (!parsed.success) {
      setEditing(true);
      toast.error(parsed.error.issues[0]?.message ?? 'Check the request');
      return;
    }
    send.mutate(
      { conversationId, messageId: message.id, text: parsed.data },
      {
        onSuccess: () => toast.success(sentBefore ? 'Your request is changed' : 'Request sent'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <div className="mt-3 rounded-2xl border">
      <div className="flex items-center gap-2 border-b px-4 py-3 text-sm font-semibold">
        Your request
        <span className="ml-auto font-normal">
          <KindMark kind={draft.kind} />
        </span>
      </div>
      <div className="flex flex-col gap-4 p-4 text-sm">
        <RequestFields text={text} onText={setText} editing={editing} />
      </div>
      <DraftGoes note={draftNote} />
      <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
        <Button size="sm" disabled={send.isPending} onClick={submit}>
          {send.isPending ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Send className="size-3.5" />
          )}
          {sentBefore ? 'Send the change' : 'Send to developers'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setEditing((e) => !e)}>
          {editing ? 'Preview' : 'Edit'}
        </Button>
      </div>
    </div>
  );
}
