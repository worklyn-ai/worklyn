import { useCallback, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, Brain, PencilLine, Trash2, MessageSquareText, Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  AGENT_BODY_LABELS,
  AGENT_COLORS,
  AUTO_AI,
  DEFAULT_MAX_TURNS,
  AGENT_OUTFIT_LABELS,
  AGENT_ROLE_LABELS,
  AGENT_ROLES,
  agentCreateSchema,
  agentOutfitSchema,
  agentUpdateSchema,
  type Agent,
  type AgentDraft,
  type AgentLook,
  type AiChoice,
  type AgentRole,
  type AgentThinking,
} from '@worklyn/shared';
import { AgentAvatar, ROLE_STYLE } from '@/components/agent-avatar';
import { AgentPhoto } from '@/components/agents/agent-photo';
import { AgentProfile } from '@/components/agents/agent-profile';
import { ToolsInput } from '@/components/agents/tools-input';
import { Field } from '@/components/forms/field';
import { SubmitButton } from '@/components/forms/submit-button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { ColorPicker } from '@/components/ui/color-picker';
import { Input } from '@/components/ui/input';
import { Pick } from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import {
  useAgents,
  useCreateAgent,
  useDeleteAgent,
  useIsOwner,
  useUpdateAgent,
} from '@/lib/queries';
import { cn } from '@/lib/utils';
import { AiPicker } from '@/components/ai/ai-picker';
import { AgentDesigner } from '@/components/agents/agent-designer';
import { DraftAbilities, draftLook } from '@/components/agents/agent-draft-card';

type WorkRole = Exclude<AgentRole, 'manager'>;
const WORK_ROLES = AGENT_ROLES.filter((r): r is WorkRole => r !== 'manager');

interface FormValues {
  name: string;
  description: string;
  instructions: string;
  allowedTools: string[];
  maxTurns: string;
  role: AgentRole;
  look: AgentLook | null;
  photo: string | null;
  /** Which AI and model (D96); automatic = the workspace's. */
  ai: AiChoice;
  thinking: AgentThinking;
}

/* ---------- Starter templates for new agents ---------- */

const TEMPLATES: { label: string; values: Partial<FormValues> }[] = [
  {
    label: 'Security reviewer',
    values: {
      name: 'Security Reviewer',
      description: 'Finds security holes before they ship',
      role: 'qa',
      thinking: 'deep',
      look: { body: 'qa', color: '#f87171', outfit: 'police' },
      allowedTools: ['Read', 'Glob', 'Grep', 'Bash(git diff:*)', 'Bash(git log:*)'],
      instructions: `You are a security reviewer on this software team.

## Focus
- Injection (SQL, command, path), XSS, broken auth and access control.
- Secrets in code or logs, unsafe crypto, missing input validation.
- Dependencies with known issues.

## How you work
- Read the changed code and what it touches before judging.
- Report each finding with file, line, the risk, and a concrete fix.
- Do not edit source files; you review.`,
    },
  },
  {
    label: 'Test writer',
    values: {
      name: 'Test Writer',
      description: 'Adds focused tests for new and risky code',
      role: 'qa',
      look: { body: 'backend', color: '#34d399' },
      allowedTools: [
        'Read',
        'Edit',
        'Write',
        'Glob',
        'Grep',
        'Bash(npm test:*)',
        'Bash(pnpm test:*)',
      ],
      instructions: `You write automated tests for this project.

## How you work
- Follow the project's existing test framework and style.
- Cover the main path, edge cases and error cases.
- Run the tests and make sure they pass before you finish.
- Only change source code if a test exposes a real bug; say so clearly.`,
    },
  },
  {
    label: 'Docs writer',
    values: {
      name: 'Docs Writer',
      description: 'Keeps README and guides clear and current',
      role: 'frontend',
      look: { body: 'frontend', color: '#f472b6' },
      allowedTools: ['Read', 'Edit', 'Write', 'Glob', 'Grep'],
      instructions: `You write and update documentation.

## How you work
- Read the code so the docs match what it really does.
- Write short, plain sentences and give runnable examples.
- Update existing docs before adding new files.`,
    },
  },
  {
    label: 'Flow assistant',
    values: {
      name: 'Flow Assistant',
      description: 'Comments, posts, assigns and updates tasks in Flow',
      role: 'qa',
      ai: { engine: 'claude', model: 'sonnet' },
      look: { body: 'manager', color: '#38bdf8' },
      allowedTools: ['Read', 'Glob', 'Grep'],
      instructions: `You keep the team's work in Flow up to date.

## How you work
- Do exactly what the task asks in Flow: comment, post, assign, or update status.
- Look things up first and use exact IDs; ask in your summary when something is unclear.
- Write short, friendly messages in the team's language.
- Don't change code in the repository.`,
    },
  },
  {
    label: 'Deep thinker',
    values: {
      name: 'Deep Thinker',
      description: 'Solves hard design problems with extra thinking',
      role: 'architect',
      ai: { engine: 'claude', model: 'opus' },
      thinking: 'deep',
      look: { body: 'manager', color: '#94a3b8' },
      allowedTools: ['Read', 'Glob', 'Grep', 'Write'],
      instructions: `You handle the hardest design questions on this team.

## How you work
- Read widely before deciding: structure, conventions, constraints.
- Compare at least two approaches and pick one, with reasons.
- Write the decision and the interfaces down so others can build on them.`,
    },
  },
];

