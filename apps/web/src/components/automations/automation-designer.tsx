import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Check, Clock, Loader2, Sparkles, Terminal } from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  AUTO_AI,
  describeTrigger,
  type AiChoice,
  type AutomationDraft,
  type ChatMessage,
} from '@worklyn/shared';
import { AiPicker } from '@/components/ai/ai-picker';
import { MessageAttachments } from '@/components/chat/attachments';
import { DesignComposer } from '@/components/chat/design-composer';
import { Markdown } from '@/components/chat/markdown';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { useLiveText } from '@/lib/live-text';
import {
  useConversation,
  useCreateConversation,
  useSendMessage,
  useTaskAction,
} from '@/lib/queries';
import { describeSteps } from './recipes';
import { meta } from './flow-builder';

const EXAMPLES = [
  'Run the tests every night and fix them if they fail',
  'Every Monday, tell me which packages are out of date',
  'Each weekday at 9, summarize what changed yesterday',
  'Check the build every hour during the day',
];

const withoutDraft = (text: string) => text.replace(/```worklyn-proposal[\s\S]*$/i, '').trim();

function latestDraft(messages: ChatMessage[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.proposal?.kind === 'automation') return { draft: m.proposal.automation, message: m };
  }
  return null;
}

/**
 * Describe an automation in a sentence (D110). The AI glances at the project to get commands
 * right and answers with a draft; "Review" hands it to the form. Nothing runs from here.
 */
export function AutomationDesigner({
  projectId,
  projectPicker,
  onUse,
  onConversation,
}: {
  projectId: string;
  /** Told when the chat is created: it is kept in Recents. */
  onConversation?: (id: string) => void;
  /** Shown until the first message, to choose which project the AI reads. */
  projectPicker: React.ReactNode;
  onUse: (draft: AutomationDraft, messageId: string) => void;
}) {
  const createConversation = useCreateConversation();
  const send = useSendMessage();
  const cancel = useTaskAction('cancel');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversation = useConversation(conversationId);
  const [text, setText] = useState('');
  // The AI that drafts it, like the agent designer (D111).
  const [ai, setAi] = useState<AiChoice>(AUTO_AI);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  const messages = conversation.data?.messages ?? [];
  const pending = messages.find((m) => m.role === 'assistant' && m.status === 'pending');
  const busy = !!pending || send.isPending || createConversation.isPending;
  const latest = latestDraft(messages);

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, pending?.id]);

  const submit = async (content: string, attachmentIds: string[]) => {
    const body = content.trim();
    if ((!body && attachmentIds.length === 0) || busy || !projectId) return false;
    setText('');
    try {
      let id = conversationId;
      if (!id) {
        id = (await createConversation.mutateAsync({ projectId, purpose: 'automation' })).id;
        setConversationId(id);
        onConversation?.(id);
      }
      await send.mutateAsync({ id, input: { content: body, mode: 'ask', ai, attachmentIds } });
      return true;
    } catch (err) {
      setText(body);
      toast.error(errorMessage(err));
      return false;
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
        {messages.length === 0 ? (
          <div className="m-auto flex max-w-md flex-col items-center text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400/30 to-primary/20 ring-1 ring-amber-400/30">
              <Sparkles className="size-5 text-amber-600 dark:text-amber-300" aria-hidden />
            </span>
            <p className="mt-4 text-lg font-semibold tracking-tight">Say what should happen</p>
            <p className="mt-1 text-sm text-muted-foreground">
              In your own words. The AI looks at your project to get the commands right; you check
              everything before it is saved.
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
        ariaLabel="Describe the automation"
        placeholder={
          latest ? 'Tell the AI what to change…' : 'What should run by itself, and when?'
        }
        saved={!!conversationId}
        tools={
          <>
            {!conversationId && projectPicker}
            <AiPicker
              value={ai}
              onChange={setAi}
              title="AI that drafts the automation"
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
  const draft = m.proposal?.kind === 'automation' ? m.proposal.automation : null;
  return (
    <div className="flex flex-col gap-3">
      {m.content && m.content !== '…' && (
        <div className="text-sm">
          <Markdown text={m.content} />
        </div>
      )}
      {draft &&
        (isLatestDraft ? (
          <DraftCard draft={draft} onReview={onUse} created={!!m.proposalResult?.automationId} />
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

export function DraftCard({
  draft,
  onReview,
  created = false,
  disabledReason,
}: {
  draft: AutomationDraft;
  onReview: () => void;
  /** An automation was already made from it. */
  created?: boolean;
  disabledReason?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="rounded-2xl border bg-card/80 p-4 shadow-xs"
    >
      <p className="font-semibold tracking-tight">{draft.name}</p>
      <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
        <Clock className="size-3.5 shrink-0" aria-hidden />
        {describeTrigger(draft.schedule, draft.event)}
      </p>
      <p className="mt-1 text-sm">
        {draft.flow
          ? `A flow: ${draft.flow.map((st) => meta(st.kind).label).join(' → ')}`
          : describeSteps(draft.check, draft.action)}
      </p>
      {draft.check && (
        <p className="mt-2 flex items-center gap-2 overflow-hidden rounded-lg bg-muted/70 px-2.5 py-1.5 font-mono text-xs">
          <Terminal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">{draft.check.command}</span>
        </p>
      )}
      {created ? (
        <Link
          to="/automations"
          className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-600 underline-offset-4 hover:underline dark:text-emerald-400"
        >
          <Check className="size-4" aria-hidden />
          Created: see it on the Automations page
        </Link>
      ) : disabledReason ? (
        <p className="mt-3 text-xs text-muted-foreground">{disabledReason}</p>
      ) : (
        <Button size="sm" className="mt-3" onClick={onReview}>
          Review and save
          <ArrowRight className="size-3.5" />
        </Button>
      )}
    </motion.div>
  );
}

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
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          {drafting ? 'Drafting the automation…' : shown ? 'Writing…' : 'Looking at your project…'}
        </motion.p>
      </AnimatePresence>
    </div>
  );
}
