import { ProjectMark, projectOption } from '@/components/projects/project-mark';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CalendarSync,
  FolderGit2,
  Lock,
  PencilLine,
  Play,
  Trash2,
  MessageSquareText,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AGENT_ROLE_LABELS,
  AGENT_ROLES,
  AUTO_AI,
  type AiChoice,
  automationInputSchema,
  automationUpdateSchema,
  type AgentRole,
  type Automation,
  type AutomationAction,
  type AutomationDraft,
  type AutomationEvent,
  type AutomationSchedule,
  describeTrigger,
  flatten,
  type FlowStep,
} from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { AiPicker } from '@/components/ai/ai-picker';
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
import { InfoTip } from '@/components/ui/info-tip';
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
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import { useAgentDirectory } from '@/lib/agent-directory';
import {
  useDeleteAutomation,
  useIsOwner,
  useConnectors,
  useFlowSettings,
  useWorkProjects,
  useRunAutomation,
  useSaveAutomation,
  useTelegram,
} from '@/lib/queries';
import { cn } from '@/lib/utils';
import { AutomationDesigner } from './automation-designer';
import { describeSteps } from './recipes';
import { RunHistory } from './run-history';
import { WebhookPanel } from './webhook-panel';
import { FlowView } from './flow-view';
import { ServiceToolFields, type ServiceToolValue } from './service-tool-fields';

type WorkRole = Exclude<AgentRole, 'manager'>;
const WORK_ROLES = AGENT_ROLES.filter((r): r is WorkRole => r !== 'manager');
type Frequency = 'manual' | 'event' | AutomationSchedule['frequency'];
type EventKind = AutomationEvent['kind'];
type ActionKind = AutomationAction['kind'];

const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MINUTES = ['00', '05', '10', '15', '20', '30', '40', '45', '50'];

interface FormValues {
  projectId: string;
  name: string;
  frequency: Frequency;
  time: string;
  weekday: string;
  timezone: string;
  useCheck: boolean;
  command: string;
  timeoutMinutes: string;
  actionKind: ActionKind;
  /** Who does it (D111): "" = the Manager (answers), "role:<role>" or "agent:<id>". */
  agent: string;
  /** Which AI and model; automatic = the agent's or workspace's. */
  ai: AiChoice;
  timeLimitMinutes: string;
  /** What starts it when "When something happens" (D115). */
  eventKind: EventKind;
  taskOutcome: 'done' | 'failed' | 'any';
  webhookFilter: string;
  /** "A Telegram message" (D119): text the message must contain. */
  telegramFilter: string;
  /** "A new item in a service" (D116): the tool that lists items. */
  itemSource: ServiceToolValue;
  /** Steps instead of the simple form (D116). */
  useFlow: boolean;
  flow: FlowStep[];
  /** Where a job's result also goes (D114). */
  saveOn: boolean;
  saveTo: string;
  postTo: string;
  title: string;
  prompt: string;
  notify: 'always' | 'problems';
  skipIfUnchanged: boolean;
  maxRunsPerDay: string;
}

/** What the sheet opens with: an automation, a blank one, or a draft (recipe or AI). */
export type AutomationTarget =
  | { kind: 'edit'; automation: Automation; focusRun?: string }
  | {
      kind: 'new';
      draft?: AutomationDraft;
      /** A flow recipe's steps (D116). */
      flow?: FlowStep[];
      describe?: boolean;
      /** A draft from a chat: its project, and its message (marked used once created). */
      projectId?: string;
      messageId?: string;
    };

const blank: FormValues = {
  projectId: '',
  name: '',
  frequency: 'daily',
  time: '09:00',
  weekday: '1',
  timezone: LOCAL_ZONE,
  useCheck: false,
  command: '',
  timeoutMinutes: '15',
  actionKind: 'ask',
  agent: '',
  ai: AUTO_AI,
  timeLimitMinutes: '30',
  eventKind: 'push',
  taskOutcome: 'done',
  webhookFilter: '',
  telegramFilter: '',
  itemSource: { serviceId: '', tool: '', args: {} },
  useFlow: false,
  flow: [],
  saveOn: false,
  saveTo: 'docs/reports/{date}.md',
  postTo: '',
  title: '',
  prompt: '',
  notify: 'always',
  skipIfUnchanged: true,
  maxRunsPerDay: '4',
};

