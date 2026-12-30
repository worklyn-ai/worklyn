import { ProjectName } from '@/components/projects/project-mark';
import { useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Bug,
  Check,
  ExternalLink,
  Loader2,
  Lock,
  MessagesSquare,
  MessageSquare,
  Pencil,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import type {
  EngineId,
  Request,
  RequestActionInput,
  RequestEvent,
  RequestSize,
} from '@worklyn/shared';
import {
  AttachButton,
  ComposerFiles,
  MessageAttachments,
  useComposerFiles,
} from '@/components/chat/attachments';
import { Markdown } from '@/components/chat/markdown';
import { FollowUp, Follows, Later } from '@/components/requests/follow-up';
import { DraftViewer } from '@/components/requests/draft-frame';
import { RequestLinks } from '@/components/requests/request-links';
import {
  KindMark,
  RequestStatusBadge,
  RequestSteps,
  SIZE_LABEL,
} from '@/components/requests/request-status';
import { AiLogo } from '@/components/ai/ai-logo';
import { DeleteRequest, EditRequest } from '@/components/requests/request-edit';
import { RequestMessage } from '@/components/requests/request-message';
import { GiveButton } from '@/components/requests/request-handler';
import { SizePick } from '@/components/requests/request-size';
import { Crew, JoinButton, TeamPicker } from '@/components/requests/request-together';
import { ClientMark, Due, Person, Progress } from '@/components/requests/request-people';
import { RelativeTime } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DayInput } from '@/components/ui/day-input';
import { ListLoading } from '@/components/ui/loading';
import { Pick } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { UserAvatar } from '@/components/user-avatar';
import { errorMessage } from '@/lib/api';
import { setBusinessView, useBusinessView, useIsClient } from '@/lib/business-view';
import { readDraft, writeDraft } from '@/lib/drafts';
import { formatDay, formatMoment } from '@/lib/due';
import { useConversations, useMe } from '@/lib/queries';
import { firstName, whyThem } from '@/lib/request-handler';
import { useActOnRequest, useDiscussRequest, useRequest } from '@/lib/requests';
import { cn } from '@/lib/utils';

const SAID: Record<RequestEvent['kind'], string> = {
  sent: 'sent the request',
  changed: 'changed the request',
  asked: 'asked a question',
  answered: 'answered',
  accepted: 'accepted it',
  needs_approval: 'Waiting for an approval',
  approved: 'approved it',
  started: 'started the work',
  finished: 'The agents finished',
  ready: 'said it is ready to try',
  change_asked: 'asked for a change',
  confirmed: 'tried it: it is good',
  later: 'set it aside for later',
  declined: 'said not now',
  withdrawn: 'took it back',
  said: 'wrote',
  date: 'changed the deadline',
  taken: 'handles it now',
  assigned: 'gave it to',
  solved: 'saved the solution',
  joined: 'needs this too',
  handed: 'doesn’t need it any more. It goes on for',
  team: 'asked for help from',
  passed: 'passed it to the developers',
};

/** What happened by itself: nobody's name belongs before it. */
const BY_ITSELF: RequestEvent['kind'][] = ['finished', 'needs_approval'];
const itself = (e: RequestEvent) => BY_ITSELF.includes(e.kind) || (e.kind === 'assigned' && !e.by);

type Act = (action: RequestActionInput, done?: string) => void;
type Say = 'ask' | 'later' | 'decline' | 'ready' | 'answer' | 'change' | 'say';
/** Where a picture says more than words. */
const WITH_FILES: Say[] = ['ready', 'change', 'say'];

const SAY: Record<Say, { label: string; placeholder: string; send: string; done: string }> = {
  ask: {
    label: 'Your question',
    placeholder: 'What do you need to know? The request waits for the answer',
    send: 'Ask',
    done: 'Question sent',
  },
  later: {
    label: 'Why later?',
    placeholder: 'They read this, so they know when to expect it',
    send: 'Set aside',
    done: 'Set aside for later',
  },
  decline: {
    label: 'Why not now?',
    placeholder: 'They read this. A short, clear reason helps',
    send: 'Say not now',
    done: 'They are told why',
  },
  ready: {
    label: 'Where can they try it?',
    placeholder: 'A link or a place, and what to look at',
    send: 'Tell them',
    done: 'They can try it now',
  },
  answer: { label: 'Your answer', placeholder: 'Write here', send: 'Answer', done: 'Answered' },
  change: {
    label: 'What should change?',
    placeholder: 'What did you see, and what did you expect?',
    send: 'Send',
    done: 'The developers are told',
  },
  say: {
    label: 'Write a message',
    placeholder: 'A message to everyone on this request. Nothing waits for an answer',
    send: 'Send',
    done: 'Sent',
  },
};

