import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDiff, Loader2, MessageSquarePlus, MessageSquareReply } from 'lucide-react';
import { toast } from 'sonner';
import type { TaskDiff } from '@worklyn/shared';
import { useComposerFiles } from '@/components/chat/attachments';
import { FileTextarea } from '@/components/chat/file-textarea';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { useReworkTask } from '@/lib/queries';
import { cn } from '@/lib/utils';

interface DiffLine {
  kind: 'add' | 'del' | 'ctx' | 'hunk';
  text: string;
  /** The line number in the new file (for added and unchanged lines). */
  newLine: number | null;
  oldLine: number | null;
}

/** A unified diff as rows, with line numbers; file headers are dropped. */
export function parsePatch(patch: string): DiffLine[] {
  const out: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  for (const raw of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      inHunk = true;
      out.push({ kind: 'hunk', text: raw, newLine: null, oldLine: null });
      continue;
    }
    if (!inHunk || raw.startsWith('\\')) continue;
    if (raw.startsWith('+')) {
      out.push({ kind: 'add', text: raw.slice(1), newLine: newNo++, oldLine: null });
    } else if (raw.startsWith('-')) {
      out.push({ kind: 'del', text: raw.slice(1), newLine: null, oldLine: oldNo++ });
    } else if (raw.startsWith(' ')) {
      out.push({ kind: 'ctx', text: raw.slice(1), newLine: newNo++, oldLine: oldNo++ });
    }
  }
  return out;
}

interface LineComment {
  path: string;
  /** "12" for a new-file line, "old 7" for a removed one. */
  where: string;
  code: string;
  text: string;
}

/** Everything in one message to the agent, line by line (D145). */
export function composeReview(comments: LineComment[], overall: string): string {
  const parts: string[] = [];
  if (overall.trim()) parts.push(overall.trim());
  if (comments.length) {
    parts.push(
      'Comments on specific lines:\n' +
        comments
          .map(
            (c) =>
              `- ${c.path}:${c.where} (\`${c.code.trim().slice(0, 120)}\`)\n  ${c.text.trim().replace(/\n/g, '\n  ')}`,
          )
          .join('\n'),
    );
  }
  return parts.join('\n\n');
}

/** The task's changes, line by line, with comments sent back as one Request changes (D145). */
export function DiffReview({
  taskId,
  open,
  onClose,
  canComment,
}: {
  taskId: string;
  open: boolean;
  onClose: () => void;
  /** Comments only while the result can be sent back. */
  canComment: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-3 sm:max-w-5xl">
        {open && <DiffBody taskId={taskId} onClose={onClose} canComment={canComment} />}
      </DialogContent>
    </Dialog>
  );
}

