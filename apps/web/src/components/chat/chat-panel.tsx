import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown,
  ArrowUp,
  CalendarSync,
  CircleCheck,
  Check,
  CheckCircle2,
  HelpCircle,
  ExternalLink,
  ListPlus,
  MessageSquare,
  Plus,
  RotateCcw,
  Square,
  Target,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  AGENT_ROLE_LABELS,
  type Plan,
  AUTO_AI,
  aiLabel,
  ENGINES,
  type AgentRole,
  type AiChoice,
  type ChatMessage,
  type ChatProposal,
  joinLinks,
  linksIn,
} from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { ProblemGuard } from '@/components/problem-guard';
import { AgentDraftCard } from '@/components/agents/agent-draft-card';
import { AgentSheet } from '@/components/agents/agent-sheet';
import { AutomationSheet } from '@/components/automations/automation-sheet';
import { DraftCard as AutomationDraftCard } from '@/components/automations/automation-designer';
import { AiLogo } from '@/components/ai/ai-logo';
import { AiPicker } from '@/components/ai/ai-picker';
import { readLastChatAi, writeLastChatAi } from '@/lib/ai-pref';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { readDraft, writeDraft } from '@/lib/drafts';
import { DrawingCard } from '@/components/chat/drawing';
import { blockBeingWritten, hasLostDraft, readable } from '@/lib/answer-text';
import { clearLiveText, useLiveText } from '@/lib/live-text';
import {
  useAcceptProposal,
  useAnswerChoice,
  useProposalAside,
  useAiOverview,
  useConversation,
  useCreateConversation,
  useIsOwner,
  useMe,
  useSendMessage,
  useSetConversationAi,
  useTaskAction,
  useTaskEvents,
} from '@/lib/queries';
import { useStopAnswer } from '@/lib/requests';
import type { DraftChip, RequestDraftCard } from '@/components/requests/request-draft-card';
import type {
  ExistingRequestCard,
  RequestSplitCard,
} from '@/components/requests/request-split-card';
import { useSlashMenu } from './slash-menu';
import { cn } from '@/lib/utils';
import { ComposerFiles, MessageAttachments, useComposerFiles } from './attachments';
import { Markdown } from './markdown';
import { useAgentDirectory } from '@/lib/agent-directory';
import { Pick } from '@/components/ui/select';
import { RunsOn } from '@/components/people/runs-on';

/** What only a chat that asks for work shows (D218, D219); its page brings them along. */
export interface AskingCards {
  Request: typeof RequestDraftCard;
  Draft: typeof DraftChip;
  Split: typeof RequestSplitCard;
  Existing: typeof ExistingRequestCard;
}

const NO_LINKS: string[] = [];

type WorkRole = Exclude<AgentRole, 'manager'>;
const WORK_ROLES: WorkRole[] = ['backend', 'frontend', 'architect', 'qa'];
const VERBS: Record<string, string> = {
  Read: 'Reading',
  Grep: 'Searching',
  Glob: 'Looking through',
  Bash: 'Running',
  PowerShell: 'Running',
};

/** True after a while without a word: a busy computer, or none is on. */
function useSlow(waiting: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setSlow(true), 30_000);
    return () => clearTimeout(t);
  }, [waiting]);
  return waiting && slow;
}

