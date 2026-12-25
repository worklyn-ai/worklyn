import { useState } from 'react';
import { ArrowRight, Bug, CornerDownRight, Loader2, Pencil } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { FollowUpInput, Request } from '@worklyn/shared';
import { AttachButton, ComposerFiles, useComposerFiles } from '@/components/chat/attachments';
import { RequestStatusBadge } from '@/components/requests/request-status';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { useFollowUp } from '@/lib/requests';
import { cn } from '@/lib/utils';

const KINDS = [
  {
    kind: 'bug',
    icon: Bug,
    label: 'It doesn’t work',
    ask: 'What did you do, what did you see, and what did you expect?',
  },
  {
    kind: 'change',
    icon: Pencil,
    label: 'I want to change it a bit',
    ask: 'What should be different?',
  },
] as const;

/** After it is done (D227): a new request that follows this one. */
export function FollowUp({ r, onClose }: { r: Request; onClose: () => void }) {
  const send = useFollowUp(r.id);
  const navigate = useNavigate();
  const attach = useComposerFiles();
  const [kind, setKind] = useState<FollowUpInput['kind']>('bug');
  const [text, setText] = useState('');
  const empty = !text.trim() || attach.uploading || send.isPending;
  return (
    <form
      className="flex flex-col gap-4 rounded-2xl border border-ember/40 bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (empty) return;
        send.mutate(
          { kind, text: text.trim(), attachmentIds: attach.ready },
          {
            onSuccess: (now) => {
              toast.success(`Sent as R-${now.number}`);
              onClose();
              void navigate(`/requests/${now.id}`);
            },
            onError: (err) => toast.error(errorMessage(err)),
          },
        );
      }}
    >
      <div>
        <h2 className="text-sm font-semibold">Something to fix or change</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          It becomes a new request that follows R-{r.number}.
        </p>
      </div>
      <div role="radiogroup" aria-label="What is it" className="grid gap-2 sm:grid-cols-2">
        {KINDS.map(({ kind: k, icon: Icon, label }) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            onClick={() => setKind(k)}
            className={cn(
              'flex items-center gap-2.5 rounded-xl border px-3.5 py-3 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
              kind === k
                ? 'border-foreground/30 bg-accent/60 font-medium'
                : 'text-muted-foreground hover:bg-accent/40',
            )}
          >
            <Icon className="size-4 shrink-0" />
            {label}
          </button>
        ))}
      </div>
      <Textarea
        autoFocus
        aria-label="Say it in a sentence or two"
        rows={3}
        maxLength={4_000}
        value={text}
        placeholder={KINDS.find((k) => k.kind === kind)!.ask}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
        }}
        onPaste={(e) => {
          if (!e.clipboardData.files.length) return;
          e.preventDefault();
          attach.add(e.clipboardData.files);
        }}
      />
      <ComposerFiles files={attach.files} onRemove={attach.remove} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" type="submit" disabled={empty}>
          {send.isPending && <Loader2 className="size-3.5 animate-spin" />}
          Send
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <AttachButton onAdd={attach.add} label="Add a picture" />
      </div>
    </form>
  );
}

export function Follows({ r }: { r: Request }) {
  if (!r.follows) return null;
  return (
    <Link
      to={`/requests/${r.follows.id}`}
      className="inline-flex max-w-full min-w-0 items-center gap-1.5 hover:text-foreground"
    >
      <CornerDownRight className="size-3.5 shrink-0" />
      <span className="truncate">
        Follows R-{r.follows.number}: {r.follows.title}
      </span>
    </Link>
  );
}

/** What was asked for after it was done. */
export function Later({ r }: { r: Request }) {
  if (!r.later.length) return null;
  return (
    <section>
      <h2 className="text-sm font-semibold">Asked for later</h2>
      <ul className="mt-3 divide-y overflow-hidden rounded-xl border text-sm">
        {r.later.map((l) => (
          <li key={l.id}>
            <Link
              to={`/requests/${l.id}`}
              className="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-accent/40"
            >
              <span className="font-mono text-xs text-muted-foreground">R-{l.number}</span>
              <span className="min-w-0 flex-1 truncate">{l.title}</span>
              <RequestStatusBadge status={l.status} />
              <ArrowRight className="size-3.5 shrink-0 text-muted-foreground/60" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
