import { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, ImagePlus, Loader2, TriangleAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import { ATTACHMENT_MAX_BYTES, type Attachment } from '@worklyn/shared';
import { Button } from '@/components/ui/button';
import { useUploadAttachment } from '@/lib/queries';
import { cn } from '@/lib/utils';

/* ---------- Attachments in chat (D71) ---------- */

const MAX_FILES = 8;

export interface ComposerFile {
  key: string;
  name: string;
  size: number;
  /** Object URL for image previews. */
  preview: string | null;
  status: 'uploading' | 'ready' | 'error';
  attachment: Attachment | null;
  /** What it belongs to, when one message is about several things. */
  group?: string;
}

const formatSize = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${Math.round(n / 1024)} KB`
      : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Files waiting in the composer: uploaded as soon as they are added. */
export function useComposerFiles() {
  const upload = useUploadAttachment();
  const [files, setFiles] = useState<ComposerFile[]>([]);
  const urls = useRef<string[]>([]);

  useEffect(
    () => () => {
      for (const u of urls.current) URL.revokeObjectURL(u);
    },
    [],
  );

  const add = useCallback(
    (list: FileList | File[], group?: string) => {
      const incoming = [...list];
      setFiles((current) => {
        const room = MAX_FILES - current.length;
        if (incoming.length > room) toast.error(`Up to ${MAX_FILES} files per message`);
        const accepted: ComposerFile[] = [];
        for (const file of incoming.slice(0, Math.max(0, room))) {
          if (file.size > ATTACHMENT_MAX_BYTES) {
            toast.error(`${file.name || 'That file'} is larger than 8 MB`);
            continue;
          }
          const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
          const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
          if (preview) urls.current.push(preview);
          accepted.push({
            key,
            name: file.name || 'pasted-image.png',
            size: file.size,
            preview,
            status: 'uploading',
            attachment: null,
            group,
          });
          // Not mutate's callbacks: with several files at once, only the last one's would run.
          upload.mutateAsync(file).then(
            (attachment) =>
              setFiles((fs) =>
                fs.map((f) => (f.key === key ? { ...f, status: 'ready', attachment } : f)),
              ),
            () => setFiles((fs) => fs.map((f) => (f.key === key ? { ...f, status: 'error' } : f))),
          );
        }
        return [...current, ...accepted];
      });
    },
    [upload],
  );

  const remove = (key: string) => setFiles((fs) => fs.filter((f) => f.key !== key));
  const clear = () => setFiles([]);
  const ready = files.flatMap((f) => (f.attachment ? [f.attachment.id] : []));
  const uploading = files.some((f) => f.status === 'uploading');
  return { files, add, remove, clear, ready, uploading };
}

/** Pick files for a message; with `label`, a button with words. */
export function AttachButton({ onAdd, label }: { onAdd: (files: File[]) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) onAdd([...e.target.files]);
          e.target.value = '';
        }}
      />
      <Button
        type="button"
        variant={label ? 'outline' : 'ghost'}
        size={label ? 'default' : 'icon-sm'}
        aria-label={label ?? 'Add a picture or file'}
        title="Add a picture or file. You can also paste or drop it"
        className={label ? undefined : 'rounded-full text-muted-foreground hover:text-foreground'}
        onClick={() => input.current?.click()}
      >
        <ImagePlus className="size-4" />
        {label}
      </Button>
    </>
  );
}

export function ComposerFiles({
  files,
  onRemove,
}: {
  files: ComposerFile[];
  onRemove: (key: string) => void;
}) {
  if (files.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2 px-1 pt-1 pb-2">
      {files.map((f) => (
        <div
          key={f.key}
          className={cn(
            'group relative flex items-center gap-2 rounded-xl border bg-background/60',
            f.preview ? 'h-14 w-14 overflow-hidden' : 'h-14 max-w-60 px-3',
            f.status === 'error' && 'border-destructive/50',
          )}
          title={f.name}
        >
          {f.preview ? (
            <img src={f.preview} alt={f.name} className="h-full w-full object-cover" />
          ) : (
            <>
              <FileText className="h-5 w-5 shrink-0 text-muted-foreground" strokeWidth={1.6} />
              <div className="min-w-0">
                <div className="truncate text-xs font-medium">{f.name}</div>
                <div className="text-[11px] text-muted-foreground">{formatSize(f.size)}</div>
              </div>
            </>
          )}
          {f.status !== 'ready' && (
            <span className="absolute inset-0 flex items-center justify-center bg-background/60">
              {f.status === 'uploading' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <TriangleAlert className="h-4 w-4 text-destructive" />
              )}
            </span>
          )}
          <button
            type="button"
            aria-label={`Remove ${f.name}`}
            onClick={() => onRemove(f.key)}
            className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-background opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Attachments shown on a sent message. */
export function MessageAttachments({ attachments }: { attachments: Attachment[] }) {
  if (attachments.length === 0) return null;
  const images = attachments.filter((a) => /^image\/(png|jpe?g|gif|webp)$/i.test(a.mime));
  const others = attachments.filter((a) => !images.includes(a));
  return (
    <div className="flex max-w-[85%] flex-col items-end gap-2">
      {images.length > 0 && (
        <div className="flex flex-wrap justify-end gap-2">
          {images.map((a) => (
            <a key={a.id} href={`/api/attachments/${a.id}`} target="_blank" rel="noreferrer">
              <img
                src={`/api/attachments/${a.id}`}
                alt={a.name}
                className="max-h-56 max-w-64 rounded-2xl border object-cover"
              />
            </a>
          ))}
        </div>
      )}
      {others.map((a) => (
        <a
          key={a.id}
          href={`/api/attachments/${a.id}`}
          className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm transition-colors hover:bg-accent/50"
        >
          <FileText className="h-4 w-4 text-muted-foreground" strokeWidth={1.6} />
          <span className="truncate">{a.name}</span>
          <span className="text-xs text-muted-foreground">{formatSize(a.size)}</span>
        </a>
      ))}
    </div>
  );
}