const BLANK_INSTRUCTIONS = `You are a specialist on this software team.

## Focus
-

## How you work
- Read the relevant code before changing it.
- Keep changes small and focused on the task.
- Explain what you changed and why at the end.`;

/* ---------- Sheet ---------- */

/** An AI draft to review (D100), and the chat message it came from. */
export interface DraftToReview {
  draft: AgentDraft;
  messageId: string;
}

/**
 * An agent's profile, with its form behind Edit (D212). Or create a custom one when `agent` is
 * "new" (D73): by describing it to the AI or by hand (D100). A draft from a chat opens straight in the form for review.
 */
export function AgentSheet({
  agent,
  onOpenChange,
}: {
  agent: Agent | 'new' | DraftToReview | null;
  onOpenChange: (open: boolean) => void;
}) {
  const reviewing = agent !== null && typeof agent === 'object' && 'draft' in agent ? agent : null;
  return (
    <Sheet open={agent !== null} onOpenChange={onOpenChange}>
      <SheetContent
        panel="agentPanel"
        className="flex w-full flex-col gap-0 sm:max-w-2xl"
        // A profile is for reading: focus the panel, not its Edit button.
        onOpenAutoFocus={(e) => {
          if (agent === 'new' || reviewing) return;
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        {/* Keyed so the state always starts from the selected agent. */}
        {agent === null ? null : agent === 'new' || reviewing ? (
          <AgentForm
            key={reviewing ? `draft-${reviewing.messageId}` : 'new'}
            agent={null}
            draft={reviewing}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <ExistingAgent
            key={(agent as Agent).id}
            agent={agent as Agent}
            onClose={() => onOpenChange(false)}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The profile first; Edit opens the form, which comes back here when it is done. */
function ExistingAgent({ agent: opened, onClose }: { agent: Agent; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  // As it is now, so a saved change shows at once.
  const agent = useAgents().data?.find((a) => a.id === opened.id) ?? opened;
  if (!editing) return <AgentProfile agent={agent} onEdit={() => setEditing(true)} />;
  return (
    <AgentForm agent={agent} draft={null} onClose={onClose} onBack={() => setEditing(false)} />
  );
}

const initialValues = (agent: Agent | null): FormValues =>
  agent
    ? {
        name: agent.name,
        description: agent.description,
        instructions: agent.instructions,
        allowedTools: agent.allowedTools,
        maxTurns: String(agent.maxTurns),
        role: agent.role,
        look: agent.look,
        photo: agent.photo,
        ai: { engine: agent.engine, model: agent.model },
        thinking: agent.thinking,
      }
    : {
        name: '',
        description: '',
        instructions: BLANK_INSTRUCTIONS,
        allowedTools: ['Read', 'Edit', 'Write', 'Glob', 'Grep'],
        maxTurns: String(DEFAULT_MAX_TURNS),
        role: 'backend',
        look: { body: 'backend', color: AGENT_COLORS[5] },
        photo: null,
        ai: AUTO_AI,
        thinking: 'normal',
      };

const valuesFromDraft = (d: AgentDraft): FormValues => ({
  ...initialValues(null),
  name: d.name,
  description: d.description,
  instructions: d.instructions,
  allowedTools: d.allowedTools,
  maxTurns: String(d.maxTurns ?? DEFAULT_MAX_TURNS),
  role: d.role,
  look: draftLook(d),
  thinking: d.thinking,
});

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** One line of the Look card: what it is, then the choices. */
function LookRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-13 items-center gap-3 px-4 py-2">
      <span className="w-14 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 items-center">{children}</div>
    </div>
  );
}

function AgentForm({
  agent,
  draft,
  onClose,
  onBack,
}: {
  agent: Agent | null;
  draft: DraftToReview | null;
  onClose: () => void;
  /** Editing: back to the agent's profile. */
  onBack?: () => void;
}) {
  const leave = onBack ?? onClose;
  const creating = agent === null;
  const custom = creating || agent.custom;
  const create = useCreateAgent();
  const update = useUpdateAgent();
  const remove = useDeleteAgent();
  const isOwner = useIsOwner();
  const [values, setValues] = useState<FormValues>(() =>
    draft ? valuesFromDraft(draft.draft) : initialValues(agent),
  );
  // New agents start by describing them to the AI (D100); a draft opens in the form.
  const [mode, setMode] = useState<'describe' | 'manual'>(
    creating && !draft ? 'describe' : 'manual',
  );
  const [fromMessageId, setFromMessageId] = useState<string | null>(draft?.messageId ?? null);
  const [preview, setPreview] = useState<AgentDraft | null>(null);
  const onDraft = useCallback((d: AgentDraft | null) => setPreview(d), []);
  const useDraft = (d: AgentDraft, messageId: string) => {
    setValues(valuesFromDraft(d));
    setErrors({});
    setFromMessageId(messageId);
    setMode('manual');
  };
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  };
  const designing = mode === 'describe';
  const shownRole = designing && preview ? preview.role : values.role;
  const look: AgentLook =
    designing && preview
      ? draftLook(preview)
      : (values.look ?? { body: values.role, color: ROLE_STYLE[values.role].glow });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const input = {
      name: values.name,
      description: values.description,
      instructions: values.instructions,
      allowedTools: values.allowedTools,
      maxTurns: Number(values.maxTurns),
      look: values.look,
      photo: values.photo,
      engine: values.ai.engine,
      model: values.ai.model,
      thinking: values.thinking,
    };
    const handlers = {
      onSuccess: (a: Agent) => {
        toast.success(creating ? `${a.name} joined the team` : `${a.name} updated`);
        leave();
      },
      onError: (err: unknown) => {
        const fields = serverFieldErrors(err);
        setErrors(fields);
        if (Object.keys(fields).length === 0) toast.error(errorMessage(err));
      },
    };
    if (creating) {
      const full = {
        ...input,
        role: values.role as WorkRole,
        ...(fromMessageId && { fromMessageId }),
      };
      const result = validate(agentCreateSchema, full);
      if (!result.ok) return setErrors(result.errors);
      create.mutate(full, handlers);
    } else {
      const changes = { ...input, ...(agent.custom && { role: values.role as WorkRole }) };
      const result = validate(agentUpdateSchema, changes);
      if (!result.ok) return setErrors(result.errors);
      update.mutate({ id: agent.id, input: changes }, handlers);
    }
  };

  const onDelete = () => {
    if (!agent) return;
    setConfirmDelete(false);
    remove.mutate(agent.id, {
      onSuccess: () => {
        toast.success(`${agent.name} removed`);
        onClose();
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  // Tool errors come back per index (allowedTools.2); show the first one under the field.
  const toolsError =
    errors.allowedTools ||
    Object.entries(errors).find(([k, v]) => k.startsWith('allowedTools.') && v)?.[1];

  return (
    <>
      <SheetHeader className="flex-row items-center gap-4 border-b">
        {onBack && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mr-1 size-8 shrink-0"
            aria-label="Back to the profile"
            onClick={onBack}
          >
            <ArrowLeft className="size-4" />
          </Button>
        )}
        <motion.div
          key={`${look.body}-${look.color}-${look.outfit ?? ''}-${values.photo ? 1 : 0}`}
          initial={{ scale: 0.85, opacity: 0.4 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 18 }}
        >
          <AgentAvatar
            role={shownRole}
            size={64}
            state="thinking"
            look={look}
            photo={designing ? null : values.photo}
          />
        </motion.div>
        <div className="min-w-0">
          <SheetTitle className="truncate">
            {designing
              ? (preview?.name ?? 'New agent')
              : values.name || (creating ? 'New agent' : agent.name)}
          </SheetTitle>
          <SheetDescription>
            {designing && !preview
              ? 'Describe it to the AI, or set it up yourself'
              : `${custom ? 'Custom agent' : 'Built-in'} · works as ${AGENT_ROLE_LABELS[shownRole]}${
                  (designing ? preview?.thinking : values.thinking) === 'deep'
                    ? ' · deep think'
                    : ''
                }`}
          </SheetDescription>
        </div>
      </SheetHeader>

      {/* A draft from a chat opens straight in the form. */}
      {creating && !draft && (
        <div className="border-b px-5 py-2.5">
          <div
            role="tablist"
            aria-label="How to create the agent"
            className="inline-flex rounded-full border bg-muted/40 p-0.5"
          >
            {(
              [
                ['describe', MessageSquareText, 'Describe it'],
                ['manual', PencilLine, 'Set up yourself'],
              ] as const
            ).map(([id, Icon, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={mode === id}
                onClick={() => setMode(id)}
                className={cn(
                  'relative inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
                  mode === id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {mode === id && (
                  <motion.span
                    layoutId="agent-mode"
                    className="absolute inset-0 rounded-full bg-background shadow-xs"
                    transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                  />
                )}
                <Icon className="relative size-3.5" aria-hidden />
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Kept mounted while switching, so the conversation and its draft stay. */}
      {creating && !draft && (
        <div
          className={cn(
            'mx-auto min-h-0 w-full max-w-4xl flex-1 flex-col',
            designing ? 'flex' : 'hidden',
          )}
        >
          <AgentDesigner onUse={useDraft} onManual={() => setMode('manual')} onDraft={onDraft} />
        </div>
      )}

      <form
        onSubmit={onSubmit}
        noValidate
        className={cn('min-h-0 flex-1 flex-col', designing ? 'hidden' : 'flex')}
      >
        <div className="panel-body flex flex-1 flex-col gap-8 overflow-y-auto p-5">
          {creating && fromMessageId && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-primary/25 bg-primary/[0.06] p-3.5">
              <p className="flex items-center gap-2 text-sm font-medium">
                <MessageSquareText className="size-4 text-primary" aria-hidden />
                Drafted with AI
              </p>
              <p className="text-xs text-muted-foreground">
                Check its instructions and what it may do before you create it.
              </p>
              <DraftAbilities tools={values.allowedTools} />
            </div>
          )}
          {creating && !fromMessageId && (
            <Section title="Start from">
              <div className="flex flex-wrap gap-2">
                {TEMPLATES.map((t) => (
                  <button
                    key={t.label}
                    type="button"
                    onClick={() => {
                      setValues((v) => ({ ...v, ...t.values }));
                      setErrors({});
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors hover:bg-accent"
                  >
                    <Plus className="h-3 w-3 text-muted-foreground" />
                    {t.label}
                  </button>
                ))}
              </div>
            </Section>
          )}

          {/* One compact card; the agent above shows the result. */}
          <Section title="Look">
            <div className="divide-y rounded-xl border">
              <LookRow label="Shape">
                <div className="flex gap-1" role="radiogroup" aria-label="Shape">
                  {AGENT_ROLES.map((body) => {
                    const active = !values.photo && look.body === body;
                    return (
                      <button
                        key={body}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-label={AGENT_BODY_LABELS[body]}
                        title={AGENT_BODY_LABELS[body]}
                        onClick={() => {
                          set('look', { ...look, body });
                          set('photo', null);
                        }}
                        className={cn(
                          'rounded-lg p-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          active ? 'bg-accent ring-1 ring-foreground/25' : 'hover:bg-accent/60',
                        )}
                      >
                        {/* Without its outfit, which would hide what differs. */}
                        <AgentAvatar
                          role={values.role}
                          size={26}
                          badge={false}
                          look={{ body, color: look.color }}
                          photo={null}
                        />
                      </button>
                    );
                  })}
                </div>
                {!values.photo && (
                  <span className="ml-auto text-xs text-muted-foreground max-sm:hidden">
                    {AGENT_BODY_LABELS[look.body]}
                  </span>
                )}
              </LookRow>
              <LookRow label="Colour">
                <div
                  className="flex flex-wrap items-center gap-2"
                  role="radiogroup"
                  aria-label="Colour"
                >
                  {AGENT_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      role="radio"
                      aria-checked={look.color === color}
                      aria-label={color}
                      onClick={() => set('look', { ...look, color })}
                      className={cn(
                        'size-6 rounded-full transition-transform hover:scale-110',
                        look.color === color &&
                          'ring-2 ring-foreground/40 ring-offset-2 ring-offset-background',
                      )}
                      style={{ background: color }}
                    />
                  ))}
                  <ColorPicker
                    value={look.color}
                    active={!AGENT_COLORS.some((c) => c === look.color)}
                    onChange={(color) => set('look', { ...look, color })}
                  />
                </div>
              </LookRow>
              {/* What it wears, over any shape, colour or photo (D216). */}
              <LookRow label="Style">
                <div
                  className="flex flex-wrap gap-0.5 rounded-lg border p-0.5"
                  role="radiogroup"
                  aria-label="Style"
                >
                  {[undefined, ...agentOutfitSchema.options].map((outfit) => (
                    <button
                      key={outfit ?? 'none'}
                      type="button"
                      role="radio"
                      aria-checked={look.outfit === outfit}
                      onClick={() => set('look', { ...look, outfit })}
                      className={cn(
                        'h-7 rounded-md px-3 text-xs transition-colors',
                        look.outfit === outfit
                          ? 'bg-accent font-medium text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {outfit ? AGENT_OUTFIT_LABELS[outfit] : 'Everyday'}
                    </button>
                  ))}
                </div>
              </LookRow>
              <LookRow label="Photo">
                <AgentPhoto photo={values.photo} onChange={(p) => set('photo', p)} />
              </LookRow>
            </div>
            {errors.photo && <p className="text-xs text-destructive">{errors.photo}</p>}
          </Section>

          <Section title="Identity">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field id="name" label="Name" error={errors.name}>
                <Input
                  id="name"
                  value={values.name}
                  placeholder="Security Reviewer"
                  aria-invalid={Boolean(errors.name)}
                  onChange={(e) => set('name', e.target.value)}
                />
              </Field>
              <Field
                id="role"
                label="Works as"
                error={errors.role}
                {...(custom && { info: 'Tasks, plans and reviews treat it as this role.' })}
              >
                {custom ? (
                  <Pick
                    id="role"
                    value={values.role}
                    onChange={(v) => set('role', v as AgentRole)}
                    options={WORK_ROLES.map((r) => ({ value: r, label: AGENT_ROLE_LABELS[r] }))}
                  />
                ) : (
                  <Input id="role" value={AGENT_ROLE_LABELS[values.role]} disabled />
                )}
              </Field>
            </div>
            <Field id="description" label="Description" error={errors.description}>
              <Input
                id="description"
                value={values.description}
                placeholder="What it is good at; the Manager reads this when planning"
                aria-invalid={Boolean(errors.description)}
                onChange={(e) => set('description', e.target.value)}
              />
            </Field>
          </Section>

          <Section title="Brain">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-[1fr_1fr_7rem]">
              <Field id="model" label="AI and model" error={errors.model || errors.engine}>
                <AiPicker
                  variant="field"
                  allowCustom
                  value={values.ai}
                  onChange={(ai) => set('ai', ai)}
                  title="AI for this agent"
                  automatic="Use the workspace's AI"
                />
              </Field>
              <Field id="thinking" label="Thinking">
                <div
                  role="radiogroup"
                  aria-label="Thinking"
                  className="flex h-9 rounded-lg border p-0.5"
                >
                  {(['normal', 'deep'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="radio"
                      aria-checked={values.thinking === t}
                      onClick={() => set('thinking', t)}
                      className={cn(
                        'relative flex flex-1 items-center justify-center rounded-md text-xs transition-colors',
                        values.thinking === t
                          ? 'text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {values.thinking === t && (
                        <motion.span
                          layoutId="thinking-pick"
                          className="absolute inset-0 rounded-md bg-accent"
                          transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                        />
                      )}
                      <span className="relative inline-flex items-center gap-1.5">
                        {t === 'deep' && <Brain className="h-3.5 w-3.5" />}
                        {t === 'deep' ? 'Deep think' : 'Normal'}
                      </span>
                    </button>
                  ))}
                </div>
              </Field>
              <Field
                id="maxTurns"
                label="Max turns"
                error={errors.maxTurns}
                info="The most steps it takes in one run. Then it stops, with its work so far kept."
              >
                <Input
                  id="maxTurns"
                  type="number"
                  min={1}
                  max={500}
                  value={values.maxTurns}
                  aria-invalid={Boolean(errors.maxTurns)}
                  onChange={(e) => set('maxTurns', e.target.value)}
                />
              </Field>
            </div>
            {values.thinking === 'deep' && (
              <p className="-mt-2 text-xs text-muted-foreground">
                Better on hard problems. Slower, and it costs more.
              </p>
            )}
          </Section>

          <Section title="Skills">
            <Field
              id="allowedTools"
              label="Allowed tools"
              error={toolsError}
              hint="Other AIs than Claude Code follow only whether it may change files."
              info="Claude Code tools it may use, e.g. Bash(npm test:*) for one command."
            >
              <ToolsInput
                id="allowedTools"
                value={values.allowedTools}
                invalid={Boolean(toolsError)}
                onChange={(tools) => set('allowedTools', tools)}
              />
            </Field>
            <Field id="instructions" label="Instructions" error={errors.instructions}>
              <Textarea
                id="instructions"
                value={values.instructions}
                aria-invalid={Boolean(errors.instructions)}
                onChange={(e) => set('instructions', e.target.value)}
                rows={12}
                className="font-mono text-xs leading-relaxed"
                spellCheck={false}
              />
            </Field>
          </Section>
        </div>
        <SheetFooter className="flex-row items-center justify-between border-t">
          <div>
            {isOwner && agent?.custom && (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="h-4 w-4" />
                Delete
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={leave}>
              Cancel
            </Button>
            {isOwner ? (
              <SubmitButton pending={create.isPending || update.isPending}>
                {creating ? 'Create agent' : 'Save changes'}
              </SubmitButton>
            ) : (
              <span className="text-xs text-muted-foreground">Only owners can change agents.</span>
            )}
          </div>
        </SheetFooter>
      </form>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {agent?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its tasks are kept. Those not started yet run with the built-in{' '}
              {agent ? AGENT_ROLE_LABELS[agent.role] : ''} instead. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={onDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
