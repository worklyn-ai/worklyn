import { useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { requestKindSchema, type Request } from '@worklyn/shared';
import { AttachButton, ComposerFiles, useComposerFiles } from '@/components/chat/attachments';
import { KIND } from '@/components/requests/request-status';
import { asText, readText, RequestFields } from '@/components/requests/request-fields';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { useActOnRequest, useDeleteRequest } from '@/lib/requests';

/** Change what is asked, before a developer takes it (D225). */
export function EditRequest({ r, onDone }: { r: Request; onDone: () => void }) {
  const save = useActOnRequest(r.id);
  const attach = useComposerFiles();
  const [text, setText] = useState(asText(r));
  const [kind, setKind] = useState(r.kind);
  const [kept, setKept] = useState(r.attachments);
  const [missing, setMissing] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-5 rounded-2xl border bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const read = readText(text);
        if (!read.success) return setMissing(read.error.issues[0]!.message);
        save.mutate(
          {
            do: 'edit',
            kind,
            text: read.data,
            attachmentIds: [...kept.map((f) => f.id), ...attach.ready],
            seenAt: r.updatedAt,
          },
          {
            onSuccess: () => {
              toast.success('Saved. The developers are told');
              onDone();
            },
            onError: (err) => toast.error(errorMessage(err)),
          },
        );
      }}
    >
      <div>
        <span className="mb-1.5 block text-xs text-muted-foreground">What it is</span>
        <Pick
          aria-label="What it is"
          className="w-44"
          value={kind}
          onChange={(v) => setKind(requestKindSchema.parse(v))}
          options={requestKindSchema.options.map((k) => ({ value: k, label: KIND[k].label }))}
        />
      </div>
      <RequestFields
        text={text}
        editing
        onText={(t) => {
          setMissing(null);
          setText(t);
        }}
      />
      {kept.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {kept.map((f) => (
            <li key={f.id} className="flex items-center gap-2">
              <span className="min-w-0 truncate">{f.name}</span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                className="text-muted-foreground"
                aria-label={`Remove ${f.name}`}
                onClick={() => setKept((l) => l.filter((x) => x.id !== f.id))}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ComposerFiles files={attach.files} onRemove={attach.remove} />
      <div className="flex flex-wrap items-center gap-2 border-t pt-5">
        <Button type="submit" disabled={save.isPending || attach.uploading}>
          {save.isPending && <Loader2 className="size-4 animate-spin" />}
          Save
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <AttachButton onAdd={attach.add} label="Add a picture" />
        {missing && (
          <p role="alert" className="text-sm text-destructive">
            {missing}
          </p>
        )}
      </div>
    </form>
  );
}

/** Gone for good: your own before anyone answered, any for an owner. */
export function DeleteRequest({ r }: { r: Request }) {
  const remove = useDeleteRequest();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 hover:text-destructive"
      >
        <Trash2 className="size-3.5" />
        Delete
      </button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this request?</AlertDialogTitle>
            <AlertDialogDescription>
              “{r.title}” and its conversation are deleted for everyone.
              {(r.dev?.goalId || r.dev?.taskId) && ' The work it started stays.'} This can’t be
              undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                remove.mutate(r.id, {
                  onSuccess: () => {
                    toast.success('Request deleted');
                    void navigate('/requests', { replace: true });
                  },
                  onError: (err) => toast.error(errorMessage(err)),
                })
              }
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
