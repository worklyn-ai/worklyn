import { useEffect, useRef } from 'react';
import { Loader2, MousePointerClick, X } from 'lucide-react';
import { AttachButton, ComposerFiles, type useComposerFiles } from '@/components/chat/attachments';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { DraftPlace } from '@/lib/draft-changes';

type Attach = ReturnType<typeof useComposerFiles>;

/** The places someone pointed at in a draft, each with its note, sent as one message (D265). */
export function DraftChanges({
  places,
  attach,
  pointing,
  focus,
  sending,
  waiting,
  elsewhere,
  onText,
  onRemove,
  onPointing,
  onCancel,
  onSend,
}: {
  places: DraftPlace[];
  attach: Attach;
  pointing: boolean;
  focus: { path: string; at: number };
  sending: boolean;
  /** The AI is answering: nothing can be sent now. */
  waiting: boolean;
  /** The version the places are in, when another one is shown. */
  elsewhere: number | null;
  onText: (path: string, text: string) => void;
  onRemove: (path: string) => void;
  onPointing: () => void;
  onCancel: () => void;
  onSend: () => void;
}) {
  const inputs = useRef(new Map<string, HTMLInputElement>());
  useEffect(() => {
    const input = inputs.current.get(focus.path);
    input?.focus();
    input?.scrollIntoView({ block: 'nearest' });
  }, [focus]);

  const empty = places.findIndex(
    (p) => !p.text.trim() && !attach.files.some((f) => f.group === p.path && f.attachment),
  );
  const ready = empty < 0 && !waiting && !attach.uploading;
  const several = places.length > 1;

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSend();
      }}
    >
      {/* Three and a half lines, then it scrolls: the draft above keeps its size. */}
      <ol className="-mx-1 flex max-h-37 flex-col gap-1.5 overflow-y-auto p-1">
        {places.map((p, i) => {
          const files = attach.files.filter((f) => f.group === p.path);
          const add = (list: FileList | File[]) => attach.add(list, p.path);
          const name = p.label ? `“${p.label}”` : 'This place';
          return (
            <li
              key={p.path}
              className="flex flex-col gap-1"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                add(e.dataTransfer.files);
              }}
              onPaste={(e) => {
                if (!e.clipboardData.files.length) return;
                e.preventDefault();
                add(e.clipboardData.files);
              }}
            >
              <ComposerFiles files={files} onRemove={attach.remove} />
              <div className="flex items-center gap-1.5">
                <span className="grid size-5.5 shrink-0 place-items-center rounded-full bg-orange-700 text-xs font-semibold text-white tabular-nums">
                  {i + 1}
                </span>
                <span
                  className="w-32 shrink-0 truncate text-sm max-sm:hidden"
                  title={[p.label, p.screen].filter(Boolean).join(', ')}
                >
                  {p.label || 'This place'}
                </span>
                <Input
                  ref={(el) => {
                    if (el) inputs.current.set(p.path, el);
                    else inputs.current.delete(p.path);
                  }}
                  aria-label={`What should change at ${name}`}
                  placeholder="What should change here?"
                  maxLength={1000}
                  value={p.text}
                  onChange={(e) => onText(p.path, e.target.value)}
                />
                <AttachButton onAdd={add} />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove place ${i + 1}`}
                  title="Remove this place"
                  className="rounded-full text-muted-foreground hover:text-foreground"
                  onClick={() => onRemove(p.path)}
                >
                  <X className="size-4" />
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={!ready}>
          {sending && <Loader2 className="size-3.5 animate-spin" />}
          {several ? `Send ${places.length} changes` : 'Send'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={pointing}
          disabled={waiting || elsewhere !== null}
          onClick={onPointing}
        >
          <MousePointerClick className="size-3.5" />
          {pointing ? 'Stop pointing' : 'Add a place'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {elsewhere !== null && (
          <span className="text-xs text-muted-foreground">For version {elsewhere}</span>
        )}
        {several && empty >= 0 && (
          <span className="text-xs text-muted-foreground">Number {empty + 1} needs a note</span>
        )}
      </div>
    </form>
  );
}