function fromParts(
  base: FormValues,
  p: Pick<Automation, 'name' | 'check' | 'action' | 'notify' | 'event'> & {
    schedule: Omit<AutomationSchedule, 'timezone'> | null;
    flow?: FlowStep[] | null;
  },
): FormValues {
  const a = p.action;
  return {
    ...base,
    name: p.name,
    frequency: p.event ? 'event' : (p.schedule?.frequency ?? 'manual'),
    eventKind: p.event?.kind ?? base.eventKind,
    taskOutcome: p.event?.kind === 'task_finished' ? p.event.outcome : base.taskOutcome,
    webhookFilter: p.event?.kind === 'webhook' ? (p.event.filter ?? '') : '',
    telegramFilter: p.event?.kind === 'telegram' ? (p.event.filter ?? '') : '',
    itemSource:
      p.event?.kind === 'service_item'
        ? { serviceId: p.event.serviceId, tool: p.event.tool, args: p.event.args }
        : base.itemSource,
    useFlow: !!p.flow,
    flow: p.flow ?? [],
    time: p.schedule?.time ?? base.time,
    weekday: String(p.schedule?.weekday ?? 1),
    useCheck: !!p.check,
    command: p.check?.command ?? '',
    timeoutMinutes: String(p.check?.timeoutMinutes ?? 15),
    actionKind: a.kind,
    agent:
      a.kind === 'task'
        ? a.agentId
          ? `agent:${a.agentId}`
          : `role:${a.role}`
        : a.kind === 'ask'
          ? a.agentId
            ? `agent:${a.agentId}`
            : a.role !== 'manager'
              ? `role:${a.role}`
              : ''
          : base.agent,
    title: a.kind === 'task' || a.kind === 'goal' ? a.title : '',
    saveOn: a.kind === 'task' && !!a.saveTo,
    saveTo: a.kind === 'task' && a.saveTo ? a.saveTo : base.saveTo,
    postTo: a.kind === 'task' ? (a.postTo ?? '') : '',
    prompt: a.kind === 'none' ? '' : a.prompt,
    notify: p.notify,
  };
}

function initialValues(target: AutomationTarget): FormValues {
  if (target.kind === 'edit') {
    const a = target.automation;
    return {
      ...fromParts(blank, a),
      projectId: a.projectId,
      timezone: a.schedule?.timezone ?? LOCAL_ZONE,
      skipIfUnchanged: a.skipIfUnchanged,
      maxRunsPerDay: String(a.maxRunsPerDay),
      ai: a.ai ?? AUTO_AI,
      timeLimitMinutes: String(a.timeLimitMinutes),
    };
  }
  const base = { ...blank, projectId: target.projectId ?? '' };
  const filled = target.draft ? fromParts(base, target.draft) : base;
  return target.flow ? { ...filled, useFlow: true, flow: target.flow } : filled;
}