/** A few words to the other side, right where the button was. */
function SayBox({
  what,
  start = '',
  busy,
  onSend,
  onCancel,
  client = null,
}: {
  what: Say;
  start?: string;
  busy: boolean;
  onSend: (text: string, files: string[], internal: boolean) => void;
  onCancel?: () => void;
  /** The company that reads along (D224), for the team: a message can stay inside. */
  client?: string | null;
}) {
  const [internal, setInternal] = useState(false);
  const [text, setText] = useState(start);
  const attach = useComposerFiles();
  const files = WITH_FILES.includes(what);
  const t = SAY[what];
  const talk = what === 'say';
  const me = useMe().data?.user;
  const empty = busy || attach.uploading || !text.trim();
  const box = (
    <form
      className="flex min-w-0 flex-1 flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!empty) onSend(text.trim(), attach.ready, internal);
      }}
    >
      <label htmlFor={`say-${what}`} className={talk ? 'sr-only' : 'text-sm font-medium'}>
        {t.label}
      </label>
      <div
        className={cn(
          'rounded-2xl border bg-card transition-colors focus-within:border-foreground/30',
          internal && 'border-dashed border-warning/60',
        )}
        onDragOver={(e) => files && e.preventDefault()}
        onDrop={(e) => {
          if (!files || !e.dataTransfer.files.length) return;
          e.preventDefault();
          attach.add(e.dataTransfer.files);
        }}
      >
        <Textarea
          id={`say-${what}`}
          className={cn(
            'resize-none border-0 bg-transparent px-4 pt-3 pb-1 dark:bg-transparent',
            talk ? 'min-h-11' : 'min-h-20',
          )}
          autoFocus={!!onCancel}
          rows={talk ? 1 : 3}
          value={text}
          placeholder={
            client
              ? internal
                ? 'Only your team reads this'
                : `${client} reads this too`
              : t.placeholder
          }
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey))
              e.currentTarget.form?.requestSubmit();
          }}
          onPaste={(e) => {
            if (!files || !e.clipboardData.files.length) return;
            e.preventDefault();
            attach.add(e.clipboardData.files);
          }}
        />
        {files && attach.files.length > 0 && (
          <div className="px-3">
            <ComposerFiles files={attach.files} onRemove={attach.remove} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 px-2.5 pb-2.5">
          {files && <AttachButton onAdd={attach.add} />}
          {client && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Switch checked={internal} onCheckedChange={setInternal} />
              Only our team
            </label>
          )}
          <span className="ml-auto flex items-center gap-2">
            {onCancel && (
              <Button size="sm" type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            )}
            {talk ? (
              <Button
                size="icon-sm"
                type="submit"
                className="rounded-full"
                aria-label="Send"
                title="Send (Ctrl+Enter)"
                disabled={empty}
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ArrowUp className="size-4" />
                )}
              </Button>
            ) : (
              <Button size="sm" type="submit" disabled={empty}>
                {busy && <Loader2 className="size-3.5 animate-spin" />}
                {t.send}
              </Button>
            )}
          </span>
        </div>
      </div>
    </form>
  );
  if (!talk || !me) return box;
  return (
    <div className="flex gap-3">
      <UserAvatar name={me.name} url={me.avatarUrl} className="mt-1.5 size-8 text-xs" />
      {box}
    </div>
  );
}

