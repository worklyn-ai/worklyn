import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, FileCode2, Loader2 } from 'lucide-react';
import type { TaskFile } from '@worklyn/shared';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { api, errorMessage } from '@/lib/api';
import { EDITORS, editorUrl, useEditor } from '@/lib/editor';
import { cn } from '@/lib/utils';

export interface OpenFile {
  /** Relative to the project. */
  path: string;
  line?: number | null;
}

/**
 * A file as the task's agent left it (D125), read from the task's branch on the server, so it
 * works for anyone, whichever machine ran the task. Lines the task changed are marked.
 */
export function FileViewer({
  taskId,
  file,
  onClose,
  localFolder,
}: {
  taskId: string;
  file: OpenFile | null;
  onClose: () => void;
  /** The agent's folder when it is on this computer: offers "Open in VS Code". */
  localFolder: string | null;
}) {
  const editor = useEditor();
  const query = useQuery({
    queryKey: ['task-file', taskId, file?.path],
    queryFn: () =>
      api<TaskFile>('GET', `/api/tasks/${taskId}/file?path=${encodeURIComponent(file!.path)}`),
    enabled: Boolean(file),
    staleTime: 30_000,
    retry: false,
  });
  const data = query.data;
  const lines = useMemo(() => (data ? data.content.replace(/\n$/, '').split('\n') : []), [data]);
  const changed = useMemo(() => new Set(data?.changedLines ?? []), [data]);
  const target = file?.line ?? data?.changedLines[0] ?? null;
  const targetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (data && target) targetRef.current?.scrollIntoView({ block: 'center' });
  }, [data, target]);

  const editorName = EDITORS.find((e) => e.id === editor)?.name ?? 'your editor';
  // The server may find the file under a longer path (e.g. from a subfolder): show that one.
  const shownPath = data?.path ?? file?.path ?? '';
  const local = file && localFolder ? `${localFolder.replace(/[\\/]$/, '')}/${shownPath}` : null;

  return (
    <Sheet open={Boolean(file)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle className="flex items-center gap-2 pr-8 font-mono text-sm">
            <FileCode2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="truncate" title={shownPath}>
              {shownPath}
            </span>
          </SheetTitle>
          <SheetDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span>
              As the agent left it{data ? ` · ${data.ref}` : ''}
              {data?.changedLines.length
                ? ` · ${data.changedLines.length} line${data.changedLines.length === 1 ? '' : 's'} changed`
                : ''}
            </span>
            {local && (
              <a
                href={editorUrl(editor, local, target)}
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                <ExternalLink className="h-3 w-3" />
                Open in {editorName}
              </a>
            )}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-auto bg-[#0c0c0c] py-3 font-mono text-[12.5px] leading-relaxed text-zinc-200">
          {query.isPending ? (
            <p className="flex items-center gap-2 px-5 text-zinc-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
            </p>
          ) : query.isError ? (
            <p className="px-5 text-rose-300">{errorMessage(query.error)}</p>
          ) : data?.binary ? (
            <p className="px-5 text-zinc-500">This is a binary file: nothing to show as text.</p>
          ) : (
            lines.map((text, i) => {
              const n = i + 1;
              return (
                <div
                  key={n}
                  ref={n === target ? targetRef : undefined}
                  className={cn(
                    'flex',
                    changed.has(n) && 'bg-emerald-950/60',
                    n === target && 'ring-1 ring-amber-400/60 ring-inset',
                  )}
                >
                  <span
                    className={cn(
                      'w-14 shrink-0 select-none pr-3 text-right',
                      changed.has(n) ? 'text-emerald-400' : 'text-zinc-600',
                    )}
                  >
                    {n}
                  </span>
                  <span className="pr-5 whitespace-pre">{text || ' '}</span>
                </div>
              );
            })
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
