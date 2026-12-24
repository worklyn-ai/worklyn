import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Loader2, MessageSquarePlus, Send, X } from 'lucide-react';
import { toast } from 'sonner';
import type { Task, TaskNote } from '@worklyn/shared';
import { useComposerFiles } from '@/components/chat/attachments';
import { FileTextarea } from '@/components/chat/file-textarea';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/queries';

/**
 * Notes for the agent while it works (D148): they wait, then go back to it as soon as this run
 * ends, so you don't wait to request changes.
 */
export function TaskNotes({ task }: { task: Task }) {
  const open = task.kind === 'work' && ['ready', 'running'].includes(task.status);
  const key = ['tasks', task.id, 'notes'];
  const qc = useQueryClient();
  const me = useMe().data;
  const notes = useQuery({
    queryKey: key,
    queryFn: () => api<TaskNote[]>('GET', `/api/tasks/${task.id}/notes`),
    enabled: task.kind === 'work',
  });
  const [text, setText] = useState('');
  const attach = useComposerFiles();
  const add = useMutation({
    mutationFn: (t: string) =>
      api<TaskNote[]>('POST', `/api/tasks/${task.id}/notes`, {
        text: t,
        attachmentIds: attach.ready,
      }),
    onSuccess: (list) => {
      qc.setQueryData(key, list);
      setText('');
      attach.clear();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<null>('DELETE', `/api/tasks/${task.id}/notes/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (err) => toast.error(errorMessage(err)),
  });

  const waiting = (notes.data ?? []).filter((n) => !n.sentAt);
  if (!open && waiting.length === 0) return null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() && !attach.uploading) add.mutate(text.trim());
  };

  return (
    <SpotlightCard className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <MessageSquarePlus className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold">Notes for the agent</h2>
      </div>
      <p className="text-xs text-muted-foreground">
        {open
          ? 'They go to the agent when this run ends.'
          : 'They go with the next Request changes.'}
      </p>
      {waiting.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {waiting.map((n) => (
            <li key={n.id} className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{n.text}</div>
                {n.authorName && (
                  <div className="text-[11px] text-muted-foreground">{n.authorName}</div>
                )}
              </div>
              {(n.authorId === me?.user.id || me?.user.role === 'owner') && (
                <button
                  type="button"
                  aria-label="Take this note back"
                  className="text-muted-foreground hover:text-foreground"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(n.id)}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <form onSubmit={submit} className="flex flex-col gap-2">
          <FileTextarea
            attach={attach}
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e);
            }}
            placeholder="e.g. Also handle the empty list case"
            aria-label="Note for the agent"
            maxLength={5000}
          />
          <Button
            size="sm"
            type="submit"
            className="w-fit"
            disabled={!text.trim() || attach.uploading || add.isPending}
          >
            {add.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Queue note
          </Button>
        </form>
      )}
    </SpotlightCard>
  );
}
