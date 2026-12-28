import { useCallback, useState } from 'react';
import { Check, Loader2, Maximize2, Minimize2, MousePointerClick, Shuffle, X } from 'lucide-react';
import { toast } from 'sonner';
import type { RequestDraftView } from '@worklyn/shared';
import { AttachButton, ComposerFiles, useComposerFiles } from '@/components/chat/attachments';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { useSendMessage } from '@/lib/queries';
import { useConfirmDraft } from '@/lib/requests';
import { cn } from '@/lib/utils';
import { DraftFrame, firstView, useWholeWindow, type DraftView, type Picked } from './draft-frame';

/** The draft beside the chat (D219): look at it, click through it, point at it, confirm it. */
export function DraftPane({
  conversationId,
  drafts,
  shown,
  busy,
  onShow,
  onClose,
}: {
  conversationId: string;
  /** Oldest first. */
  drafts: RequestDraftView[];
  shown: RequestDraftView;
  /** The AI is answering: nothing can be sent now. */
  busy: boolean;
  onShow: (id: string) => void;
  onClose: () => void;
}) {
  const send = useSendMessage();
  const confirm = useConfirmDraft();
  const { full, toggle, place } = useWholeWindow();
  const [view, setView] = useState<DraftView>(firstView);
  const [pointing, setPointing] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [screen, setScreen] = useState('');
  const [change, setChange] = useState('');
  const attach = useComposerFiles();
  const nothing = !change.trim() && !attach.ready.length;
  const waiting = busy || send.isPending || confirm.isPending;

  const pick = useCallback((p: Picked) => {
    setPicked(p);
    setPointing(false);
  }, []);
  const say = async (content: string, attachmentIds: string[] = []) => {
    try {
      await send.mutateAsync({ id: conversationId, input: { content, attachmentIds } });
      return true;
    } catch (err) {
      toast.error(errorMessage(err));
      return false;
    }
  };
  const sendChange = async () => {
    if (!picked || waiting || attach.uploading || nothing) return;
    const where = [
      picked.label && `“${picked.label}”`,
      picked.screen && `on the screen “${picked.screen}”`,
    ]
      .filter(Boolean)
      .join(' ');
    const version = drafts.length > 1 ? ` (version ${shown.version})` : '';
    const wish = change.trim() || 'Make it like the picture.';
    if (await say(`Draft${version}${where && `, ${where}`}: ${wish}`, attach.ready)) {
      setPicked(null);
      setChange('');
      attach.clear();
    }
  };
  const accept = async () => {
    try {
      await confirm.mutateAsync(shown.id);
    } catch (err) {
      toast.error(errorMessage(err));
      return;
    }
    await say(`I confirm version ${shown.version} of the draft. Please write the request.`);
  };

  return place(
    <aside
      aria-label="Draft"
      className={cn(
        'flex min-h-0 flex-col bg-background',
        full
          ? 'fixed inset-0 z-50'
          : 'max-lg:fixed max-lg:inset-0 max-lg:z-50 lg:w-[52%] lg:shrink-0 lg:border-l',
      )}
    >
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{shown.title}</p>
        {drafts.length > 1 && (
          <Pick
            size="sm"
            aria-label="Version"
            value={shown.id}
            onChange={onShow}
            options={[...drafts].reverse().map((d) => ({
              value: d.id,
              label: `Version ${d.version}${d.confirmed ? ', confirmed' : ''}`,
            }))}
            className="h-8 w-auto text-xs"
          />
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-8 max-lg:hidden"
          aria-label={full ? 'Leave full screen' : 'Full screen'}
          onClick={toggle}
        >
          {full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Close the draft"
          onClick={onClose}
        >
          <X className="size-4" />
        </Button>
      </header>
      <DraftFrame
        key={shown.id}
        draft={shown}
        pointing={pointing}
        onPick={pick}
        screen={screen}
        onScreen={setScreen}
        view={view}
        onView={setView}
        className="flex-1 p-4"
      />
      <footer className="border-t px-4 py-3">
        {picked ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void sendChange();
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              attach.add(e.dataTransfer.files);
            }}
            onPaste={(e) => {
              if (!e.clipboardData.files.length) return;
              e.preventDefault();
              attach.add(e.clipboardData.files);
            }}
          >
            <label htmlFor="draft-change" className="truncate text-sm">
              What should change{picked.label ? ` at “${picked.label}”` : ' here'}?
            </label>
            <ComposerFiles files={attach.files} onRemove={attach.remove} />
            <div className="flex items-center gap-2">
              <AttachButton onAdd={attach.add} />
              <Input
                id="draft-change"
                autoFocus
                maxLength={1000}
                value={change}
                onChange={(e) => setChange(e.target.value)}
              />
              <Button type="submit" disabled={waiting || attach.uploading || nothing}>
                {send.isPending && <Loader2 className="size-4 animate-spin" />}
                Send
              </Button>
              <Button type="button" variant="ghost" onClick={() => setPicked(null)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {shown.confirmed ? (
              <span className="inline-flex h-8 items-center gap-1.5 px-1 text-sm">
                <Check className="size-4 text-success" />
                Confirmed
              </span>
            ) : (
              <Button size="sm" disabled={waiting} onClick={() => void accept()}>
                {confirm.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Check className="size-3.5" />
                )}
                Confirm this draft
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              aria-pressed={pointing}
              disabled={waiting}
              onClick={() => setPointing((p) => !p)}
            >
              <MousePointerClick className="size-3.5" />
              {pointing ? 'Stop pointing' : 'Point and change'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={waiting}
              onClick={() => void say('Show me another option for this draft.')}
            >
              <Shuffle className="size-3.5" />
              Another option
            </Button>
            {busy && (
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin" />
                The AI is working
              </span>
            )}
          </div>
        )}
      </footer>
    </aside>,
  );
}