function DiffBody({
  taskId,
  onClose,
  canComment,
}: {
  taskId: string;
  onClose: () => void;
  canComment: boolean;
}) {
  const diff = useQuery({
    queryKey: ['tasks', taskId, 'diff'],
    queryFn: () => api<TaskDiff>('GET', `/api/tasks/${taskId}/diff`),
    staleTime: 30_000,
  });
  const [comments, setComments] = useState<Record<string, LineComment>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [overall, setOverall] = useState('');
  const rework = useReworkTask();
  const attach = useComposerFiles();
  const list = Object.values(comments);

  const startComment = (key: string) => {
    setEditing(key);
    setDraft(comments[key]?.text ?? '');
  };
  const saveComment = (key: string, base: Omit<LineComment, 'text'>) => {
    setComments((all) => {
      const next = { ...all };
      if (draft.trim()) next[key] = { ...base, text: draft };
      else delete next[key];
      return next;
    });
    setEditing(null);
    setDraft('');
  };
  const send = () => {
    const comment = composeReview(list, overall);
    if (!comment || attach.uploading) return;
    rework.mutate(
      { id: taskId, comment, attachmentIds: attach.ready },
      {
        onSuccess: () => {
          toast.success('Sent back with your comments');
          onClose();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Review changes</DialogTitle>
        <DialogDescription>
          {diff.data
            ? `${diff.data.base} → ${diff.data.head} · ${diff.data.files.length} file${diff.data.files.length === 1 ? '' : 's'}`
            : 'Only what this task changed.'}
          {canComment && ' Click a line to comment on it.'}
        </DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
        {diff.isPending && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading the diff…
          </div>
        )}
        {diff.isError && <p className="text-sm text-destructive">{errorMessage(diff.error)}</p>}
        {diff.data?.files.map((f) => (
          <FileBlock
            key={f.path}
            path={f.path}
            patch={f.patch}
            binary={f.binary}
            canComment={canComment}
            comments={comments}
            editing={editing}
            draft={draft}
            setDraft={setDraft}
            onStart={startComment}
            onSave={saveComment}
            onCancel={() => setEditing(null)}
          />
        ))}
        {diff.data && diff.data.omitted > 0 && (
          <p className="text-xs text-muted-foreground">
            {diff.data.omitted} more file{diff.data.omitted === 1 ? '' : 's'} not shown: the diff is
            too large.
          </p>
        )}
        {diff.data && diff.data.files.length === 0 && (
          <p className="text-sm text-muted-foreground">No changes.</p>
        )}
      </div>
      {canComment && (
        <div className="space-y-2 border-t pt-3">
          <FileTextarea
            attach={attach}
            value={overall}
            onChange={(e) => setOverall(e.target.value)}
            rows={2}
            placeholder="Anything else for the agent (optional)"
            aria-label="Overall comment"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              {list.length
                ? `${list.length} line comment${list.length === 1 ? '' : 's'}`
                : 'No line comments yet'}
            </span>
            <Button
              disabled={(!list.length && !overall.trim()) || attach.uploading || rework.isPending}
              onClick={send}
            >
              {rework.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <MessageSquareReply className="h-4 w-4" />
              )}
              Request changes
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

function FileBlock({
  path,
  patch,
  binary,
  canComment,
  comments,
  editing,
  draft,
  setDraft,
  onStart,
  onSave,
  onCancel,
}: {
  path: string;
  patch: string;
  binary: boolean;
  canComment: boolean;
  comments: Record<string, LineComment>;
  editing: string | null;
  draft: string;
  setDraft: (s: string) => void;
  onStart: (key: string) => void;
  onSave: (key: string, base: Omit<LineComment, 'text'>) => void;
  onCancel: () => void;
}) {
  const lines = useMemo(() => parsePatch(patch), [patch]);
  return (
    <section className="overflow-hidden rounded-lg border">
      <header className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5">
        <FileDiff className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="truncate font-mono text-xs" title={path}>
          {path}
        </span>
      </header>
      {binary ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">Binary file changed.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-xs">
            <tbody>
              {lines.map((l, i) => {
                if (l.kind === 'hunk') {
                  return (
                    <tr key={i} className="bg-muted/30 text-muted-foreground">
                      <td colSpan={3} className="px-3 py-0.5">
                        {l.text}
                      </td>
                    </tr>
                  );
                }
                const where = l.newLine !== null ? String(l.newLine) : `old ${l.oldLine}`;
                const key = `${path}:${where}`;
                const comment = comments[key];
                return (
                  <LineRow
                    key={i}
                    line={l}
                    canComment={canComment}
                    comment={comment?.text ?? null}
                    editing={editing === key}
                    draft={draft}
                    setDraft={setDraft}
                    onStart={() => onStart(key)}
                    onSave={() => onSave(key, { path, where, code: l.text })}
                    onCancel={onCancel}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LineRow({
  line,
  canComment,
  comment,
  editing,
  draft,
  setDraft,
  onStart,
  onSave,
  onCancel,
}: {
  line: DiffLine;
  canComment: boolean;
  comment: string | null;
  editing: boolean;
  draft: string;
  setDraft: (s: string) => void;
  onStart: () => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <>
      <tr
        className={cn(
          'group',
          line.kind === 'add' && 'bg-success/10',
          line.kind === 'del' && 'bg-destructive/10',
          canComment && 'cursor-pointer hover:bg-primary/5',
        )}
        onClick={canComment && !editing ? onStart : undefined}
      >
        <td className="w-10 select-none px-2 text-right text-muted-foreground/70">
          {line.oldLine ?? ''}
        </td>
        <td className="w-10 select-none px-2 text-right text-muted-foreground/70">
          {line.newLine ?? ''}
        </td>
        <td className="whitespace-pre px-2">
          <span className="select-none text-muted-foreground">
            {line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}
          </span>
          {line.text}
          {canComment && !comment && (
            <MessageSquarePlus className="ml-2 inline h-3 w-3 text-primary opacity-0 group-hover:opacity-100" />
          )}
        </td>
      </tr>
      {(editing || comment) && (
        <tr>
          <td colSpan={3} className="border-y bg-background px-3 py-2 font-sans">
            {editing ? (
              <div className="space-y-2">
                <Textarea
                  autoFocus
                  rows={2}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSave();
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      onCancel();
                    }
                  }}
                  placeholder="What should change here?"
                  aria-label="Comment on this line"
                />
                <div className="flex gap-2">
                  <Button size="sm" onClick={onSave}>
                    {draft.trim() ? 'Save comment' : 'Remove'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={onCancel}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="flex w-full items-start gap-2 text-left text-xs"
                onClick={onStart}
              >
                <span className="flex-1 whitespace-pre-wrap">{comment}</span>
                <span className="shrink-0 text-muted-foreground">Edit</span>
              </button>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
