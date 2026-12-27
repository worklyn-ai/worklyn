import { projectOption } from '@/components/projects/project-mark';
import { useState } from 'react';
import { ArrowUp, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { AgentAvatar } from '@/components/agent-avatar';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Pick } from '@/components/ui/select';
import { readLastChatAi } from '@/lib/ai-pref';
import { errorMessage } from '@/lib/api';
import { readDraft, writeDraft } from '@/lib/drafts';
import { useCreateConversation, useSendMessage, useWorkProjects } from '@/lib/queries';

const DRAFT = 'quick';
const LAST = 'worklyn.quick.project';

/** Ask without leaving what you do: a new chat, sent from one line (D231). */
export function QuickAsk({
  open,
  onOpenChange,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSent: (path: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-auto bottom-16 translate-y-0 gap-2 p-2.5 sm:max-w-xl"
      >
        <DialogTitle className="sr-only">Quick ask</DialogTitle>
        <DialogDescription className="sr-only">Starts a new chat</DialogDescription>
        <Line
          onSent={(path) => {
            onOpenChange(false);
            onSent(path);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

export function Line({ onSent }: { onSent: (path: string) => void }) {
  const projects = useWorkProjects().data ?? [];
  const create = useCreateConversation();
  const send = useSendMessage();
  const [text, setText] = useState(() => readDraft(DRAFT));
  const [chosen, setChosen] = useState(() => localStorage.getItem(LAST) ?? '');
  const project = projects.find((p) => p.id === chosen) ?? projects[0];
  const busy = create.isPending || send.isPending;

  const submit = async () => {
    const content = text.trim();
    if (!content || !project || busy) return;
    try {
      const chat = await create.mutateAsync({ projectId: project.id });
      await send.mutateAsync({
        id: chat.id,
        input: { content, mode: 'ask', role: 'manager', attachmentIds: [], ai: readLastChatAi() },
      });
      writeDraft(DRAFT, '');
      onSent(`/chat/${chat.id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  if (!project) {
    return <p className="p-3 text-sm text-muted-foreground">Add a project first, then ask.</p>;
  }
  return (
    <>
      <div className="flex items-center gap-2 px-1">
        <AgentAvatar role="manager" state={busy ? 'thinking' : 'idle'} size={24} />
        <Pick
          size="sm"
          aria-label="Project"
          value={project.id}
          onChange={(id) => {
            setChosen(id);
            localStorage.setItem(LAST, id);
          }}
          options={projects.map((p) => projectOption(p))}
          className="h-7 border-0 bg-transparent text-xs"
        />
        <kbd className="ml-auto px-1 font-mono text-[10px] text-muted-foreground">Esc</kbd>
      </div>
      <div className="flex items-end gap-2 rounded-xl border p-2 transition-colors focus-within:border-foreground/30">
        <textarea
          autoFocus
          rows={2}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            writeDraft(DRAFT, e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void submit();
          }}
          placeholder="Ask, or say what should be done"
          aria-label="Your question"
          className="max-h-60 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-1 text-[15px] outline-none placeholder:text-muted-foreground"
        />
        <button
          type="button"
          aria-label="Send"
          disabled={!text.trim() || busy}
          onClick={() => void submit()}
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-opacity disabled:opacity-25"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
        </button>
      </div>
    </>
  );
}