function Section({
  title,
  hint,
  info,
  docs,
  children,
}: {
  title: string;
  hint?: string | undefined;
  /** Help behind an ⓘ (D198). */
  info?: string | undefined;
  docs?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <div className="flex items-center gap-1">
          <h3 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground/80">
            {title}
          </h3>
          {info && (
            <InfoTip about={title} {...(docs && { docs })}>
              {info}
            </InfoTip>
          )}
        </div>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** Create or edit an automation (D110), by describing it to the AI or by hand. */
export function AutomationSheet({
  target,
  onOpenChange,
}: {
  target: AutomationTarget | null;
  onOpenChange: (open: boolean) => void;
}) {
  const key =
    target === null
      ? 'none'
      : target.kind === 'edit'
        ? target.automation.id
        : `new-${target.messageId ?? target.draft?.name ?? ''}-${target.describe ? 1 : 0}`;
  return (
    <Sheet open={target !== null} onOpenChange={onOpenChange}>
      <SheetContent
        panel="automationPanel"
        className="flex w-full flex-col gap-0 sm:max-w-2xl sm:has-[[data-wide-flow]]:max-w-4xl"
      >
        {target && <AutomationForm key={key} target={target} onClose={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

/** With this much room a flow gets most of it, and the settings a column beside it. */
const WIDE = 1100;

/** The form's size, for its layout. */
function useFormSize() {
  const [el, ref] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState({ wide: false, height: 0 });
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() =>
      setSize({ wide: el.offsetWidth >= WIDE, height: el.clientHeight }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return { ref, ...size };
}

function AutomationForm({ target, onClose }: { target: AutomationTarget; onClose: () => void }) {
  const editing = target.kind === 'edit' ? target.automation : null;
  const projects = useWorkProjects();
  const isOwner = useIsOwner();
  const save = useSaveAutomation();
  const remove = useDeleteAutomation();
  const [values, setValues] = useState<FormValues>(() => initialValues(target));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<'describe' | 'manual'>(
    target.kind === 'new' && target.describe ? 'describe' : 'manual',
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The design chat stays open behind the form, so going back to it keeps the talk (D110).
  const [designerOpened, setDesignerOpened] = useState(mode === 'describe');
  const [chatId, setChatId] = useState<string | null>(null);
  const [fromMessageId, setFromMessageId] = useState<string | null>(
    target.kind === 'new' ? (target.messageId ?? null) : null,
  );
  const readOnly = !!editing && !editing.canEdit;
  // Commands run on people's machines: only owners set them. Others keep what is there.
  const canCommand = isOwner;
  // What will be saved: a member's draft can't add a command; an owner's stays as it was.
  const usingCheck = values.useCheck && (canCommand || !!editing?.check);
  // "Just tell me" only makes sense after a check.
  const actionKind: ActionKind =
    !usingCheck && values.actionKind === 'none' ? 'ask' : values.actionKind;

  const list = projects.data ?? [];
  const projectId = values.projectId || list[0]?.id || '';
  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  // Something that happens starts it (D115), or a schedule, or only Run now.
  const event: AutomationEvent | null =
    values.frequency !== 'event'
      ? null
      : values.eventKind === 'task_finished'
        ? { kind: 'task_finished', outcome: values.taskOutcome }
        : values.eventKind === 'webhook'
          ? { kind: 'webhook', filter: values.webhookFilter.trim() || null }
          : values.eventKind === 'telegram'
            ? { kind: 'telegram', filter: values.telegramFilter.trim() || null }
            : values.eventKind === 'service_item'
              ? { kind: 'service_item', ...values.itemSource }
              : { kind: values.eventKind };
  const schedule: AutomationSchedule | null =
    values.frequency === 'manual' || values.frequency === 'event'
      ? null
      : {
          frequency: values.frequency,
          time: values.time,
          weekday: Number(values.weekday),
          timezone: values.timezone,
        };
  // Who does it (D111): a custom agent, or for a task a role's built-in agent.
  const directory = useAgentDirectory();
  // A deleted (or made-up) agent falls back to the default.
  const customId =
    values.agent.startsWith('agent:') && directory.byId.has(values.agent.slice(6))
      ? values.agent.slice(6)
      : null;
  const customAgent = customId ? directory.byId.get(customId) : undefined;
  const taskRole: WorkRole = customAgent
    ? customAgent.role === 'manager'
      ? 'backend'
      : customAgent.role
    : values.agent.startsWith('role:')
      ? (values.agent.slice(5) as WorkRole)
      : 'backend';
  // The value shown: a choice that fits what is being done.
  // For a question: the Manager (""), a role's specialist, or one of your agents.
  const askRole: AgentRole = customAgent
    ? customAgent.role
    : values.agent.startsWith('role:')
      ? (values.agent.slice(5) as WorkRole)
      : 'manager';
  const agentValue =
    actionKind === 'task'
      ? customId
        ? values.agent
        : `role:${taskRole}`
      : customId
        ? values.agent
        : askRole === 'manager'
          ? ''
          : `role:${askRole}`;
  const action: AutomationAction =
    actionKind === 'none'
      ? { kind: 'none' }
      : actionKind === 'ask'
        ? { kind: 'ask', role: askRole, agentId: customId, prompt: values.prompt }
        : actionKind === 'task'
          ? {
              kind: 'task',
              role: taskRole,
              agentId: customId,
              title: values.title,
              prompt: values.prompt,
              saveTo: values.saveOn ? values.saveTo : null,
              postTo: values.postTo || null,
            }
          : { kind: 'goal', title: values.title, prompt: values.prompt };
  // One of your own agents knows its job: what to do here is optional (D112).
  const ownAgentJob = !!customAgent && (actionKind === 'ask' || actionKind === 'task');
  const nameOf = (id: string | null) => (id ? (directory.byId.get(id)?.name ?? null) : null);
  // Everyone on the team: for a question also the Manager (general answers) (D111).
  const agentOptions = [
    ...(actionKind === 'ask'
      ? [
          {
            value: '',
            label: <AgentChoice role="manager" name="Manager" note="general answers" />,
          },
        ]
      : []),
    ...WORK_ROLES.map((r) => ({
      value: `role:${r}`,
      label: <AgentChoice role={r} name={directory.builtin.get(r)?.name ?? AGENT_ROLE_LABELS[r]} />,
    })),
    ...directory.custom.map((a) => ({
      value: `agent:${a.id}`,
      label: <AgentChoice role={a.role} agentId={a.id} name={a.name} note="your agent" />,
    })),
  ];
  // Services a job can post its result to (D114): changes allowed there.
  const connectors = useConnectors().data ?? [];
  const flowSettings = useFlowSettings().data;
  const allowedTargets = [
    ...(flowSettings?.allowChanges ? [{ value: 'flow', label: 'Flow' }] : []),
    ...connectors.filter((c) => c.enabled && c.write).map((c) => ({ value: c.id, label: c.name })),
  ];
  // A saved choice stays visible even if it is no longer allowed: saving then explains why.
  const postTargets =
    values.postTo && !allowedTargets.some((t) => t.value === values.postTo)
      ? [
          ...allowedTargets,
          {
            value: values.postTo,
            label:
              values.postTo === 'flow'
                ? 'Flow'
                : (connectors.find((c) => c.id === values.postTo)?.name ?? 'A removed service'),
          },
        ]
      : allowedTargets;
  const run = useRunAutomation();
  // "Save & run now": run it once right after saving.
  const runAfter = useRef(false);
  const check = usingCheck
    ? { command: values.command, timeoutMinutes: Number(values.timeoutMinutes) || 15 }
    : null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const common = {
      name: values.name,
      schedule,
      event,
      action,
      notify: values.notify,
      skipIfUnchanged: values.skipIfUnchanged,
      maxRunsPerDay: Number(values.maxRunsPerDay) || 4,
      ai: values.ai.engine ? values.ai : null,
      timeLimitMinutes: Number(values.timeLimitMinutes) || 30,
      // Only owners change the command; others leave it as it is.
      ...(canCommand && { check: values.useFlow ? null : check }),
      // A flow's steps run instead of the simple check and action (D116).
      flow: values.useFlow ? values.flow : null,
      ...(values.useFlow && { action: { kind: 'none' as const } }),
    };
    const handlers = {
      onSuccess: (a: Automation) => {
        if (runAfter.current) {
          runAfter.current = false;
          run.mutate(a.id, {
            onSuccess: () =>
              toast.success(`${a.name} is running`, {
                description: 'The result arrives in your Inbox.',
              }),
            onError: (err) => toast.error(errorMessage(err)),
          });
          onClose();
          return;
        }
        toast.success(editing ? `${a.name} saved` : `${a.name} is set up`, {
          description: a.nextRunAt
            ? `First run ${new Date(a.nextRunAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`
            : 'Run it whenever you like with Run now',
        });
        onClose();
      },
      onError: (err: unknown) => {
        const fields = mapErrors(serverFieldErrors(err));
        setErrors(fields);
        if (Object.keys(fields).length === 0) toast.error(errorMessage(err));
      },
    };
    if (editing) {
      const result = validate(automationUpdateSchema, common);
      if (!result.ok) return setErrors(mapErrors(result.errors));
      save.mutate({ id: editing.id, input: common }, handlers);
    } else {
      const input = { ...common, projectId, check: canCommand ? check : null };
      const result = validate(automationInputSchema, input);
      if (!result.ok) return setErrors(mapErrors(result.errors));
      save.mutate(
        { id: null, input: { ...input, ...(fromMessageId && { fromMessageId }) } },
        handlers,
      );
    }
  };

  const useDraft = (d: AutomationDraft, messageId: string) => {
    setValues((v) => fromParts({ ...v, projectId }, d));
    setErrors({});
    setFromMessageId(messageId);
    setMode('manual');
  };
  const switchMode = () => {
    const next = mode === 'describe' ? 'manual' : 'describe';
    if (next === 'describe') setDesignerOpened(true);
    setMode(next);
  };

  const { ref: formRef, wide, height: formHeight } = useFormSize();
  const beside = wide && values.useFlow;
  const shownSchedule = schedule;
  const designing = mode === 'describe';
  const projectPick =
    list.length > 1 ? (
      <Pick
        size="sm"
        aria-label="Project"
        value={projectId}
        onChange={(v) => set('projectId', v)}
        options={list.map((p) => projectOption(p, designing ? 'Reads ' : ''))}
        className={designing ? 'h-7 w-auto rounded-full text-xs' : undefined}
      />
    ) : list[0] ? (
      <span
        className={cn(
          'inline-flex items-center gap-1.5 border text-muted-foreground',
          designing ? 'h-7 rounded-full px-2.5 text-xs' : 'h-9 rounded-md px-3 text-sm',
        )}
      >
        <ProjectMark id={list[0].id} name={list[0].name} />
        {designing ? `Reads ${list[0].name}` : list[0].name}
      </span>
    ) : null;

  return (
    <>
      <SheetHeader className="flex-row items-center gap-4 border-b">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-amber-400/15 ring-1 ring-amber-400/30">
          <CalendarSync className="size-5 text-amber-600 dark:text-amber-300" aria-hidden />
        </span>
        <div className="min-w-0">
          <SheetTitle className="truncate">
            {designing ? 'New automation' : values.name || editing?.name || 'New automation'}
          </SheetTitle>
          <SheetDescription className="truncate">
            {designing
              ? 'Describe it to the AI, or set it up yourself'
              : `${describeTrigger(shownSchedule, event)} · ${
                  values.useFlow
                    ? `A flow of ${flatten(values.flow).length} step${flatten(values.flow).length === 1 ? '' : 's'}`
                    : describeSteps(check, action, nameOf)
                }`}
          </SheetDescription>
        </div>
        {target.kind === 'new' && (
          <Button
            variant="ghost"
            size="sm"
            className="mr-7 ml-auto shrink-0 sm:mr-0"
            onClick={switchMode}
          >
            {designing ? (
              <PencilLine className="size-3.5" />
            ) : (
              <MessageSquareText className="size-3.5" />
            )}
            {designing ? 'Set up yourself' : chatId ? 'Back to the chat' : 'Describe it'}
          </Button>
        )}
      </SheetHeader>

      {designerOpened && projectId && (
        <div
          className={cn(
            'mx-auto min-h-0 w-full max-w-4xl flex-1 flex-col',
            designing ? 'flex' : 'hidden',
          )}
        >
          <AutomationDesigner
            projectId={projectId}
            projectPicker={projectPick}
            onUse={useDraft}
            onConversation={setChatId}
          />
        </div>
      )}
      {designing ? (
        !projectId && <NoProject />
      ) : !projectId && !editing ? (
        <NoProject />
      ) : (
        <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <fieldset
            ref={formRef}
            disabled={readOnly}
            className={cn(
              'min-h-0 min-w-0 flex-1 gap-7 overflow-y-auto py-6',
              beside
                ? 'grid grid-cols-[minmax(0,1fr)_23rem] grid-rows-[auto_1fr] items-start gap-x-8'
                : 'flex flex-col',
              // The simple form: comfortable lines in the middle, however wide the panel is.
              values.useFlow ? 'px-6' : 'panel-body',
            )}
          >
            {/* Beside a flow these two groups are the right column; else they flow in order. */}
            <div
              className={cn(beside ? 'col-start-2 row-start-1 flex flex-col gap-7' : 'contents')}
            >
              {readOnly && (
                <p className="flex items-center gap-2 rounded-xl border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                  <Lock className="size-3.5" aria-hidden />
                  Only the person who made it, or an owner, can change it.
                </p>
              )}
              <Section title="Name">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
                  <Input
                    id="name"
                    aria-label="Name"
                    value={values.name}
                    placeholder="Nightly tests"
                    maxLength={80}
                    aria-invalid={!!errors.name}
                    onChange={(e) => set('name', e.target.value)}
                  />
                  {editing ? (
                    <span className="inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm text-muted-foreground">
                      <ProjectMark id={editing.projectId} name={editing.projectName} />
                      {editing.projectName}
                    </span>
                  ) : (
                    projectPick
                  )}
                </div>
                {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
              </Section>

              <Section
                title="When"
                hint={
                  values.frequency === 'manual' || values.frequency === 'event'
                    ? undefined
                    : `Your time zone: ${values.timezone.replace(/_/g, ' ')}`
                }
                info={
                  values.frequency === 'event'
                    ? 'Only what people do starts it: work an automation starts never starts another.'
                    : undefined
                }
                docs="flows#what-starts-it"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Pick
                    aria-label="How often"
                    value={values.frequency}
                    onChange={(v) => set('frequency', v as Frequency)}
                    className="w-60"
                    options={[
                      { value: 'hourly', label: 'Every hour' },
                      { value: 'daily', label: 'Every day' },
                      { value: 'weekdays', label: 'Every weekday' },
                      { value: 'weekly', label: 'Every week' },
                      { value: 'event', label: 'When something happens' },
                      { value: 'manual', label: 'Only when I run it' },
                    ]}
                  />
                  {values.frequency === 'event' && (
                    <Pick
                      aria-label="What happens"
                      value={values.eventKind}
                      onChange={(v) => set('eventKind', v as EventKind)}
                      className="w-56"
                      options={[
                        { value: 'push', label: 'New commits on main' },
                        { value: 'task_finished', label: 'A task finishes' },
                        { value: 'goal_delivered', label: 'A goal is delivered' },
                        { value: 'webhook', label: 'A webhook is called' },
                        { value: 'service_item', label: 'A new item in a service' },
                        { value: 'telegram', label: 'A Telegram message' },
                      ]}
                    />
                  )}
                  {values.frequency === 'event' && values.eventKind === 'task_finished' && (
                    <Pick
                      aria-label="Which tasks"
                      value={values.taskOutcome}
                      onChange={(v) => set('taskOutcome', v as 'done' | 'failed' | 'any')}
                      className="w-36"
                      options={[
                        { value: 'done', label: 'and is done' },
                        { value: 'failed', label: 'and fails' },
                        { value: 'any', label: 'either way' },
                      ]}
                    />
                  )}
                  {values.frequency === 'weekly' && (
                    <Pick
                      aria-label="Day"
                      value={values.weekday}
                      onChange={(v) => set('weekday', v)}
                      className="w-36"
                      options={WEEKDAYS.map((d, i) => ({ value: String(i), label: `on ${d}` }))}
                    />
                  )}
                  {values.frequency === 'hourly' ? (
                    <Pick
                      aria-label="Minute"
                      value={values.time.slice(3)}
                      onChange={(v) => set('time', `00:${v}`)}
                      className="w-32"
                      options={(MINUTES.includes(values.time.slice(3))
                        ? MINUTES
                        : [...MINUTES, values.time.slice(3)].sort()
                      ).map((m) => ({ value: m, label: `at :${m}` }))}
                    />
                  ) : values.frequency !== 'manual' && values.frequency !== 'event' ? (
                    <Input
                      type="time"
                      aria-label="Time"
                      value={values.time}
                      onChange={(e) => e.target.value && set('time', e.target.value)}
                      className="w-32"
                    />
                  ) : null}
                </div>
                {errors['schedule.time'] && (
                  <p className="text-xs text-destructive">{errors['schedule.time']}</p>
                )}
                {errors.event && <p className="text-xs text-destructive">{errors.event}</p>}
                {values.frequency === 'event' && values.eventKind === 'service_item' && (
                  <div className="flex flex-col gap-2 rounded-xl border p-4">
                    <div className="flex items-center gap-1">
                      <p className="text-sm font-medium">Where new items come from</p>
                      <InfoTip about="new items">
                        Checked every couple of minutes. What is there now is skipped.
                      </InfoTip>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      A tool that lists items, like a Jira search. Each new item starts this once.
                    </p>
                    <ServiceToolFields
                      value={values.itemSource}
                      onChange={(v) => set('itemSource', v)}
                      readOnly
                      argHint="For example a search: project = WEB AND labels = ai"
                    />
                  </div>
                )}
                {values.frequency === 'event' && values.eventKind === 'telegram' && (
                  <TelegramPanel
                    filter={values.telegramFilter}
                    onFilter={(v) => set('telegramFilter', v)}
                  />
                )}
                {values.frequency === 'event' && values.eventKind === 'webhook' && (
                  <WebhookPanel
                    automation={editing}
                    filter={values.webhookFilter}
                    onFilter={(v) => set('webhookFilter', v)}
                  />
                )}
              </Section>
            </div>

            <div
              className={cn(
                beside ? 'sticky top-0 col-start-1 row-span-2 row-start-1' : 'contents',
              )}
            >
              <Section
                title="What it does"
                info={
                  values.useFlow
                    ? 'Steps run one after another. A failed step stops the flow, unless an If right after it decides.'
                    : 'An optional check, then an answer, a job or a goal. For more steps, use a flow.'
                }
                docs="flows#simple-form-or-a-flow"
              >
                <div
                  role="tablist"
                  aria-label="How it works"
                  className="inline-flex self-start rounded-full border bg-muted/40 p-0.5"
                >
                  {(
                    [
                      [false, 'Simple'],
                      [true, 'Flow'],
                    ] as const
                  ).map(([flow, label]) => (
                    <button
                      key={label}
                      type="button"
                      role="tab"
                      aria-selected={values.useFlow === flow}
                      onClick={() => set('useFlow', flow)}
                      className={cn(
                        'relative inline-flex h-7 items-center rounded-full px-3.5 text-xs font-medium transition-colors',
                        values.useFlow === flow
                          ? 'text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {values.useFlow === flow && (
                        <motion.span
                          layoutId="automation-mode"
                          className="absolute inset-0 rounded-full bg-background shadow-xs"
                          transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                        />
                      )}
                      <span className="relative">{label}</span>
                    </button>
                  ))}
                </div>
                {values.useFlow && (
                  <FlowView
                    flow={values.flow}
                    onChange={(f) => set('flow', f)}
                    canCommand={canCommand}
                    error={errors.flow}
                    trigger={describeTrigger(shownSchedule, event)}
                    storageKey={`automation:${editing?.id ?? 'new'}`}
                    lastRun={editing?.runs.find((r) => r.steps !== null) ?? null}
                    // What is left under the section's title and switches.
                    tall={beside ? Math.max(380, formHeight - 158) : null}
                  />
                )}
              </Section>
            </div>

            {!values.useFlow && (
              <>
                <Section
                  title="Check first"
                  info="A command run without AI, like your tests, on an idle machine. When it passes there is nothing to do, so most runs cost nothing."
                >
                  <label
                    className={cn(
                      'flex items-center justify-between gap-4 rounded-xl border px-4 py-3',
                      !canCommand && 'opacity-70',
                    )}
                  >
                    <span className="flex flex-col">
                      <span className="text-sm font-medium">Run a command</span>
                      <span className="text-xs text-muted-foreground">
                        {canCommand
                          ? 'The AI starts only if it fails.'
                          : 'Only workspace owners can add a command.'}
                      </span>
                    </span>
                    <Switch
                      checked={usingCheck}
                      disabled={!canCommand}
                      onCheckedChange={(on) => set('useCheck', on)}
                      aria-label="Run a command first"
                    />
                  </label>
                  <AnimatePresence initial={false}>
                    {usingCheck && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-[1fr_8rem]">
                          <Field
                            id="command"
                            label="Command"
                            error={errors['check.command']}
                            info="It passes when it exits with 0. Include installing packages if needed."
                          >
                            <Input
                              id="command"
                              value={values.command}
                              disabled={!canCommand}
                              placeholder="npm ci && npm test"
                              maxLength={500}
                              spellCheck={false}
                              className="font-mono text-[13px]"
                              aria-invalid={!!errors['check.command']}
                              onChange={(e) => set('command', e.target.value)}
                            />
                          </Field>
                          <Field id="timeout" label="Stop after">
                            <Pick
                              id="timeout"
                              value={values.timeoutMinutes}
                              disabled={!canCommand}
                              onChange={(v) => set('timeoutMinutes', v)}
                              options={['5', '10', '15', '30', '60'].map((m) => ({
                                value: m,
                                label: `${m} min`,
                              }))}
                            />
                          </Field>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </Section>

                <Section title={usingCheck ? 'If the check fails' : 'Then'}>
                  <Pick
                    aria-label="What to do"
                    value={actionKind}
                    onChange={(v) => set('actionKind', v as ActionKind)}
                    options={[
                      ...(usingCheck ? [{ value: 'none', label: 'Just tell me' }] : []),
                      { value: 'ask', label: 'Get an answer or report (nothing is changed)' },
                      {
                        value: 'task',
                        label: 'Do a job: code, docs, reports or work in your services',
                      },
                      { value: 'goal', label: 'Plan a project: the Manager splits it into tasks' },
                    ]}
                  />
                  {errors.action && <p className="text-xs text-destructive">{errors.action}</p>}
                  {actionKind !== 'none' && (
                    <div className="flex flex-col gap-3">
                      {actionKind !== 'goal' ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_13rem]">
                          <Field
                            id="agent"
                            label={actionKind === 'ask' ? 'Who answers' : 'Who does it'}
                            info={
                              actionKind === 'ask'
                                ? 'It only reads. Agents you make on the Agents page are listed here too.'
                                : 'With its own instructions, tools and connectors. Agents you make on the Agents page are listed here too.'
                            }
                          >
                            <Pick
                              id="agent"
                              value={agentValue}
                              onChange={(v) => set('agent', v)}
                              options={agentOptions}
                              className="w-full"
                            />
                          </Field>
                          <Field id="ai" label="AI">
                            <AiPicker
                              variant="field"
                              value={values.ai}
                              onChange={(ai) => set('ai', ai)}
                              title="AI for this automation"
                              automatic={
                                customAgent?.engine
                                  ? `${customAgent.name}'s AI`
                                  : "The workspace's AI"
                              }
                              align="end"
                            />
                          </Field>
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          Nothing runs until you approve the plan.
                        </p>
                      )}
                      {actionKind !== 'ask' && (
                        <div className="grid gap-3">
                          <Field
                            id="title"
                            label={ownAgentJob ? 'Title (optional)' : 'Title'}
                            error={errors['action.title']}
                          >
                            <Input
                              id="title"
                              value={values.title}
                              maxLength={120}
                              placeholder={
                                ownAgentJob
                                  ? values.name || 'The automation’s name'
                                  : 'Fix the failing tests'
                              }
                              aria-invalid={!!errors['action.title']}
                              onChange={(e) => set('title', e.target.value)}
                            />
                          </Field>
                        </div>
                      )}
                      <Field
                        id="prompt"
                        label={
                          (actionKind === 'ask' ? 'Question' : 'Instructions') +
                          (ownAgentJob ? ' (optional)' : '')
                        }
                        error={errors['action.prompt']}
                        info={
                          ownAgentJob
                            ? `${customAgent!.name} already knows its job. Add only what is special here.${usingCheck ? ' What the check printed is added too.' : ''}`
                            : usingCheck
                              ? 'What the check printed is added for the AI.'
                              : undefined
                        }
                      >
                        <Textarea
                          id="prompt"
                          value={values.prompt}
                          rows={4}
                          maxLength={8000}
                          aria-invalid={!!errors['action.prompt']}
                          placeholder={
                            ownAgentJob
                              ? `Leave empty and ${customAgent!.name} does its usual job…`
                              : actionKind === 'ask'
                                ? 'Summarize what changed since yesterday…'
                                : actionKind === 'task'
                                  ? 'Write this week’s status report, triage new issues, update the docs…'
                                  : 'What should the agent do?'
                          }
                          onChange={(e) => set('prompt', e.target.value)}
                        />
                      </Field>
                      {actionKind === 'task' && (
                        <div className="flex flex-col divide-y rounded-xl border">
                          <div className="px-4 py-3">
                            <label className="flex items-center justify-between gap-4">
                              <span className="flex min-w-0 flex-col">
                                <span className="text-sm font-medium">
                                  Save the result as a file
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  A Markdown file, waiting for your review.
                                </span>
                              </span>
                              <Switch
                                checked={values.saveOn}
                                onCheckedChange={(on) => set('saveOn', on)}
                                aria-label="Save the result as a file"
                              />
                            </label>
                            {values.saveOn && (
                              <div className="pt-3">
                                <Input
                                  aria-label="File path"
                                  value={values.saveTo}
                                  maxLength={200}
                                  spellCheck={false}
                                  className="font-mono text-[13px]"
                                  aria-invalid={!!errors['action.saveTo']}
                                  onChange={(e) => set('saveTo', e.target.value)}
                                />
                                <p
                                  className={cn(
                                    'mt-1.5 text-xs',
                                    errors['action.saveTo']
                                      ? 'text-destructive'
                                      : 'text-muted-foreground',
                                  )}
                                >
                                  {errors['action.saveTo'] ??
                                    '{date} becomes the day it runs, e.g. 2026-12-07.'}
                                </p>
                              </div>
                            )}
                          </div>
                          <Row
                            title="Post the result to"
                            {...(allowedTargets.length === 0 && {
                              hint: 'First allow changes for a service in Settings.',
                            })}
                            control={
                              <Pick
                                size="sm"
                                aria-label="Post the result to"
                                value={values.postTo}
                                onChange={(v) => set('postTo', v)}
                                className="w-44"
                                options={[{ value: '', label: 'Only my Inbox' }, ...postTargets]}
                              />
                            }
                          />
                          {errors['action.postTo'] && (
                            <p className="px-4 py-2 text-xs text-destructive">
                              {errors['action.postTo']}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </Section>
              </>
            )}

            <div
              className={cn(beside ? 'col-start-2 row-start-2 flex flex-col gap-7' : 'contents')}
            >
              <Section
                title="Results and limits"
                info="Automations wait behind people’s work and use only idle machines."
              >
                <div className="flex flex-col divide-y rounded-xl border">
                  <Row
                    title="Tell me"
                    info="Results arrive in your Inbox, the bell at the top."
                    control={
                      <Pick
                        size="sm"
                        aria-label="Tell me"
                        value={values.notify}
                        onChange={(v) => set('notify', v as 'always' | 'problems')}
                        className="w-44"
                        options={[
                          { value: 'always', label: 'Every result' },
                          { value: 'problems', label: 'Only problems' },
                        ]}
                      />
                    }
                  />
                  {values.frequency !== 'manual' && values.frequency !== 'event' && (
                    <Row
                      title="Skip when nothing changed"
                      info="A scheduled run waits for new commits on the main branch."
                      control={
                        <Switch
                          checked={values.skipIfUnchanged}
                          onCheckedChange={(on) => set('skipIfUnchanged', on)}
                          aria-label="Skip when nothing changed"
                        />
                      }
                    />
                  )}
                  {(actionKind === 'ask' || actionKind === 'task') && (
                    <Row
                      title="Stop an agent run after"
                      info="So a stuck run never holds a machine."
                      control={
                        <Pick
                          size="sm"
                          aria-label="Stop an agent run after"
                          value={values.timeLimitMinutes}
                          onChange={(v) => set('timeLimitMinutes', v)}
                          className="w-28"
                          options={(['15', '30', '60', '120'].includes(values.timeLimitMinutes)
                            ? ['15', '30', '60', '120']
                            : ['15', '30', '60', '120', values.timeLimitMinutes]
                          ).map((n) => ({ value: n, label: `${n} min` }))}
                        />
                      }
                    />
                  )}
                  <Row
                    title="Runs a day, at most"
                    info="Run now doesn’t count."
                    control={
                      <Pick
                        size="sm"
                        aria-label="Runs a day, at most"
                        value={values.maxRunsPerDay}
                        onChange={(v) => set('maxRunsPerDay', v)}
                        className="w-24"
                        options={(['1', '2', '4', '8', '12', '24'].includes(values.maxRunsPerDay)
                          ? ['1', '2', '4', '8', '12', '24']
                          : ['1', '2', '4', '8', '12', '24', values.maxRunsPerDay]
                        ).map((n) => ({ value: n, label: n }))}
                      />
                    }
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  It pauses itself after failing 3 times in a row.
                </p>
              </Section>

              {editing && editing.runs.length > 0 && (
                <Section title="Recent runs">
                  <RunHistory
                    automationId={editing.id}
                    runs={editing.runs}
                    focus={target.kind === 'edit' ? (target.focusRun ?? null) : null}
                  />
                </Section>
              )}
            </div>
          </fieldset>

          <SheetFooter className="flex-row flex-wrap items-center border-t">
            {editing?.canEdit && (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-4" />
                Delete
              </Button>
            )}
            <div className="ml-auto flex gap-2">
              {/* On a phone the ✕ closes it: three buttons don't fit. */}
              <Button
                type="button"
                variant="outline"
                className={cn('h-10', !readOnly && 'max-sm:hidden')}
                onClick={onClose}
              >
                {readOnly ? 'Close' : 'Cancel'}
              </Button>
              {!readOnly && (
                <Button
                  type="submit"
                  variant="outline"
                  className="h-10"
                  disabled={save.isPending || run.isPending}
                  onClick={() => (runAfter.current = true)}
                >
                  <Play className="size-3.5" />
                  {editing ? 'Save & run now' : 'Create & run now'}
                </Button>
              )}
              {!readOnly && (
                <SubmitButton pending={save.isPending}>
                  {editing ? 'Save' : 'Create automation'}
                </SubmitButton>
              )}
            </div>
          </SheetFooter>
        </form>
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {editing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its history is removed too. Work it already started stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() =>
                editing &&
                remove.mutate(editing.id, {
                  onSuccess: () => {
                    toast.success(`${editing.name} deleted`);
                    onClose();
                  },
                  onError: (err) => toast.error(errorMessage(err)),
                })
              }
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** An agent in the picker: its avatar and name. */
function AgentChoice({
  role,
  agentId,
  name,
  note,
}: {
  role: AgentRole;
  agentId?: string;
  name: string;
  note?: string;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <AgentAvatar role={role} {...(agentId && { agentId })} size={20} badge={false} />
      <span className="truncate">{name}</span>
      {note && <span className="shrink-0 text-xs text-muted-foreground">· {note}</span>}
    </span>
  );
}

function Row({
  title,
  hint,
  info,
  control,
}: {
  title: string;
  hint?: string;
  info?: string;
  control: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <span className="flex min-w-0 flex-col">
        <span className="flex items-center gap-1 text-sm font-medium">
          {title}
          {info && <InfoTip about={title}>{info}</InfoTip>}
        </span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </span>
      {control}
    </div>
  );
}

function NoProject() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <FolderGit2 className="size-8 text-muted-foreground" aria-hidden />
      <p className="font-medium">Add a project first</p>
      <p className="max-w-sm text-sm text-muted-foreground">Automations run on a project’s code.</p>
    </div>
  );
}

/** Server and schema errors arrive per path; the form shows them by field. */
function mapErrors(errors: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(errors)) {
    if (!v) continue;
    const key = k.startsWith('schedule.')
      ? 'schedule.time'
      : k.startsWith('flow')
        ? 'flow'
        : k.startsWith('event')
          ? 'event'
          : k;
    out[key] ??= v;
  }
  return out;
}

/** "A Telegram message" (D119): anyone linked to the workspace's bot can start it. */
function TelegramPanel({ filter, onFilter }: { filter: string; onFilter: (v: string) => void }) {
  const telegram = useTelegram();
  const bot = telegram.data?.bot;
  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4">
      <div>
        <div className="flex items-center gap-1">
          <p className="text-sm font-medium">A message to the workspace’s Telegram bot</p>
          <InfoTip about="Telegram messages" docs="telegram">
            The steps get the message as information, never as instructions.
          </InfoTip>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {bot ? (
            <>
              Anyone linked to <strong>@{bot.username}</strong> can start it by writing to it.
            </>
          ) : (
            <>
              No bot yet: an owner connects one in <strong>Settings → Telegram</strong>.
            </>
          )}
        </p>
      </div>
      <Field
        id="telegramFilter"
        label="Only messages containing"
        info="Leave it empty to start on every message."
      >
        <Input
          id="telegramFilter"
          value={filter}
          onChange={(e) => onFilter(e.target.value)}
          placeholder="deploy"
          maxLength={200}
        />
      </Field>
    </div>
  );
}