type How = 'goal' | 'task';
function HowPick({ value, onChange }: { value: How; onChange: (v: How) => void }) {
  return (
    <Pick
      size="sm"
      aria-label="How it is built"
      value={value}
      onChange={(v) => onChange(v as How)}
      options={[
        { value: 'goal', label: 'As a goal, the Manager plans it' },
        { value: 'task', label: 'As one task' },
      ]}
      className="h-8 w-auto text-xs"
    />
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-ember/40 bg-card p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** The normal chat, which knows this request (D220). */
function Discuss({ r }: { r: Request }) {
  const discuss = useDiscussRequest();
  const chats = useConversations().data;
  const navigate = useNavigate();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={discuss.isPending}
      onClick={() =>
        discuss.mutate(r.id, {
          onSuccess: (chat) => {
            // A new one starts with a first question, ready to send or change.
            if (!chats?.some((c) => c.id === chat.id) && !readDraft(chat.id)) {
              writeDraft(
                chat.id,
                'Check this request against the code. What is the best way to build it, and what could go wrong?',
              );
            }
            void navigate(`/chat/${chat.id}`);
          },
          onError: (err) => toast.error(errorMessage(err)),
        })
      }
    >
      {discuss.isPending ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : (
        <MessagesSquare className="size-3.5" />
      )}
      Discuss with AI
    </Button>
  );
}

/** Business looks at a client's request before the developers get it (D230). */
function CheckIt({ act, busy, say }: PartProps) {
  const [text, setText] = useState('');
  return (
    <Panel title="Check it for the developers">
      <p className="text-sm text-muted-foreground">
        Is it clear what is needed, and why? Ask when something is missing.
      </p>
      <div className="flex flex-col gap-2">
        <label htmlFor="pass-note" className="text-sm font-medium">
          A note for the developers{' '}
          <span className="font-normal text-muted-foreground">
            (optional, only your team sees it)
          </span>
        </label>
        <Textarea
          id="pass-note"
          rows={2}
          maxLength={4_000}
          value={text}
          placeholder="How important is it, and what should they know?"
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => act({ do: 'pass', text }, 'The developers have it now')}
        >
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          Pass to developers
        </Button>
        <Button size="sm" variant="outline" onClick={() => say('ask')}>
          Ask a question
        </Button>
      </div>
    </Panel>
  );
}

function Review({ r, act, busy, say }: PartProps) {
  const [size, setSize] = useState<RequestSize>(r.size);
  const [sensitive, setSensitive] = useState(r.sensitive);
  const [how, setHow] = useState<How | null>(null);
  // Someone is filled in already (D253): who it was given to, else who is suggested, else me.
  const me = useMe().data?.user.id ?? '';
  const people = r.dev?.candidates ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const known = (id: string | null | undefined) => people.find((c) => c.person.id === id);
  const chosen = known(picked) ?? known(r.handler?.id) ?? known(r.dev?.suggested) ?? known(me);
  const handler = chosen?.person.id ?? me;
  const other = handler !== me && chosen ? firstName(chosen.person.name) : null;
  const build = how ?? (size === 'S' ? 'task' : 'goal');
  const big = size === 'L' || sensitive;
  return (
    <Panel
      title={
        r.status === 'question'
          ? `Waiting for an answer from ${firstName(r.by?.name)}`
          : r.status === 'review' || r.can.check
            ? 'Review it'
            : 'Take it after all?'
      }
    >
      {r.can.check && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
          Business checks this first. You can pass it on, or decide now.
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => act({ do: 'pass' }, 'The developers have it now')}
          >
            Pass to developers
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <SizePick size={size} sensitive={sensitive} onSize={setSize} onSensitive={setSensitive} />
        {!other && <HowPick value={build} onChange={setHow} />}
      </div>
      {people.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <span className="text-muted-foreground">Handled by</span>
          <Pick
            size="sm"
            aria-label="Handled by"
            value={handler}
            onChange={setPicked}
            options={people.map((c) => ({
              value: c.person.id,
              label: c.person.id === me ? `${c.person.name} (you)` : c.person.name,
            }))}
            className="h-8 w-auto text-xs"
          />
          {chosen && (
            <span className="text-xs text-muted-foreground">
              {handler === r.dev?.suggested && 'Suggested: '}
              {whyThem(chosen)}
            </span>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() =>
            act(
              { do: 'accept', size, sensitive, start: other ? null : build, handlerId: handler },
              other && !big ? `Accepted. ${other} can start it` : undefined,
            )
          }
        >
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          {other ? `Accept for ${other}` : big ? 'Accept' : 'Accept and build'}
        </Button>
        {!big && !other && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => act({ do: 'accept', size, sensitive, start: null, handlerId: handler })}
          >
            Accept, build later
          </Button>
        )}
        <Discuss r={r} />
        <Button
          size="sm"
          variant="outline"
          title="The request waits for the answer"
          onClick={() => say('ask')}
        >
          Ask {firstName(r.by?.name)}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => say('later')}>
          Later
        </Button>
        <Button size="sm" variant="ghost" onClick={() => say('decline')}>
          Not now
        </Button>
      </div>
      {big && (
        <p className="text-xs text-muted-foreground">
          {other
            ? `${other} can start it after an approval.`
            : 'It starts after an approval, or at once when you are the one who approves.'}
        </p>
      )}
    </Panel>
  );
}

interface PartProps {
  r: Request;
  act: Act;
  busy: boolean;
  say: (what: Say) => void;
}

