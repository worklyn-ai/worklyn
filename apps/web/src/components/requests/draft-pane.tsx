import { useCallback, useMemo, useState } from 'react';
import { Check, Loader2, Maximize2, Minimize2, MousePointerClick, Shuffle, X } from 'lucide-react';
import { toast } from 'sonner';
import type { RequestDraftView } from '@worklyn/shared';
import { useComposerFiles } from '@/components/chat/attachments';
import { useDrawing } from '@/components/chat/drawing';
import { Button } from '@/components/ui/button';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { changesMessage, type DraftPlace, MAX_PLACES } from '@/lib/draft-changes';
import { useSendMessage } from '@/lib/queries';
import { useConfirmDraft } from '@/lib/requests';
import { cn } from '@/lib/utils';
import { DraftChanges } from './draft-changes';
import { DraftFrame, firstView, useWholeWindow, type DraftView, type Picked } from './draft-frame';

/** The draft beside the chat (D219): look at it, click through it, point at it, confirm it. */
export function DraftPane({
  conversationId,
  drafts,
  shown,
  busy,
  taskId,
  onShow,
  onClose,
}: {
  conversationId: string;
  /** Oldest first. */
  drafts: RequestDraftView[];
  shown: RequestDraftView;
  /** The AI is answering: nothing can be sent now. */
  busy: boolean;
  /** The answer being written, to show when it draws the next version. */
  taskId: string | null;
  onShow: (id: string) => void;
  onClose: () => void;
}) {
  const send = useSendMessage();
  const confirm = useConfirmDraft();
  const { full, toggle, place } = useWholeWindow();
  const [view, setView] = useState<DraftView>(firstView);
  const [pointing, setPointing] = useState(false);
  const [places, setPlaces] = useState<DraftPlace[]>([]);
  /** The version they were clicked in: another one may come while the notes are written. */
  const [clickedIn, setClickedIn] = useState(shown);
  const here = !places.length || clickedIn.id === shown.id;
  /** The place clicked last; clicking it again goes back to its note. */
  const [focus, setFocus] = useState({ path: '', at: 0 });
  const [screen, setScreen] = useState('');
  const drawing = useDrawing(taskId);
  const attach = useComposerFiles();
  const waiting = busy || send.isPending || confirm.isPending;

  // Only when the places change, not at every letter of a note.
  const paths = places.map((p) => p.path).join(' ');
  const marks = useMemo(() => (paths && here ? paths.split(' ') : []), [paths, here]);
  const pick = useCallback(
    (p: Picked) => {
      setPlaces((all) => {
        if (all.some((x) => x.path === p.path)) return all;
        if (all.length < MAX_PLACES) return [...all, { ...p, text: '' }];
        toast.error(`Up to ${MAX_PLACES} places at once`);
        return all;
      });
      setClickedIn(shown);
      setFocus((f) => ({ path: p.path, at: f.at + 1 }));
    },
    [shown],
  );
  const say = async (content: string, attachmentIds: string[] = []) => {
    try {
      await send.mutateAsync({ id: conversationId, input: { content, attachmentIds } });
      return true;
    } catch (err) {
      toast.error(errorMessage(err));
      return false;
    }
  };
  const stop = () => {
    setPlaces([]);
    setPointing(false);
    attach.clear();
  };
  const sendChanges = async () => {
    // The files go along in this order, so each place can name its own.
    const files = attach.files.filter((f) => f.attachment);
    const content = changesMessage(places, {
      version: drafts.length > 1 ? clickedIn.version : undefined,
      files: places.map((p) => files.flatMap((f, i) => (f.group === p.path ? [i + 1] : []))),
    });
    if (await say(content, attach.ready)) stop();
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
      <div className="relative flex min-h-0 flex-1 flex-col">
        {drawing && (
          <span
            aria-hidden
            className="page-progress absolute inset-x-0 top-0 h-0.5 overflow-hidden"
          />
        )}
        <DraftFrame
          key={shown.id}
          draft={shown}
          pointing={pointing && here && !waiting}
          marks={marks}
          onPick={pick}
          screen={screen}
          onScreen={setScreen}
          view={view}
          onView={setView}
          className="flex-1 p-4"
        />
      </div>
      <footer className="border-t px-4 py-3">
        {places.length > 0 ? (
          <DraftChanges
            places={places}
            attach={attach}
            pointing={pointing}
            focus={focus}
            sending={send.isPending}
            waiting={waiting}
            elsewhere={here ? null : clickedIn.version}
            onText={(path, text) =>
              setPlaces((all) => all.map((p) => (p.path === path ? { ...p, text } : p)))
            }
            onRemove={(path) => {
              attach.files.filter((f) => f.group === path).forEach((f) => attach.remove(f.key));
              setPlaces((all) => all.filter((p) => p.path !== path));
            }}
            onPointing={() => setPointing((p) => !p)}
            onCancel={stop}
            onSend={() => void sendChanges()}
          />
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
                {drawing ? 'Drawing the new version…' : 'The AI is working'}
              </span>
            )}
          </div>
        )}
      </footer>
    </aside>,
  );
}
