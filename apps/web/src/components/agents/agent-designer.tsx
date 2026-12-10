import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FolderGit2, Loader2, PencilLine, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { AUTO_AI, type AgentDraft, type AiChoice, type ChatMessage } from '@worklyn/shared';
import { AiPicker } from '@/components/ai/ai-picker';
import { MessageAttachments } from '@/components/chat/attachments';
import { DesignComposer } from '@/components/chat/design-composer';
import { Markdown } from '@/components/chat/markdown';
import { Button } from '@/components/ui/button';
import { Pick } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { useLiveText } from '@/lib/live-text';
import {
  useConversation,
  useCreateConversation,
  useWorkProjects,
  useSendMessage,
  useTaskAction,
} from '@/lib/queries';
import { cn } from '@/lib/utils';
import { AgentDraftCard } from './agent-draft-card';

const EXAMPLES = [
  'Reviews pull requests for security issues',
  'Writes tests for new code',
  'Keeps the docs in sync with the code',
  'Plans database changes safely',
];

const PROJECT_KEY = 'worklyn:agent-design-project';

/** The draft block is shown as a card, not as text being written. */
const withoutDraft = (text: string) => text.replace(/```worklyn-proposal[\s\S]*$/i, '').trim();

/** The newest agent draft in the conversation, with the message it came from. */
function latestDraft(messages: ChatMessage[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.proposal?.kind === 'agent') return { draft: m.proposal.agent, message: m };
  }
  return null;
}

/**
 * Design an agent by talking with the AI (D100). It reads the chosen project to tailor the
 * agent and answers with a draft; each reply refines it. "Review and create" hands the draft
 * to the agent form: nothing is created until a person checks it there.
 */
export function AgentDesigner({
  onUse,
  onManual,
  onDraft,
}: {
  onUse: (draft: AgentDraft, messageId: string) => void;
  onManual: () => void;
  /** The newest draft, so the sheet header can show it. */
  onDraft?: (draft: AgentDraft | null) => void;
}) {
  const projects = useWorkProjects();
  const createConversation = useCreateConversation();
  const send = useSendMessage();
  const cancel = useTaskAction('cancel');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversation = useConversation(conversationId);
  const [text, setText] = useState('');
  const [ai, setAi] = useState<AiChoice>(AUTO_AI);
  const [projectId, setProjectId] = useState<string>(() => localStorage.getItem(PROJECT_KEY) ?? '');
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  const list = projects.data ?? [];
  const project = list.find((p) => p.id === projectId) ?? list[0];
  const messages = conversation.data?.messages ?? [];
  const pending = messages.find((m) => m.role === 'assistant' && m.status === 'pending');
  const busy = !!pending || send.isPending || createConversation.isPending;
  const latest = latestDraft(messages);

  useEffect(() => onDraft?.(latest?.draft ?? null), [latest?.message.id, onDraft]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, pending?.id]);

  const submit = async (content: string, attachmentIds: string[]) => {
    const body = content.trim();
    if ((!body && attachmentIds.length === 0) || busy || !project) return false;
    setText('');
    try {
      let id = conversationId;
      if (!id) {
        id = (await createConversation.mutateAsync({ projectId: project.id, purpose: 'agent' })).id;
        setConversationId(id);
        localStorage.setItem(PROJECT_KEY, project.id);
      }
      await send.mutateAsync({ id, input: { content: body, mode: 'ask', ai, attachmentIds } });
      return true;
    } catch (err) {
      setText(body);
      toast.error(errorMessage(err));
      return false;
    }
  };

  if (projects.isPending) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!project) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <FolderGit2 className="size-8 text-muted-foreground" aria-hidden />
        <p className="font-medium">Add a project first</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          The AI reads a project to tailor the agent to your code. You can also set one up yourself.
        </p>
        <Button variant="outline" onClick={onManual}>
          <PencilLine className="size-4" />
          Set up yourself
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
        {messages.length === 0 ? (
          <div className="m-auto flex max-w-md flex-col items-center text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/25 to-teal-400/20 ring-1 ring-primary/20">
              <Sparkles className="size-5 text-primary" aria-hidden />
            </span>
            <p className="mt-4 text-lg font-semibold tracking-tight">Describe the agent you want</p>
            <p className="mt-1 text-sm text-muted-foreground">
              The AI drafts it from your words and your project. You check everything before it is
              created.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {EXAMPLES.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => {
                    setText(e);
                    input.current?.focus();
                  }}
                  className="rounded-full border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  {e}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <Turn
              key={m.id}
              m={m}
              isLatestDraft={latest?.message.id === m.id}
              onUse={() => latest && onUse(latest.draft, latest.message.id)}
            />
          ))
        )}
        <div ref={end} />
      </div>

      <DesignComposer
        value={text}
        onChange={setText}
        onSubmit={submit}
        busy={busy}
        pendingTaskId={pending?.taskId ?? null}
        onStop={(id) => cancel.mutate(id)}
        inputRef={input}
        ariaLabel="Describe the agent"
        placeholder={
          latest
            ? 'Tell the AI what to change…'
            : 'What should this agent do? Be as specific as you like…'
        }
        saved={!!conversationId}
        tools={
          <>
            {list.length > 1 && !conversationId ? (
              <Pick
                size="sm"
                aria-label="Project the AI reads"
                value={project.id}
                onChange={setProjectId}
                options={list.map((p) => ({ value: p.id, label: `Reads ${p.name}` }))}
                className="h-7 w-auto rounded-full text-xs"
              />
            ) : (
              <span className="inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs text-muted-foreground">
                <FolderGit2 className="size-3.5" aria-hidden />
                Reads {project.name}
              </span>
            )}
            <AiPicker
              value={ai}
              onChange={setAi}
              title="AI that drafts the agent"
              automatic="The workspace's AI"
            />
          </>
        }
      />
    </div>
  );
}

function Turn({
  m,
  isLatestDraft,
  onUse,
}: {
  m: ChatMessage;
  isLatestDraft: boolean;
  onUse: () => void;
}) {
  if (m.role === 'user') {
    return (
      <div className="flex flex-col items-end gap-2">
        <MessageAttachments attachments={m.attachments} />
        {m.content && (
          <div className="max-w-[85%] rounded-3xl bg-muted px-4 py-2.5 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
            {m.content}
          </div>
        )}
      </div>
    );
  }
  if (m.status === 'pending') return <Drafting taskId={m.taskId} />;
  if (m.status === 'failed') {
    return (
      <p className="rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
        {m.error ?? 'The AI could not answer.'} Send your message again to retry.
      </p>
    );
  }
  const draft = m.proposal?.kind === 'agent' ? m.proposal.agent : null;
  return (
    <div className="flex flex-col gap-3">
      {m.content && m.content !== '…' && (
        <div className="text-sm">
          <Markdown text={m.content} />
        </div>
      )}
      {draft &&
        (isLatestDraft ? (
          <AgentDraftCard
            draft={draft}
            onReview={onUse}
            createdAgentId={m.proposalResult?.agentId ?? null}
          />
        ) : (
          <p className="text-xs text-muted-foreground">Earlier draft: {draft.name}</p>
        ))}
      {!draft && (
        <p className="text-xs text-muted-foreground">
          No draft in this reply yet: answer its question, or ask for a draft.
        </p>
      )}
    </div>
  );
}

/** The reply as it is written, without the draft block, and a calm progress line. */
function Drafting({ taskId }: { taskId: string | null }) {
  const live = useLiveText(taskId ?? '');
  const shown = live ? withoutDraft(live) : '';
  const drafting = !!live && /```worklyn-proposal/i.test(live);
  return (
    <div className="flex flex-col gap-2">
      {shown && (
        <div className="text-sm">
          <Markdown text={shown} />
        </div>
      )}
      <AnimatePresence mode="wait">
        <motion.p
          key={drafting ? 'draft' : shown ? 'write' : 'read'}
          initial={{ opacity: 0, y: 3 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          className={cn('flex items-center gap-2 text-xs text-muted-foreground')}
        >
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          {drafting ? 'Drafting the agent…' : shown ? 'Writing…' : 'Looking at your project…'}
        </motion.p>
      </AnimatePresence>
    </div>
  );
}