/** What the agents said is done and still open: read before telling the person (D219). */
function Reports({ r }: { r: Request }) {
  const reports = r.dev?.reports ?? [];
  if (!reports.length) return null;
  return (
    <div className="max-h-80 overflow-y-auto rounded-xl border">
      {reports.map((p, i) => (
        <div key={i} className="border-b p-3.5 text-sm last:border-b-0">
          <p className="mb-1 text-xs text-muted-foreground">
            {reports.length > 1 ? p.title : 'What the agent said'}
          </p>
          <Markdown text={p.text} />
        </div>
      ))}
    </div>
  );
}

function Start({ r, act, busy, say }: PartProps) {
  const built = r.dev?.workDone;
  // Until it is started: after that, what was built for it is what counts.
  const change = [...r.events]
    .reverse()
    .find((e) => ['change_asked', 'ready', 'started'].includes(e.kind));
  const again = r.status === 'building' && change?.kind === 'change_asked';
  const [how, setHow] = useState<How>(r.size === 'S' || again ? 'task' : 'goal');
  const title =
    r.status === 'accepted' ? 'Ready to start' : again ? 'Something should change' : 'Built';
  const startFirst = r.status === 'accepted' || again;
  return (
    <Panel title={title}>
      {again && <p className="text-sm whitespace-pre-wrap">{change.text}</p>}
      {again && (
        <p className="text-xs text-muted-foreground">
          It goes on from what was built, merged or not.
        </p>
      )}
      {!startFirst && (
        <p className="text-sm text-muted-foreground">
          Check what is still open. Then put it where {r.by?.name ?? 'they'} can see it, and say
          where.
        </p>
      )}
      {built && !startFirst && <Reports r={r} />}
      <div className="flex flex-wrap items-center gap-2">
        {r.can.ready && !startFirst && (
          <Button size="sm" onClick={() => say('ready')}>
            Ready to try
          </Button>
        )}
        {startFirst && (
          <Button size="sm" disabled={busy} onClick={() => act({ do: 'start', as: how })}>
            {busy && <Loader2 className="size-3.5 animate-spin" />}
            {again ? 'Build the change' : 'Start building'}
          </Button>
        )}
        {startFirst && <HowPick value={how} onChange={setHow} />}
        {startFirst && <Discuss r={r} />}
        {r.can.ready && startFirst && (
          <Button size="sm" variant="ghost" onClick={() => say('ready')}>
            It is ready to try
          </Button>
        )}
      </div>
    </Panel>
  );
}

