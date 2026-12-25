import { useEffect, useRef, useState } from 'react';
import { Loader2, Paperclip, Send } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { requestKindSchema, requestTextSchema, type RequestKind } from '@worklyn/shared';
import { z } from 'zod';
import { ComposerFiles, useComposerFiles } from '@/components/chat/attachments';
import { readText, RequestFields } from '@/components/requests/request-fields';
import { KIND } from '@/components/requests/request-status';
import { Button } from '@/components/ui/button';
import { ListLoading } from '@/components/ui/loading';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { readDraft, writeDraft } from '@/lib/drafts';
import { useMe } from '@/lib/queries';
import { useRequestProjects, useSendForm } from '@/lib/requests';
import { cn } from '@/lib/utils';

const EMPTY = { title: '', why: '', doneWhen: [''], due: null, dueOn: null };
const keptSchema = z.object({
  kind: requestKindSchema,
  project: z.string(),
  text: requestTextSchema.extend({
    title: z.string(),
    why: z.string(),
    doneWhen: z.array(z.string()).min(1),
  }),
});

/** What was written before a reload, in this browser. */
function kept(key: string): z.infer<typeof keptSchema> {
  try {
    return keptSchema.parse(JSON.parse(readDraft(key) || '{}'));
  } catch {
    return { kind: 'feature', project: '', text: EMPTY };
  }
}

const KINDS: Record<RequestKind, string> = {
  feature: 'Something new',
  change: 'Change something',
  bug: 'A problem',
};
const HINTS: Record<RequestKind, { title: string; why: string; point: string }> = {
  feature: {
    title: 'Search old orders',
    why: 'Who needs it, and what for',
    point: 'Orders from last year can be found',
  },
  change: {
    title: 'Bigger text on the order page',
    why: 'How it is now, and what is better',
    point: 'The order number is easy to read',
  },
  bug: {
    title: 'The invoice does not open',
    why: 'What you did, what you saw, and what you expected',
    point: 'The invoice opens as a PDF',
  },
};

/** A client writes what they need by hand (D224). */
export function ClientNewPage() {
  const projects = useRequestProjects();
  const send = useSendForm();
  const navigate = useNavigate();
  const attach = useComposerFiles();
  const input = useRef<HTMLInputElement>(null);
  // Their own: someone else may use this browser after them.
  const me = useMe().data?.user.id;
  const [key] = useState(`request-form:${me}`);
  const [{ kind, project, text }, setForm] = useState(() => kept(key));
  const [missing, setMissing] = useState<string | null>(null);
  const set = (more: Partial<z.infer<typeof keptSchema>>) => {
    setMissing(null);
    setForm((f) => ({ ...f, ...more }));
  };
  useEffect(
    () => writeDraft(key, JSON.stringify({ kind, project, text })),
    [key, kind, project, text],
  );

  const list = projects.data ?? [];
  const chosen = list.find((p) => p.id === project)?.id ?? (list.length === 1 ? list[0]!.id : '');
  const submit = () => {
    if (!chosen) return setMissing('Pick what it is about');
    const read = readText(text);
    if (!read.success) return setMissing(read.error.issues[0]!.message);
    send.mutate(
      { projectId: chosen, kind, text: read.data, attachmentIds: attach.ready },
      {
        onSuccess: (r) => {
          writeDraft(key, '');
          toast.success('Sent');
          void navigate(`/requests/${r.id}`);
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">New request</h1>
        <p className="mt-1 text-muted-foreground">Say what you need. The team answers here.</p>
      </header>
      {projects.isPending ? (
        <ListLoading rows={3} />
      ) : projects.isError ? (
        <p className="text-sm text-destructive">{errorMessage(projects.error)}</p>
      ) : list.length === 0 ? (
        <p className="rounded-2xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          No project is open to you yet. Ask the team that invited you.
        </p>
      ) : (
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div role="radiogroup" aria-label="What is it" className="grid gap-2 sm:grid-cols-3">
            {requestKindSchema.options.map((k) => {
              const Icon = KIND[k].icon;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={kind === k}
                  onClick={() => set({ kind: k })}
                  className={cn(
                    'flex items-center gap-2.5 rounded-xl border px-3.5 py-3 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
                    kind === k
                      ? 'border-foreground/30 bg-accent/60 font-medium'
                      : 'text-muted-foreground hover:bg-accent/40',
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  {KINDS[k]}
                </button>
              );
            })}
          </div>
          {list.length > 1 && (
            <div>
              <span className="mb-1.5 block text-xs text-muted-foreground">What it is about</span>
              <Pick
                aria-label="What it is about"
                className="w-full sm:w-72"
                value={chosen}
                onChange={(v) => set({ project: v })}
                options={[
                  { value: '', label: 'Pick one' },
                  ...list.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            </div>
          )}
          <RequestFields text={text} onText={(t) => set({ text: t })} editing hints={HINTS[kind]} />
          <ComposerFiles files={attach.files} onRemove={attach.remove} />
          <div className="flex flex-wrap items-center gap-2 border-t pt-5">
            <Button type="submit" disabled={send.isPending || attach.uploading}>
              {send.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Send className="size-4" />
              )}
              Send
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) attach.add(e.target.files);
                e.target.value = '';
              }}
            />
            <Button
              type="button"
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => input.current?.click()}
            >
              <Paperclip className="size-4" />
              Add a picture
            </Button>
            {missing && (
              <p role="alert" className="text-sm text-destructive">
                {missing}
              </p>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
