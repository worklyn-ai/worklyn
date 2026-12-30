import { ProjectName, projectOption } from '@/components/projects/project-mark';
import { useState } from 'react';
import { MessageSquarePlus } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { ChatPanel, type AskingCards } from '@/components/chat/chat-panel';
import { DraftPane } from '@/components/requests/draft-pane';
import { DraftChip, RequestDraftCard } from '@/components/requests/request-draft-card';
import { ExistingRequestCard, RequestSplitCard } from '@/components/requests/request-split-card';
import { EmptyMark } from '@/components/effects/empty-mark';
import { Pick } from '@/components/ui/select';
import { useConversation } from '@/lib/queries';
import { useRequestProjects } from '@/lib/requests';

const CARDS: AskingCards = {
  Request: RequestDraftCard,
  Draft: DraftChip,
  Split: RequestSplitCard,
  Existing: ExistingRequestCard,
};

/** The Business view's chat (D218): the same chat, asking in plain words. */
export function RequestChatPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  // From the Drafts page: the draft that was picked there.
  const wanted = useSearchParams()[0].get('draft');
  const projects = useRequestProjects();
  const [picked, setPicked] = useState('');
  const chat = useConversation(id ?? null).data;
  const current = chat?.conversation;
  const drafts = (chat?.messages ?? []).flatMap((m) => (m.draft ? [m.draft] : []));
  const newest = drafts.at(-1);
  const pending = chat?.messages.find((m) => m.status === 'pending');
  // A new draft opens by itself where there is room beside the chat; a closed one stays closed.
  const [seen, setSeen] = useState<string | null>(null);
  const [shownId, setShownId] = useState<string | null>(null);
  if (newest && newest.id !== seen) {
    setSeen(newest.id);
    const start = seen === null && drafts.some((d) => d.id === wanted) ? wanted : null;
    if (start) setShownId(start);
    else if (window.matchMedia('(min-width: 1024px)').matches || shownId) setShownId(newest.id);
  }
  const shown = drafts.find((d) => d.id === shownId);
  const list = projects.data ?? [];
  const projectId = current?.projectId ?? (picked || list[0]?.id || '');
  const name = current?.projectName ?? list.find((p) => p.id === projectId)?.name;

  if (projects.isSuccess && list.length === 0) {
    return (
      <div className="flex min-h-[calc(100dvh-8rem)] flex-col items-center justify-center gap-5 px-4 text-center">
        <EmptyMark icon={MessageSquarePlus} />
        <div>
          <h1 className="text-lg font-semibold">No project is open for you yet</h1>
          <p className="mt-1 text-sm text-muted-foreground">Ask a workspace owner to add you.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-[calc(100dvh-3.8rem)]">
      {projectId && (
        <ChatPanel
          key={id ?? `new-${projectId}`}
          asking
          onDraft={setShownId}
          cards={CARDS}
          conversationId={id ?? null}
          projectId={projectId}
          {...(name && { projectName: name })}
          onConversation={(newId) => void navigate(`/chat/${newId}`, { replace: true })}
          toolbarStart={
            current || list.length < 2 ? (
              <span className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
                {name && <ProjectName id={projectId} name={name} />}
              </span>
            ) : (
              <Pick
                size="sm"
                aria-label="Project"
                value={projectId}
                onChange={setPicked}
                options={list.map((p) => projectOption(p))}
                className="h-8 rounded-full text-xs"
              />
            )
          }
          className="min-w-0 flex-1"
        />
      )}
      {id && shown && (
        <DraftPane
          conversationId={id}
          drafts={drafts}
          shown={shown}
          busy={!!pending}
          taskId={pending?.taskId ?? null}
          onShow={setShownId}
          onClose={() => setShownId(null)}
        />
      )}
    </div>
  );
}