/** While an agent writes its answer: what it is looking at, live. */
function PendingReply({
  taskId,
  onStop,
  asking,
}: {
  taskId: string;
  onStop: () => void;
  asking: boolean;
}) {
  const live = useLiveText(taskId);
  const words = live ? readable(live) : '';
  const block = live ? blockBeingWritten(live) : null;
  const drawing = block === 'draft' || block === 'kit';
  useEffect(() => () => clearLiveText(taskId), [taskId]);
  // Someone asking for work (D218) isn't shown what the agent reads.
  const events = useTaskEvents(taskId, !asking).data?.events ?? [];
  const slow = useSlow(asking && !live);
  const tools = events.flatMap((e) =>
    e.event.type === 'tool_use'
      ? [`${VERBS[e.event.tool] ?? e.event.tool} ${e.event.summary}`]
      : [],
  );
  const stop = (
    <button
      type="button"
      onClick={onStop}
      className="text-xs underline-offset-2 hover:text-foreground hover:underline"
    >
      Stop
    </button>
  );
  // While words stream, the text sits exactly where the finished answer will, with the status
  // underneath like the answer's own footer: nothing jumps when it completes (D95).
  if (live) {
    return (
      <div className="flex gap-3">
        <AgentAvatar role="manager" state="thinking" size={30} badge={false} />
        <div className="min-w-0 flex-1">
          {words && (
            <div className={drawing ? undefined : 'streaming-text'}>
              <Markdown text={words} />
            </div>
          )}
          {drawing ? (
            <DrawingCard text={live} action={stop} />
          ) : (
            <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <motion.span
                animate={{ opacity: [0.4, 1, 0.4] }}
                transition={{ duration: 1.4, repeat: Infinity }}
              >
                Writing…
              </motion.span>
              {stop}
            </p>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-3">
      <AgentAvatar role="manager" state="thinking" size={30} badge={false} />
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <motion.span
            animate={{ opacity: [0.4, 1, 0.4] }}
            transition={{ duration: 1.4, repeat: Infinity }}
          >
            {asking
              ? slow
                ? 'Still working on it. You can close this page, the answer stays here…'
                : 'Looking into it…'
              : tools.length
                ? 'Reading the code…'
                : 'Thinking…'}
          </motion.span>
          {stop}
        </div>
        <AnimatePresence initial={false}>
          {tools.slice(-3).map((t, i) => (
            <motion.div
              key={`${tools.length - 3 + i}-${t}`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              className="mt-1 flex items-center gap-1.5 truncate font-mono text-xs text-muted-foreground"
            >
              <Wrench className="h-3 w-3 shrink-0" />
              <span className="truncate">{t}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}

type WorkProposal = Exclude<
  ChatProposal,
  | { kind: 'agent' }
  | { kind: 'automation' }
  | { kind: 'choices' }
  | { kind: 'solution' }
  | { kind: 'question' }
  | { kind: 'request' }
  | { kind: 'split' }
  | { kind: 'existing' }
>;

/** An agent the assistant drafted (D100): reviewed in the agent form before it exists. */
function AgentProposalCard({ message }: { message: ChatMessage }) {
  const isOwner = useIsOwner();
  const [reviewing, setReviewing] = useState(false);
  if (message.proposal?.kind !== 'agent') return null;
  const draft = message.proposal.agent;
  return (
    <div className="mt-3">
      <AgentDraftCard
        draft={draft}
        onReview={() => setReviewing(true)}
        createdAgentId={message.proposalResult?.agentId ?? null}
        {...(!isOwner && { disabledReason: 'Only workspace owners create agents.' })}
      />
      <AgentSheet
        agent={reviewing ? { draft, messageId: message.id } : null}
        onOpenChange={(open) => !open && setReviewing(false)}
      />
    </div>
  );
}

/** An automation the assistant drafted (D110): reviewed in the automation form first. */
function AutomationProposalCard({
  message,
  projectId,
}: {
  message: ChatMessage;
  projectId: string;
}) {
  const [reviewing, setReviewing] = useState(false);
  if (message.proposal?.kind !== 'automation') return null;
  const draft = message.proposal.automation;
  return (
    <div className="mt-3">
      <AutomationDraftCard
        draft={draft}
        onReview={() => setReviewing(true)}
        created={!!message.proposalResult?.automationId}
      />
      <AutomationSheet
        target={reviewing ? { kind: 'new', draft, projectId, messageId: message.id } : null}
        onOpenChange={(open) => !open && setReviewing(false)}
      />
    </div>
  );
}

/** The tasks agreed in chat (D183), in order, with who does each and what each waits for. */
function AgreedPlan({ plan }: { plan: Plan }) {
  return (
    <div className="rounded-lg border">
      <div className="border-b px-3 py-2 text-xs text-muted-foreground">
        {plan.tasks.length} task{plan.tasks.length === 1 ? '' : 's'} agreed here · they start as
        soon as you start the goal
      </div>
      <ol className="divide-y text-sm">
        {plan.tasks.map((t, i) => (
          <li key={t.key} className="flex items-start gap-3 px-3 py-2">
            <span className="mt-0.5 w-4 shrink-0 font-mono text-xs text-muted-foreground">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{t.title}</div>
              <div className="text-xs text-muted-foreground">
                {AGENT_ROLE_LABELS[t.role]}
                {t.dependsOn.length > 0 && <> · after {t.dependsOn.join(', ')}</>}
                {t.quick && <> · quick</>}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Only for chats about a request (D253). */
const RequestFindings = lazy(async () => ({
  default: (await import('@/components/requests/request-findings')).RequestFindings,
}));
const FIND = [
  ['Write down the solution', 'Write down the solution we found, so I can save it to the request.'],
  ['Write a question', 'Write a question for the person who asked, so I can send it to them.'],
] as const;

function ProposalCard({
  conversationId,
  projectId,
  message,
}: {
  conversationId: string;
  projectId: string;
  message: ChatMessage;
}) {
  const accept = useAcceptProposal(conversationId);
  const directory = useAgentDirectory();
  const aside = useProposalAside(conversationId);
  const [draft, setDraft] = useState<WorkProposal>(message.proposal as WorkProposal);
  // Who runs it (D183): null = me.
  const [assignee, setAssignee] = useState<string | null>(null);
  const me = useMe().data?.user.id ?? null;
  const result = message.proposalResult;
  // A plan agreed in chat starts at once (D183), without a Manager run or a plan approval.
  const agreed = draft.kind === 'goal' && !!draft.plan?.tasks.length;
  const what = draft.kind === 'goal' ? 'Suggested goal' : 'Suggested tasks';

  // Set aside with "Not now" (D166): one quiet line, and it can come back.
  if (result?.dismissed) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {draft.kind === 'goal' ? (
          <Target className="h-3.5 w-3.5" />
        ) : (
          <ListPlus className="h-3.5 w-3.5" />
        )}
        {what} set aside.
        <button
          type="button"
          disabled={aside.isPending}
          onClick={() => aside.mutate({ messageId: message.id, aside: false })}
          className="font-medium text-foreground hover:underline"
        >
          Show it
        </button>
      </div>
    );
  }

  if (result) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border p-3 text-sm">
        <CheckCircle2 className="h-4 w-4 text-success" />
        {result.goalId ? (
          <>
            Goal created.
            <Link
              to={`/goals/${result.goalId}`}
              className="inline-flex items-center gap-1 text-primary"
            >
              Open goal <ExternalLink className="h-3 w-3" />
            </Link>
          </>
        ) : (
          <>
            {result.taskIds.length} task{result.taskIds.length === 1 ? '' : 's'} created.
            <Link to="/tasks" className="inline-flex items-center gap-1 text-primary">
              Open tasks <ExternalLink className="h-3 w-3" />
            </Link>
          </>
        )}
      </div>
    );
  }

  const create = (managerPlans = false) =>
    accept.mutate(
      { messageId: message.id, proposal: draft, assigneeId: assignee, managerPlans },
      {
        onSuccess: () =>
          toast.success(
            draft.kind === 'goal'
              ? agreed && !managerPlans
                ? 'Goal started'
                : 'Goal created'
              : 'Tasks created',
            {
              description:
                agreed && !managerPlans
                  ? 'Its tasks run now with the plan from this chat, and merge by themselves.'
                  : undefined,
            },
          ),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  return (
    <div className="mt-3 rounded-2xl border p-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
        {draft.kind === 'goal' ? <Target className="h-4 w-4" /> : <ListPlus className="h-4 w-4" />}
        {what}
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          Nothing is created until you press the button
        </span>
      </div>
      {draft.kind === 'goal' ? (
        <div className="flex flex-col gap-2">
          <Input
            aria-label="Goal title"
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
          <Textarea
            aria-label="Goal description"
            rows={4}
            value={draft.prompt}
            onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
          />
          {agreed && <AgreedPlan plan={draft.plan!} />}
          {draft.brief && (
            <details className="rounded-lg border px-3 py-2 text-sm">
              <summary className="cursor-pointer select-none text-muted-foreground">
                Decisions every task gets
              </summary>
              <Textarea
                aria-label="Decisions every task gets"
                className="mt-2 font-mono text-xs"
                rows={8}
                value={draft.brief}
                onChange={(e) => setDraft({ ...draft, brief: e.target.value })}
              />
            </details>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {draft.tasks.map((t, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              {/* Who does it (D169): a role's built-in agent, or one of the team's own. */}
              <Pick
                aria-label="Who does it"
                value={t.agent && directory.bySlug.has(t.agent) ? `agent:${t.agent}` : t.role}
                onChange={(v) => {
                  const own = v.startsWith('agent:') ? directory.bySlug.get(v.slice(6)) : undefined;
                  const tasks = [...draft.tasks];
                  tasks[i] = {
                    ...t,
                    role: (own?.role ?? v) as WorkRole,
                    agent: own?.slug ?? null,
                  };
                  setDraft({ ...draft, tasks });
                }}
                options={[
                  ...WORK_ROLES.map((r) => ({ value: r, label: AGENT_ROLE_LABELS[r] })),
                  ...directory.custom.flatMap((a) =>
                    a.slug ? [{ value: `agent:${a.slug}`, label: a.name }] : [],
                  ),
                ]}
              />
              <Input
                aria-label="Task title"
                className="min-w-0 flex-1"
                value={t.title}
                onChange={(e) => {
                  const tasks = [...draft.tasks];
                  tasks[i] = { ...t, title: e.target.value };
                  setDraft({ ...draft, tasks });
                }}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3">
        <RunsOn projectId={projectId} value={assignee} askedBy={me} onChange={setAssignee} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={accept.isPending} onClick={() => create()}>
          {draft.kind === 'goal'
            ? agreed
              ? 'Start goal'
              : 'Create goal'
            : `Create ${draft.tasks.length} task${draft.tasks.length === 1 ? '' : 's'}`}
        </Button>
        {agreed && (
          <Button
            size="sm"
            variant="outline"
            disabled={accept.isPending}
            onClick={() => create(true)}
            title="A Manager run plans it again from the goal and these decisions, for you to approve"
          >
            Let the Manager plan it
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={aside.isPending}
          onClick={() => aside.mutate({ messageId: message.id, aside: true })}
        >
          Not now
        </Button>
      </div>
    </div>
  );
}

/**
 * "Repeat this" (D111): turn a question that got a good answer into an automation that asks
 * it again on a schedule. It opens the automation form, filled in; nothing is saved until then.
 */
function RepeatAnswer({ question, projectId }: { question: string; projectId: string }) {
  const [open, setOpen] = useState(false);
  const line = question.trim().split('\n')[0]!.trim();
  const name = line.length > 60 ? `${line.slice(0, 59)}…` : line;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Ask this again on a schedule, with the answer in your Inbox"
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <CalendarSync className="size-3.5" aria-hidden />
        Repeat this
      </button>
      <AutomationSheet
        target={
          open
            ? {
                kind: 'new',
                projectId,
                draft: {
                  name,
                  schedule: { frequency: 'weekdays', time: '09:00', weekday: 1 },
                  check: null,
                  action: { kind: 'ask', role: 'manager', agentId: null, prompt: question.trim() },
                  notify: 'always',
                  event: null,
                  flow: null,
                },
              }
            : null
        }
        onOpenChange={(o) => !o && setOpen(false)}
      />
    </>
  );
}

// Memoized: while an answer streams, only the reply being written redraws.
type Choices = Extract<ChatProposal, { kind: 'choices' }>;

/**
 * A question with options to click (D174), like a terminal assistant asks. The recommended
 * option comes first; "Other" takes the person's own words. Only the latest question can be
 * answered; once answered, it shows the pick.
 */
function ChoicesCard({
  conversationId,
  message,
  active,
}: {
  conversationId: string;
  message: ChatMessage;
  /** The newest message of the conversation: still waiting for an answer. */
  active: boolean;
}) {
  const q = message.proposal as Choices;
  const answer = useAnswerChoice(conversationId);
  const [other, setOther] = useState('');
  const [writing, setWriting] = useState(false);
  const picked = message.proposalResult?.choice ?? null;
  const open = active && !picked;
  const options = [...q.options].sort((a, b) => Number(b.recommended) - Number(a.recommended));
  const choose = (choice: string) =>
    answer.mutate(
      { messageId: message.id, choice },
      { onError: (err) => toast.error(errorMessage(err)) },
    );
  return (
    <div className="mt-3 rounded-2xl border p-4">
      <div className="mb-3 flex items-start gap-2 text-sm font-semibold">
        <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">{q.question}</span>
      </div>
      <ol className="flex flex-col gap-1.5">
        {options.map((o, i) => {
          const chosen = picked === o.label;
          return (
            <li key={o.label}>
              <button
                type="button"
                disabled={!open || answer.isPending}
                onClick={() => choose(o.label)}
                className={cn(
                  'flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors',
                  open && 'hover:border-primary/40 hover:bg-primary/5',
                  chosen && 'border-primary/50 bg-primary/10',
                  !open && !chosen && 'opacity-60',
                )}
              >
                <span
                  className={cn(
                    'grid size-6 shrink-0 place-items-center rounded-md border font-mono text-xs',
                    chosen
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'text-muted-foreground',
                  )}
                >
                  {chosen ? <Check className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {o.label}
                    {o.recommended && (
                      <span className="rounded-full border border-primary/30 bg-primary/10 px-2 text-[11px] font-normal text-primary">
                        Recommended
                      </span>
                    )}
                  </span>
                  {o.description && (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {o.description}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {open &&
        (writing ? (
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (other.trim()) choose(other.trim());
            }}
          >
            <Input
              autoFocus
              value={other}
              onChange={(e) => setOther(e.target.value)}
              placeholder="Your own answer"
              aria-label="Your own answer"
            />
            <Button
              size="sm"
              type="submit"
              className="h-9"
              disabled={!other.trim() || answer.isPending}
            >
              Send
            </Button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setWriting(true)}
            className="mt-2 px-1 text-xs text-muted-foreground hover:text-foreground"
          >
            Other: write your own answer
          </button>
        ))}
      {picked && !q.options.some((o) => o.label === picked) && (
        <p className="mt-2 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
          <Check className="h-3.5 w-3.5 text-primary" />
          You answered: {picked}
        </p>
      )}
      {!open && !picked && (
        <p className="mt-2 px-1 text-xs text-muted-foreground">Answered in the conversation.</p>
      )}
    </div>
  );
}

const MessageRow = memo(function MessageRow({
  conversationId,
  projectId,
  m,
  requestId,
  question,
  myId,
  onStop,
  latest = false,
  asking = false,
  newestDraft = false,
  sentBefore = false,
  draftNote = null,
  links = NO_LINKS,
  onDraft,
  cards,
}: {
  conversationId: string;
  projectId: string;
  m: ChatMessage;
  /** The newest message: a question card on it can still be answered (D174). */
  latest?: boolean;
  /** A chat that asks for work (D218), and whether this is its newest request. */
  asking?: boolean;
  newestDraft?: boolean;
  sentBefore?: boolean;
  /** The confirmed draft's name; '' when none of the chat's drafts is confirmed (D219). */
  draftNote?: string | null;
  /** The web addresses the person pasted in this chat (D267). */
  links?: string[];
  onDraft?: ((id: string) => void) | undefined;
  cards?: AskingCards | undefined;
  /** The request a developer talks through here (D220). */
  requestId: string | null;
  /** The question this answers, when it can be repeated on a schedule (D111). */
  question: string | null;
  myId: string | undefined;
  onStop: (taskId: string) => void;
}) {
  if (m.role === 'user') {
    return (
      <div className="flex flex-col items-end gap-1">
        {m.author && m.author.id !== myId && (
          <span className="px-2 text-xs text-muted-foreground">{m.author.name}</span>
        )}
        <MessageAttachments attachments={m.attachments} />
        {m.content && (
          <div className="max-w-[85%] rounded-3xl bg-muted px-4 py-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
            {m.content}
          </div>
        )}
      </div>
    );
  }
  if (m.kind === 'goal_created') {
    return (
      <div className="flex items-center gap-2 rounded-2xl border p-3 text-sm">
        <Target className="h-4 w-4 text-primary" />
        <span className="min-w-0 flex-1">
          <Markdown text={m.content} />
        </span>
        {m.taskId && (
          <Link
            to={`/goals/${m.taskId}`}
            className="inline-flex shrink-0 items-center gap-1 text-primary"
          >
            Open goal <ExternalLink className="h-3 w-3" />
          </Link>
        )}
      </div>
    );
  }
  if (m.kind === 'task_created') {
    return (
      <div className="flex items-center gap-2 rounded-2xl border p-3 text-sm">
        <ListPlus className="h-4 w-4 text-primary" />
        <span className="min-w-0 flex-1">
          <Markdown text={m.content} />
        </span>
        {m.taskId && (
          <Link
            to={`/tasks/${m.taskId}`}
            className="inline-flex shrink-0 items-center gap-1 text-primary"
          >
            Open task <ExternalLink className="h-3 w-3" />
          </Link>
        )}
      </div>
    );
  }
  if (m.kind === 'task_result' || m.kind === 'goal_result') {
    const Icon = m.error ? TriangleAlert : CircleCheck;
    return (
      <div className="flex gap-3 rounded-2xl border p-4">
        <Icon
          className={cn('mt-2.5 h-4 w-4 shrink-0', m.error ? 'text-destructive' : 'text-primary')}
        />
        <div className="min-w-0 flex-1">
          <Markdown text={m.content} />
          {m.taskId && (
            <Link
              to={m.kind === 'goal_result' ? `/goals/${m.taskId}` : `/tasks/${m.taskId}`}
              className="mt-3 inline-flex items-center gap-1 text-sm text-primary"
            >
              {m.kind === 'goal_result' ? 'Open goal' : 'Open task'}
              <ExternalLink className="h-3 w-3" />
            </Link>
          )}
        </div>
      </div>
    );
  }
  if (m.kind === 'rework') {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <RotateCcw className="h-4 w-4" />
        {m.content}
      </div>
    );
  }
  if (m.status === 'pending' && m.taskId) {
    return <PendingReply taskId={m.taskId} asking={asking} onStop={() => onStop(m.taskId!)} />;
  }
  const lostDraft = asking && !m.draft && hasLostDraft(m.content);
  return (
    <div className="flex gap-3">
      <AgentAvatar role="manager" size={30} badge={false} />
      <div className="min-w-0 flex-1">
        {m.status === 'failed' && (
          <p className="mb-1 flex items-center gap-1.5 text-sm text-destructive">
            <TriangleAlert className="h-4 w-4" />
            {m.error ?? 'No answer'}
          </p>
        )}
        {m.content && <Markdown text={lostDraft ? readable(m.content) : m.content} />}
        {lostDraft && (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
            <TriangleAlert className="size-4 shrink-0" />
            The draft was cut off. Ask for it again.
          </p>
        )}
        {m.draft && cards && onDraft && <cards.Draft draft={m.draft} onOpen={onDraft} />}
        {m.proposal &&
          (m.proposal.kind === 'choices' ? (
            <ChoicesCard conversationId={conversationId} message={m} active={latest} />
          ) : m.proposal.kind === 'request' ? (
            cards && (
              <cards.Request
                conversationId={conversationId}
                message={m}
                latest={newestDraft}
                sentBefore={sentBefore}
                draftNote={draftNote}
                links={links}
              />
            )
          ) : m.proposal.kind === 'split' ? (
            cards && (
              <cards.Split
                conversationId={conversationId}
                message={m}
                latest={newestDraft}
                draftNote={draftNote}
                links={links}
              />
            )
          ) : m.proposal.kind === 'existing' ? (
            cards && <cards.Existing number={m.proposal.number} />
          ) : m.proposal.kind === 'solution' || m.proposal.kind === 'question' ? (
            requestId && (
              <Suspense>
                <RequestFindings
                  conversationId={conversationId}
                  requestId={requestId}
                  message={m}
                />
              </Suspense>
            )
          ) : m.proposal.kind === 'agent' ? (
            <AgentProposalCard message={m} />
          ) : m.proposal.kind === 'automation' ? (
            <AutomationProposalCard message={m} projectId={projectId} />
          ) : (
            <ProposalCard conversationId={conversationId} projectId={projectId} message={m} />
          ))}
        {m.run && (
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            {m.run.engine && (
              <span className="inline-flex items-center gap-1">
                <AiLogo engine={m.run.engine} className="size-3" />
                {aiLabel({ engine: m.run.engine, model: m.run.model }, true)} ·{' '}
              </span>
            )}
            {m.run.workerName ?? 'A worker'}
            {m.run.costUsd !== null && ` · ${m.run.costUsd.toFixed(3)}`}
            {question && m.status === 'done' && (
              <span className="ml-1">
                <RepeatAnswer question={question} projectId={projectId} />
              </span>
            )}
          </p>
        )}
      </div>
    </div>
  );
});

export interface ChatPanelProps {
  /** null = a new chat: created on the first message. */
  conversationId: string | null;
  projectId: string;
  projectName?: string;
  /** A task's own chat. */
  taskId?: string | null;
  /** Asking for work in plain words (D218): no code, no machines. */
  asking?: boolean;
  /** Show a draft the AI drew (D219). */
  onDraft?: (id: string) => void;
  cards?: AskingCards;
  onConversation?: (id: string) => void;
  /** Shown at the start of the composer's toolbar (e.g. the project of a new chat). */
  toolbarStart?: React.ReactNode;
  /** Shown under the suggestions while the chat is empty. */
  emptyExtra?: React.ReactNode;
  className?: string;
}

const ASK_SUGGESTIONS = [
  'What can it do today?',
  'What would you improve first?',
  'I have an idea, draw it for me',
  'Something is not working',
];
const SUGGESTIONS = [
  'Explain how this project is structured',
  'Where is the main business logic?',
  'What would you test first?',
];

export function ChatPanel({
  conversationId,
  projectId,
  projectName,
  taskId = null,
  asking = false,
  onDraft,
  cards,
  onConversation,
  toolbarStart,
  emptyExtra,
  className,
}: ChatPanelProps) {
  const attach = useComposerFiles();
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const me = useMe();
  const conv = useConversation(conversationId);
  const create = useCreateConversation();
  const send = useSendMessage();
  const cancel = useTaskAction('cancel');
  const { mutate: cancelRun } = cancel;
  const { mutate: stopAnswer } = useStopAnswer();
  const stopRun = useCallback(
    (id: string) => (asking && conversationId ? stopAnswer(conversationId) : cancelRun(id)),
    [asking, cancelRun, conversationId, stopAnswer],
  );
  // Unsent text is kept per conversation, so a reload or an outage doesn't lose it (D94).
  const draftKey = (id: string | null) =>
    id ?? `new:${projectId}:${asking ? 'request' : (taskId ?? '')}`;
  const [draftFor, setDraftFor] = useState(draftKey(conversationId));
  const [text, setText] = useState(() => readDraft(draftKey(conversationId)));
  if (draftFor !== draftKey(conversationId)) {
    setDraftFor(draftKey(conversationId));
    setText(readDraft(draftKey(conversationId)));
  }
  const updateText = (value: string, key = draftKey(conversationId)) => {
    setText(value);
    writeDraft(key, value);
  };
  const [mode, setMode] = useState<'ask' | 'change'>('ask');
  // A chat that designs an agent or an automation only refines its draft.
  const purpose = conv.data?.conversation.purpose ?? (asking ? 'request' : 'chat');
  const designing = purpose !== 'chat';
  // The AI that answers (D96): the chat's own pick, or for a new chat your last pick.
  const setChatAi = useSetConversationAi();
  const [newChatAi, setNewChatAi] = useState<AiChoice>(readLastChatAi);
  const chatAi = conv.data?.conversation.ai ?? (conversationId ? AUTO_AI : newChatAi);
  const pickAi = (ai: AiChoice) => {
    writeLastChatAi(ai);
    if (conversationId) setChatAi.mutate({ id: conversationId, ai });
    else setNewChatAi(ai);
  };
  const workspaceAi = useAiOverview().data;
  // A role, or "agent:<id>" for a custom agent (D73).
  const [role, setRole] = useState<string>('manager');
  const directory = useAgentDirectory();
  const chosenAgent = role.startsWith('agent:') ? directory.byId.get(role.slice(6)) : undefined;
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const messages = conv.data?.messages ?? [];
  const busy = Boolean(conv.data?.conversation.busy) || send.isPending || create.isPending;

  // Keep the newest message in view while reading at the bottom, also while an answer is
  // still being written (D95).
  const lastStatus = messages.at(-1)?.status;
  const writing = useLiveText(messages.find((m) => m.status === 'pending')?.taskId ?? '');
  const writtenLength = writing?.length ?? 0;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom) el.scrollTop = el.scrollHeight;
  }, [messages.length, lastStatus, atBottom, writtenLength]);
  // Also when what is there gets taller by itself: a picture, a card, a narrower panel.
  useEffect(() => {
    const el = scroller.current;
    if (!el?.firstElementChild || !atBottom) return;
    const keep = new ResizeObserver(() => {
      el.scrollTop = el.scrollHeight;
    });
    keep.observe(el);
    keep.observe(el.firstElementChild);
    return () => keep.disconnect();
  }, [atBottom]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    el.addEventListener('scroll', onScroll);
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  const submit = async (content = text) => {
    const body = content.trim();
    const files = attach.ready;
    if ((!body && files.length === 0) || busy || attach.uploading) return;
    let id = conversationId;
    try {
      if (!id) {
        id = (
          await create.mutateAsync({
            projectId,
            taskId,
            ...(asking && { purpose: 'request' }),
          })
        ).id;
        onConversation?.(id);
      }
      updateText('', draftKey(id));
      writeDraft(draftKey(conversationId), '');
      attach.clear();
      setAtBottom(true);
      await send.mutateAsync({
        id,
        input: {
          content: body,
          mode,
          role: chosenAgent ? chosenAgent.role : (role as AgentRole),
          ...(chosenAgent && { agentId: chosenAgent.id }),
          attachmentIds: files,
          // A new chat starts with the AI picked before it existed.
          ...(!conversationId && { ai: newChatAi }),
        },
      });
      if (mode === 'change') setMode('ask');
    } catch (err) {
      updateText(body, draftKey(id));
      toast.error(errorMessage(err));
    }
  };

  // The / menu (D175): a project chat's skills and commands, like a terminal's.
  const slash = useSlashMenu({ projectId, text, setText: updateText, enabled: !designing });
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slash.onKeyDown(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  const requestId = conv.data?.conversation.requestId ?? null;
  const pendingTask = messages.find((m) => m.status === 'pending')?.taskId ?? null;
  const newestDraft = asking
    ? messages.findLast((m) => m.proposal?.kind === 'request' || m.proposal?.kind === 'split')?.id
    : undefined;
  const sentBefore = asking && messages.some((m) => m.proposalResult?.requestId);
  const confirmed = messages.find((m) => m.draft?.confirmed)?.draft;
  const links = asking
    ? joinLinks(...messages.filter((m) => m.role === 'user').map((m) => linksIn(m.content)))
    : NO_LINKS;
  const draftNote = confirmed
    ? `${confirmed.title}, version ${confirmed.version}`
    : messages.some((m) => m.draft)
      ? ''
      : null;
  const placeholder = asking
    ? 'Say what you need, in your own words…'
    : purpose === 'kit' || purpose === 'study'
      ? 'Say what is not right…'
      : designing
        ? `Tell the AI what to change in the ${purpose} draft…`
        : taskId
          ? mode === 'change'
            ? 'Tell the agent what to change…'
            : 'Ask about this task…'
          : mode === 'change'
            ? role === 'manager'
              ? 'Describe the change: the Manager plans it into tasks for you to approve…'
              : 'Describe the change for an agent to make…'
            : `Ask about ${projectName ?? 'this project'}…`;

  return (
    <div className={cn('relative flex min-h-0 flex-col', className)}>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6">
          {messages.length === 0 && (!conversationId || !conv.isPending) && (
            <div className="flex flex-col items-center gap-4 py-10 text-center">
              <AgentAvatar role="manager" size={56} badge={false} />
              <div>
                <p className="text-lg font-semibold">
                  {asking
                    ? 'What do you need?'
                    : taskId
                      ? 'Talk to this task'
                      : `Ask anything about ${projectName ?? 'this project'}`}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {asking
                    ? 'The AI knows the product. Think an idea through, see it as a draft, and send it to the developers.'
                    : 'An agent reads the code and answers. Switch to “Make changes” to have work done.'}
                </p>
              </div>
              {!taskId && (
                <div className="flex flex-wrap justify-center gap-2">
                  {(asking ? ASK_SUGGESTIONS : SUGGESTIONS).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void submit(s)}
                      className="rounded-full border px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
              {emptyExtra && <div className="mt-4 w-full max-w-xl text-left">{emptyExtra}</div>}
            </div>
          )}
          {messages.map((m, i) => (
            <ProblemGuard key={m.id} at={m.status} small>
              <MessageRow
                conversationId={conversationId!}
                projectId={projectId}
                m={m}
                // A result arriving meanwhile doesn't close an open question (D205).
                latest={messages.slice(i + 1).every((x) => x.kind.endsWith('_result'))}
                question={
                  // Only a project chat's answers, not a task's or a design chat's.
                  !taskId && !designing && !m.proposal && messages[i - 1]?.role === 'user'
                    ? messages[i - 1]!.content || null
                    : null
                }
                requestId={requestId}
                myId={me.data?.user.id}
                asking={asking}
                newestDraft={m.id === newestDraft}
                sentBefore={sentBefore}
                draftNote={draftNote}
                links={links}
                onDraft={onDraft}
                cards={cards}
                onStop={stopRun}
              />
            </ProblemGuard>
          ))}
          {purpose === 'kit' && messages.at(-1)?.status === 'done' && (
            <Button asChild variant="outline" size="sm" className="ml-11 self-start">
              <Link to={`/projects/${projectId}#look`}>Look at the kit</Link>
            </Button>
          )}
        </div>
      </div>

      <AnimatePresence>
        {!atBottom && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              setAtBottom(true);
              scroller.current?.scrollTo({
                top: scroller.current.scrollHeight,
                behavior: 'smooth',
              });
            }}
            aria-label="Scroll to the newest message"
            className="absolute bottom-28 left-1/2 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border bg-background text-muted-foreground hover:text-foreground"
          >
            <ArrowDown className="h-4 w-4" />
          </motion.button>
        )}
      </AnimatePresence>

      <div className="px-4 pb-4">
        {requestId && messages.length > 0 && !busy && (
          <div className="mx-auto mb-2 flex max-w-3xl flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {FIND.map(([label, ask]) => (
              <button
                key={label}
                type="button"
                onClick={() => void submit(ask)}
                className="rounded-full border px-3 py-1 transition-colors hover:bg-accent hover:text-foreground"
              >
                {label}
              </button>
            ))}
            <span>Only you see this chat until you save or send something.</span>
          </div>
        )}
        <div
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
            'relative mx-auto max-w-3xl rounded-3xl border bg-card px-3 pt-2 pb-2 transition-colors focus-within:border-foreground/30',
            dragging && 'border-primary/50 bg-primary/5',
          )}
        >
          {slash.element}
          <ComposerFiles files={attach.files} onRemove={attach.remove} />
          <textarea
            aria-label="Message"
            value={text}
            onChange={(e) => updateText(e.target.value)}
            onKeyDown={onKey}
            onPaste={(e) => {
              if (e.clipboardData.files.length) {
                e.preventDefault();
                attach.add(e.clipboardData.files);
              }
            }}
            rows={1}
            placeholder={placeholder}
            className="field-sizing-content max-h-52 min-h-10 w-full resize-none bg-transparent px-2 py-2 text-[15px] outline-none placeholder:text-muted-foreground"
          />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 sm:flex-nowrap">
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
              title="Attach files (or paste / drop them)"
              onClick={() => fileInput.current?.click()}
              className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Plus className="h-4 w-4" />
            </button>
            {toolbarStart}
            <div
              hidden={designing}
              role="radiogroup"
              aria-label="What to do"
              className="flex shrink-0 rounded-full border p-0.5 text-xs whitespace-nowrap"
            >
              {(['ask', 'change'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  onClick={() => setMode(m)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors',
                    mode === m ? 'bg-accent text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {m === 'ask' ? (
                    <MessageSquare className="h-3 w-3" />
                  ) : (
                    <Wrench className="h-3 w-3" />
                  )}
                  {m === 'ask' ? 'Ask' : 'Make changes'}
                </button>
              ))}
            </div>
            <AiPicker
              value={chatAi}
              onChange={pickAi}
              title="AI for this chat"
              asking={asking}
              automatic={
                workspaceAi?.choice.engine
                  ? `The ${asking ? 'team' : 'workspace'}'s: ${aiLabel(workspaceAi.choice)}`
                  : workspaceAi?.automatic
                    ? `Now ${ENGINES[workspaceAi.automatic].name}`
                    : asking
                      ? "The team's AI"
                      : 'Whatever each machine has'
              }
            />
            {mode === 'change' && !taskId && !designing && (
              <Pick
                size="sm"
                aria-label="Who makes the change"
                value={role}
                onChange={setRole}
                options={[
                  { value: 'manager', label: 'Manager plans it' },
                  ...WORK_ROLES.map((r) => ({ value: r, label: `${AGENT_ROLE_LABELS[r]} only` })),
                  ...directory.custom.map((a) => ({
                    value: `agent:${a.id}`,
                    label: `${a.name} only`,
                  })),
                ]}
                className="h-7 rounded-full text-muted-foreground"
              />
            )}
            <div className="ml-auto">
              {pendingTask ? (
                <button
                  type="button"
                  aria-label="Stop the answer"
                  onClick={() => stopRun(pendingTask)}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground text-background"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="Send"
                  disabled={(!text.trim() && attach.ready.length === 0) || busy || attach.uploading}
                  onClick={() => void submit()}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity disabled:opacity-30"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
        <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-muted-foreground">
          {asking
            ? 'The AI can make mistakes. Developers get nothing before you press Send to developers.'
            : 'Runs on your machine first, with its AI account. Agents can make mistakes.'}
        </p>
      </div>
    </div>
  );
}