function TryIt({ r, act, busy, say }: PartProps) {
  const [ticked, setTicked] = useState<number[]>([]);
  const all = ticked.length === r.doneWhen.length;
  const ready = [...r.events].reverse().find((e) => e.kind === 'ready');
  return (
    <Panel title="Try it, and tick what works">
      <div className="text-sm [&_p]:my-0">
        <Markdown text={r.tryNote} />
      </div>
      {!!ready?.attachments.length && <MessageAttachments attachments={ready.attachments} />}
      <ul className="flex flex-col divide-y rounded-xl border">
        {r.doneWhen.map((d, i) => (
          <li key={i}>
            <label className="flex cursor-pointer items-start gap-3 px-3.5 py-3 text-sm transition-colors hover:bg-accent/40">
              <Checkbox
                className="mt-0.5"
                checked={ticked.includes(i)}
                onCheckedChange={(on) =>
                  setTicked((t) => (on === true ? [...t, i] : t.filter((x) => x !== i)))
                }
              />
              <span className="min-w-0">{d}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={busy || !all}
          onClick={() => act({ do: 'confirm' }, 'Thank you. It is done')}
        >
          <Check className="size-3.5" />
          Looks good
        </Button>
        <Button size="sm" variant="outline" onClick={() => say('change')}>
          Something should change
        </Button>
        {!all && (
          <span className="text-xs text-muted-foreground">
            {ticked.length} of {r.doneWhen.length} ticked
          </span>
        )}
      </div>
    </Panel>
  );
}

/** What waits for the person looking; nothing when it is someone else's turn. */
function YourTurn({ r, business }: { r: Request; business: boolean }) {
  const doIt = useActOnRequest(r.id);
  const [saying, setSaying] = useState<Say | null>(null);
  const act: Act = (action, done) =>
    doIt.mutate(action, {
      onSuccess: (now) => {
        setSaying(null);
        toast.success(
          done ??
            (now.status === 'approval'
              ? 'Accepted. It waits for an approval'
              : now.status === 'building'
                ? 'The work started'
                : 'Accepted'),
        );
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  const busy = doIt.isPending;
  const part = { r, act, busy, say: setSaying };
  // In the Business view a developer sees only what Business people can do.
  const review = r.can.review && !business;
  const start = (r.can.start || (r.can.ready && r.dev?.workDone)) && !business;

  if (saying) {
    return (
      <Panel title={r.title}>
        {saying === 'ready' && (
          <p className="text-xs text-muted-foreground">
            Did you test it, and can {r.by?.name ?? 'they'} open it? Not only on your computer.
          </p>
        )}
        <SayBox
          key={saying}
          what={saying}
          start={saying === 'ready' ? r.tryNote : ''}
          busy={busy}
          onCancel={() => setSaying(null)}
          onSend={(text, attachmentIds) =>
            act(
              saying === 'ready' || saying === 'change' || saying === 'say'
                ? { do: saying, text, attachmentIds }
                : { do: saying, text },
              SAY[saying].done,
            )
          }
        />
      </Panel>
    );
  }
  if (r.can.answer) {
    const question = [...r.events].reverse().find((e) => e.kind === 'asked');
    return (
      <Panel title={`${question?.by?.name ?? 'A developer'} asks`}>
        <p className="text-sm whitespace-pre-wrap">{question?.text}</p>
        <SayBox
          what="answer"
          busy={busy}
          onSend={(text) => act({ do: 'answer', text }, SAY.answer.done)}
        />
      </Panel>
    );
  }
  if (r.can.confirm) return <TryIt {...part} />;
  if (r.can.approve) {
    return (
      <Panel title="Your approval">
        <p className="text-sm text-muted-foreground">
          {[r.size === 'L' && 'It is large', r.sensitive && 'It is sensitive']
            .filter(Boolean)
            .join('. ')}
          . Nothing is built before your yes.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => act({ do: 'approve' }, 'Approved')}>
            <Check className="size-3.5" />
            Approve
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSaying('later')}>
            Later
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSaying('decline')}>
            Not now
          </Button>
        </div>
      </Panel>
    );
  }
  if (review) return <Review {...part} />;
  if (r.can.check) return <CheckIt {...part} />;
  if (start) return <Start {...part} />;
  // A developer in the Business view: the developers' part is one press away.
  if (business && (r.can.review || r.can.start || r.can.ready)) {
    return (
      <Panel title="This is for a developer now">
        <Button size="sm" className="w-fit" onClick={() => setBusinessView(false)}>
          Open in the Developer view
        </Button>
      </Panel>
    );
  }
  return null;
}

function Withdraw({ r }: { r: Request }) {
  const doIt = useActOnRequest(r.id);
  const [sure, setSure] = useState(false);
  // Before anyone answered it can just be deleted; with others in it, it goes on for them.
  if (!r.can.withdraw || (r.can.remove && !r.also)) return null;
  return sure ? (
    <span className="flex items-center gap-2 text-sm">
      {r.also ? `Take it back? It goes on for ${r.others[0]?.name}.` : 'Take it back?'}
      <Button
        size="sm"
        variant="outline"
        disabled={doIt.isPending}
        onClick={() =>
          doIt.mutate(
            { do: 'withdraw' },
            {
              onSuccess: () => toast.success('Taken back'),
              onError: (err) => toast.error(errorMessage(err)),
            },
          )
        }
      >
        Yes
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setSure(false)}>
        Keep
      </Button>
    </span>
  ) : (
    <Button
      size="sm"
      variant="ghost"
      className="text-muted-foreground"
      onClick={() => setSure(true)}
    >
      Take back
    </Button>
  );
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 bg-card px-4 py-3">
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="mt-1.5 flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {children}
      </dd>
    </div>
  );
}

const quiet =
  'text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline';

function Deadline({ r }: { r: Request }) {
  const doIt = useActOnRequest(r.id);
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(r.dueOn);
  const save = (dueOn: string | null) =>
    doIt.mutate(
      { do: 'date', dueOn },
      {
        onSuccess: () => {
          setOpen(false);
          toast.success(dueOn ? 'Deadline changed' : 'No deadline any more');
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  if (open) {
    return (
      <>
        <DayInput autoOpen aria-label="Deadline" className="h-8 w-40" value={day} onDay={setDay} />
        <Button size="sm" disabled={!day || doIt.isPending} onClick={() => save(day)}>
          Save
        </Button>
        {(r.dueOn || r.due) && (
          <Button size="sm" variant="ghost" disabled={doIt.isPending} onClick={() => save(null)}>
            No deadline
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </>
    );
  }
  return (
    <>
      {r.dueOn || r.due ? <Due r={r} /> : <span className="text-muted-foreground">None</span>}
      {r.can.date && (
        <button
          type="button"
          className={quiet}
          onClick={() => {
            setDay(r.dueOn);
            setOpen(true);
          }}
        >
          {r.dueOn || r.due ? 'Change' : 'Set one'}
        </button>
      )}
    </>
  );
}

function Handler({ r, business }: { r: Request; business: boolean }) {
  return (
    <>
      {r.handler ? (
        <Crew r={r} />
      ) : (
        <span className="text-muted-foreground">
          {business && r.status === 'review' ? 'A developer takes it soon' : 'Nobody yet'}
        </span>
      )}
      {!business && <GiveButton r={r} />}
      {!business && <TeamPicker r={r} />}
    </>
  );
}

/** Who asked and when, by when, who handles it, and what is going on (D220). */
function Facts({ r, business }: { r: Request; business: boolean }) {
  return (
    <dl className="grid gap-px overflow-hidden rounded-2xl border bg-border text-sm sm:grid-cols-2 lg:grid-cols-4">
      <Fact name="Asked by">
        {r.by ? <Person who={r.by} /> : 'Former member'}
        {r.also > 0 && (
          <span
            className="text-xs text-muted-foreground"
            title={r.others.map((p) => p.name).join(', ')}
          >
            {r.also === 1 ? `and ${r.others[0]!.name}` : `and ${r.also} others`}
          </span>
        )}
      </Fact>
      <Fact name="Asked on">{formatMoment(r.createdAt)}</Fact>
      <Fact name="Deadline">
        <Deadline r={r} />
      </Fact>
      <Fact name="Handled by">
        <Handler r={r} business={business} />
      </Fact>
      {r.progress && (
        <div className="bg-card px-4 py-3 sm:col-span-2 lg:col-span-4">
          <dt className="text-xs text-muted-foreground">Now</dt>
          <dd className="mt-1.5">
            <Progress p={r.progress} />
          </dd>
        </div>
      )}
    </dl>
  );
}

/** Plain text, only `code` marked: a name like E_PAY_402 is not Markdown. */
function CodeText({ text }: { text: string }) {
  return text.split(/`([^`\n]+)`/).map((part, i) =>
    i % 2 ? (
      <code key={i} className="rounded bg-muted px-1 font-mono text-[0.9em]">
        {part}
      </code>
    ) : (
      part
    ),
  );
}

function DevNotes({ r }: { r: Request }) {
  const d = r.dev;
  if (!d) return null;
  const notes = (
    [
      ...(d.agreed ? [] : [['Plan', d.plan] as const]),
      ['Touches', d.touches],
      ['Watch out', d.risks],
    ] as const
  ).filter(([, text]) => text);
  const between = !r.can.review && !r.can.start;
  const work = d.goalId ? `/goals/${d.goalId}` : d.taskId ? `/tasks/${d.taskId}` : null;
  return (
    <section className="rounded-2xl border bg-card p-5 text-sm">
      <h2 className="flex items-center gap-2 font-semibold">
        <Lock className="size-3.5 text-muted-foreground" />
        Only developers see this
      </h2>
      {d.crew.length > 0 && (
        <div className="mt-4">
          <h3 className="text-xs text-muted-foreground">Who does what</h3>
          <ul className="mt-2 flex flex-col gap-3">
            {d.crew.map((c, i) => (
              <li key={c.person?.id ?? i}>
                <span className="flex items-center gap-2">
                  {c.person ? <Person who={c.person} /> : 'Former member'}
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                    {c.done} of {c.parts} done
                  </span>
                </span>
                {(c.engines.length > 0 || c.machines.length > 0) && (
                  <span className="mt-1 flex items-center gap-1.5 pl-6.5 text-xs text-muted-foreground">
                    {c.engines.map((e) => (
                      <AiLogo key={e} engine={e as EngineId} className="size-3 shrink-0" />
                    ))}
                    <span className="truncate">{c.machines.join(', ')}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.agreed && (
        <div className="mt-4">
          <h3 className="text-xs text-muted-foreground">The solution, for whoever builds it</h3>
          <div className="mt-1 [overflow-wrap:anywhere]">
            <Markdown text={d.plan} />
          </div>
        </div>
      )}
      <dl className="mt-4 flex flex-col gap-3">
        <div>
          <dt className="text-xs text-muted-foreground">Size</dt>
          <dd className="mt-0.5">
            {SIZE_LABEL[r.size]}
            {r.sensitive && ', sensitive'}
          </dd>
        </div>
        {notes.map(([name, text]) => (
          <div key={name}>
            <dt className="text-xs text-muted-foreground">{name}</dt>
            <dd className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
              <CodeText text={text} />
            </dd>
          </div>
        ))}
      </dl>
      {work && (
        <Link to={work} className="mt-4 inline-flex items-center gap-1 text-primary">
          Open the {d.goalId ? 'goal' : 'task'} <ExternalLink className="size-3" />
        </Link>
      )}
      {between && (
        <div className="mt-4">
          <Discuss r={r} />
        </div>
      )}
    </section>
  );
}

/** Write to everyone on this request, whatever its state. */
function Talk({ r }: { r: Request }) {
  const doIt = useActOnRequest(r.id);
  const [sent, setSent] = useState(0);
  const own = useIsClient();
  if (!r.can.say) return null;
  return (
    <div className="mt-5">
      <SayBox
        key={sent}
        what="say"
        client={own ? null : r.client}
        busy={doIt.isPending}
        onSend={(text, attachmentIds, internal) =>
          doIt.mutate(
            { do: 'say', text, attachmentIds, internal },
            {
              onSuccess: () => setSent((n) => n + 1),
              onError: (err) => toast.error(errorMessage(err)),
            },
          )
        }
      />
    </div>
  );
}

const EVENTS = 20;

function Conversation({ r }: { r: Request }) {
  // The newest are at the bottom, where one writes; earlier ones come on request.
  const [size, setSize] = useState(EVENTS);
  const events = r.events.slice(-size);
  const earlier = r.events.length - events.length;
  return (
    <section>
      <h2 className="text-sm font-semibold">Conversation</h2>
      {earlier > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 text-muted-foreground"
          onClick={() => setSize(size + EVENTS)}
        >
          Show {Math.min(EVENTS, earlier)} earlier
        </Button>
      )}
      <ol className="mt-3 flex flex-col">
        {events.map((e, i) => (
          <li key={e.id} className="relative flex gap-3 pb-5 text-sm last:pb-0">
            {i < events.length - 1 && (
              <span className="absolute top-9 bottom-1 left-[15.5px] w-px bg-border" />
            )}
            {itself(e) ? (
              <span className="grid size-8 shrink-0 place-items-center">
                <span className="size-2 rounded-full bg-muted-foreground/40" />
              </span>
            ) : (
              <UserAvatar
                name={e.by?.name ?? 'Former member'}
                url={e.by?.avatarUrl}
                className="size-8 text-xs"
              />
            )}
            <div className="min-w-0 flex-1 pt-1.5">
              <p>
                {itself(e) ? (
                  e.kind === 'assigned' ? (
                    'Given to'
                  ) : (
                    SAID[e.kind]
                  )
                ) : (
                  <>
                    <span className="font-medium">{e.by?.name ?? 'Former member'}</span>
                    <span className="text-muted-foreground"> {SAID[e.kind]}</span>
                  </>
                )}
                {e.internal && (
                  <span className="ml-1.5 inline-flex items-center gap-1 text-xs text-warning">
                    <Lock className="size-3" />
                    Only our team
                  </span>
                )}
                <span className="text-xs text-muted-foreground">
                  {' · '}
                  <RelativeTime iso={e.createdAt} />
                  {e.edited && !e.removed && ' · edited'}
                </span>
              </p>
              {e.kind === 'said' && <RequestMessage requestId={r.id} e={e} />}
              {e.text && e.kind !== 'said' && (
                <div className="mt-1 text-muted-foreground [overflow-wrap:anywhere] [&_p]:my-0 [&_p]:text-sm [&_p]:leading-normal">
                  <Markdown text={e.kind === 'date' ? formatDay(e.text) : e.text} />
                </div>
              )}
              {e.attachments.length > 0 && (
                <div className="mt-2 w-fit">
                  <MessageAttachments attachments={e.attachments} />
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      <Talk r={r} />
    </section>
  );
}

/** One request (D218): what is asked, whose turn it is, and everything that happened. */
export function RequestDetailPage() {
  const { id = '' } = useParams();
  const business = useBusinessView();
  const [editing, setEditing] = useState(false);
  /** The finished request something is asked for: opening another one closes the form. */
  const [fixing, setFixing] = useState<string | null>(null);
  const request = useRequest(id);
  const r = request.data;
  const back = (
    <Link
      to="/requests"
      className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      Requests
    </Link>
  );
  if (request.isPending) return <ListLoading rows={3} />;
  if (!r) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <p className="text-sm text-muted-foreground">{errorMessage(request.error)}</p>
      </div>
    );
  }
  const dev = !business && r.dev;

  return (
    <div className="flex flex-col gap-8">
      {back}
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-xs text-muted-foreground">R-{r.number}</span>
          <KindMark kind={r.kind} />
          <ClientMark r={r} />
          <RequestStatusBadge status={r.status} checking={r.checking} />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">{r.title}</h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <ProjectName id={r.projectId} name={r.projectName} />
          <Follows r={r} />
          {r.conversationId && business && (
            <Link
              to={`/chat/${r.conversationId}`}
              className="inline-flex items-center gap-1.5 hover:text-foreground"
            >
              <MessageSquare className="size-3.5" />
              Open the chat
            </Link>
          )}
          {business && (r.can.join || r.joined) && <JoinButton r={r} />}
          {r.can.edit && !editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="inline-flex items-center gap-1.5 hover:text-foreground"
            >
              <Pencil className="size-3.5" />
              Edit
            </button>
          )}
          {r.can.followUp && fixing !== r.id && (
            <button
              type="button"
              title="Something to fix or change"
              onClick={() => setFixing(r.id)}
              className="inline-flex items-center gap-1.5 hover:text-foreground"
            >
              <Bug className="size-3.5" />
              Fix or change
            </button>
          )}
          {/* Not where Edit just was: a second click would land on it. */}
          {!editing && <Withdraw r={r} />}
          {!editing && fixing !== r.id && r.can.remove && <DeleteRequest r={r} />}
        </div>
      </header>

      <Facts r={r} business={business} />

      <RequestSteps status={r.status} />

      <div className={cn('grid items-start gap-8', dev && 'lg:grid-cols-[minmax(0,1fr)_20rem]')}>
        <div className="flex min-w-0 flex-col gap-8">
          <YourTurn key={r.updatedAt} r={r} business={business} />
          {r.can.followUp && fixing === r.id && (
            <FollowUp key={r.id} r={r} onClose={() => setFixing(null)} />
          )}
          <Later r={r} />
          {editing && r.can.edit ? (
            <EditRequest r={r} onDone={() => setEditing(false)} />
          ) : (
            <>
              <section>
                <h2 className="text-sm font-semibold">Why</h2>
                <p className="mt-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{r.why}</p>
              </section>
              {!r.can.confirm && (
                <section>
                  <h2 className="text-sm font-semibold">Done when</h2>
                  <ul className="mt-2 flex flex-col gap-2 text-sm">
                    {r.doneWhen.map((d, i) => (
                      <li key={i} className="flex gap-2.5">
                        {r.status === 'done' ? (
                          <Check className="mt-0.5 size-4 shrink-0 text-success" />
                        ) : (
                          <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-ember" />
                        )}
                        <span className="min-w-0 [overflow-wrap:anywhere]">{d}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {r.links.length > 0 && (
                <section>
                  <h2 className="mb-2 text-sm font-semibold">Links</h2>
                  <RequestLinks links={r.links} />
                </section>
              )}
            </>
          )}
          {r.need && (
            <section>
              <h2 className="text-sm font-semibold">
                Part {r.need.part} of {r.need.of}: {r.need.title}
              </h2>
              <ol className="mt-3 divide-y overflow-hidden rounded-xl border text-sm">
                {r.parts.map((p, i) => (
                  <li key={p.id}>
                    <Link
                      to={`/requests/${p.id}`}
                      aria-current={p.id === r.id ? 'page' : undefined}
                      className={cn(
                        'flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-accent/40',
                        p.id === r.id && 'bg-accent/40 font-medium',
                      )}
                    >
                      <span className="text-muted-foreground tabular-nums">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate">{p.title}</span>
                      <RequestStatusBadge status={p.status} />
                    </Link>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {r.draft && (
            <section>
              <h2 className="mb-3 text-sm font-semibold">
                {r.can.confirm ? 'Compare it with the draft' : 'The confirmed draft'}
              </h2>
              <DraftViewer draft={r.draft} className="h-[36rem]" />
            </section>
          )}
          {r.attachments.length > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-semibold">Files</h2>
              <MessageAttachments attachments={r.attachments} />
            </section>
          )}
          <Conversation r={r} />
        </div>
        {dev && <DevNotes r={r} />}
      </div>
    </div>
  );
}
