import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { ArrowUp, History, Loader2, Plus, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ComposerFiles, useComposerFiles } from './attachments';

/**
 * The message box of a design chat (an agent or an automation): attach files (+, paste or
 * drop) such as a spec or a screenshot, pick the AI, send or stop. The same feel as a chat.
 */
export function DesignComposer({
  value,
  onChange,
  onSubmit,
  busy,
  pendingTaskId,
  onStop,
  placeholder,
  ariaLabel,
  inputRef,
  tools,
  saved,
}: {
  value: string;
  onChange: (text: string) => void;
  /** Send the text and the uploaded files; resolves true once sent. */
  onSubmit: (text: string, attachmentIds: string[]) => Promise<boolean>;
  busy: boolean;
  /** The answer being written, so it can be stopped. */
  pendingTaskId: string | null;
  onStop: (taskId: string) => void;
  placeholder: string;
  ariaLabel: string;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Pickers shown beside the + (project, AI). */
  tools?: ReactNode;
  /** The chat exists: say it is kept in Recents. */
  saved: boolean;
}) {
  const attach = useComposerFiles();
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const canSend = (!!value.trim() || attach.ready.length > 0) && !busy && !attach.uploading;

  const submit = async () => {
    if (!canSend) return;
    const files = attach.ready;
    if (await onSubmit(value, files)) attach.clear();
  };

  return (
    <div className="border-t p-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          if (e.dataTransfer.files.length) {
            e.preventDefault();
            attach.add(e.dataTransfer.files);
          }
          setDragging(false);
        }}
        className={cn(
          'rounded-2xl border bg-background/60 px-1.5 pt-1.5 transition-colors focus-within:border-foreground/20',
          dragging && 'border-primary/40 bg-primary/5',
        )}
      >
        <ComposerFiles files={attach.files} onRemove={attach.remove} />
        <textarea
          ref={inputRef}
          value={value}
          autoFocus
          rows={2}
          maxLength={20_000}
          aria-label={ariaLabel}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault();
              attach.add(e.clipboardData.files);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
          className="block max-h-40 min-h-14 w-full resize-none bg-transparent px-2.5 pt-1.5 text-sm outline-none [field-sizing:content] placeholder:text-muted-foreground"
        />
        <div className="flex items-center gap-2 px-1 pb-2">
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) attach.add(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            aria-label="Attach files"
            title="Attach files, like a spec or a screenshot (or paste / drop them)"
            onClick={() => fileInput.current?.click()}
            className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Plus className="size-4" />
          </button>
          {tools}
          <div className="ml-auto">
            {pendingTaskId ? (
              <Button
                type="button"
                size="icon"
                variant="outline"
                aria-label="Stop"
                className="size-8 rounded-full"
                onClick={() => onStop(pendingTaskId)}
              >
                <Square className="size-3 fill-current" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon"
                aria-label="Send"
                disabled={!canSend}
                className="size-8 rounded-full"
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ArrowUp className="size-4" />
                )}
              </Button>
            )}
          </div>
        </div>
      </form>
      {saved && (
        <p className="mt-2 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
          <History className="size-3" aria-hidden />
          Saved in Recents: close this and pick it up any time.
        </p>
      )}
    </div>
  );
}
