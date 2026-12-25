import { useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Bot,
  ChevronDown,
  GitBranch,
  GitPullRequest,
  Plug,
  Plus,
  ShieldCheck,
  Terminal,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  AGENT_ROLE_LABELS,
  AGENT_ROLES,
  AUTO_AI,
  flatten,
  newStepId,
  type AgentRole,
  type AiChoice,
  type FlowStep,
  type StepStatus,
} from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { AiPicker } from '@/components/ai/ai-picker';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Pick } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAgentDirectory } from '@/lib/agent-directory';
import { cn } from '@/lib/utils';
import { ServiceToolFields } from './service-tool-fields';

export type Kind = FlowStep['kind'];

export const KINDS: { kind: Kind; label: string; hint: string; icon: typeof Bot; tint: string }[] =
  [
    {
      kind: 'agent',
      label: 'Agent',
      hint: 'Answer, do a job or plan a goal',
      icon: Bot,
      tint: 'text-primary bg-primary/10',
    },
    {
      kind: 'review',
      label: 'AI review',
      hint: 'Check the work; send it back if needed',
      icon: ShieldCheck,
      tint: 'text-emerald-600 bg-emerald-500/10 dark:text-emerald-400',
    },
    {
      kind: 'approval',
      label: 'Approval',
      hint: 'Wait for a person to say yes',
      icon: UserCheck,
      tint: 'text-amber-600 bg-amber-500/10 dark:text-amber-400',
    },
    {
      kind: 'if',
      label: 'If',
      hint: 'Go one way or the other',
      icon: GitBranch,
      tint: 'text-teal-600 bg-teal-500/10 dark:text-teal-400',
    },
    {
      kind: 'tool',
      label: 'Service tool',
      hint: 'Use a connected service, no AI',
      icon: Plug,
      tint: 'text-sky-600 bg-sky-500/10 dark:text-sky-400',
    },
    {
      kind: 'ship',
      label: 'Ship',
      hint: 'Open a pull request, or accept the work',
      icon: GitPullRequest,
      tint: 'text-emerald-600 bg-emerald-500/10 dark:text-emerald-400',
    },
    {
      kind: 'notify',
      label: 'Message',
      hint: 'Tell me in my Inbox',
      icon: Bell,
      tint: 'text-rose-600 bg-rose-500/10 dark:text-rose-400',
    },
    {
      kind: 'check',
      label: 'Check',
      hint: 'Run a command, no AI (owners)',
      icon: Terminal,
      tint: 'text-slate-600 bg-slate-500/10 dark:text-slate-300',
    },
  ];
export const meta = (k: Kind) => KINDS.find((x) => x.kind === k)!;

/** What stands before a step: the agent that does it (D211), or the icon of its kind. */
export function StepIcon({
  kind,
  step,
  status,
}: {
  kind: Kind;
  step?: FlowStep;
  status?: StepStatus | null;
}) {
  if (kind === 'agent' || kind === 'review') {
    const who = step && 'role' in step ? step : { role: kind === 'agent' ? 'backend' : 'qa' };
    return (
      <AgentAvatar
        role={who.role as AgentRole}
        agentId={'agentId' in who ? who.agentId : null}
        size={32}
        badge={false}
        state={status === 'running' ? 'running' : status === 'failure' ? 'failed' : 'idle'}
      />
    );
  }
  const m = meta(kind);
  return (
    <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', m.tint)}>
      <m.icon className="size-4" aria-hidden />
    </span>
  );
}

export function newStep(kind: Kind, all: FlowStep[], before: FlowStep[]): FlowStep {
  const id = newStepId(all);
  const last = before.at(-1)?.id ?? '';
  switch (kind) {
    case 'agent':
      return {
        id,
        kind,
        mode: 'job',
        role: 'backend',
        agentId: null,
        ai: null,
        title: '',
        prompt: '',
        planApproval: 'person',
      };
    case 'review':
      return {
        id,
        kind,
        target: null,
        role: 'qa',
        agentId: null,
        ai: null,
        criteria: '',
        maxRounds: 2,
      };
    case 'approval':
      return { id, kind, message: '', timeoutHours: 24 };
    case 'if':
      return { id, kind, when: { step: last, is: 'success', contains: null }, then: [], else: [] };
    case 'tool':
      return { id, kind, serviceId: '', tool: '', args: {} };
    case 'notify':
      return { id, kind, title: '', body: '' };
    case 'check':
      return { id, kind, command: '', timeoutMinutes: 15 };
    case 'ship':
      return { id, kind, target: null, how: 'pull_request' };
  }
}

/** One line about a step, for its card when folded. */
export function describe(step: FlowStep, nameOf: (id: string | null) => string | null): string {
  switch (step.kind) {
    case 'agent': {
      const who = nameOf(step.agentId) ?? AGENT_ROLE_LABELS[step.role];
      const what =
        step.mode === 'ask' ? 'answers' : step.mode === 'job' ? 'does a job' : 'plans a goal';
      return `${who} ${what}${step.prompt ? `: ${step.prompt}` : ''}`;
    }
    case 'review':
      return `Up to ${step.maxRounds} round${step.maxRounds === 1 ? '' : 's'}${step.criteria ? `: ${step.criteria}` : ''}`;
    case 'approval':
      return step.message || 'Waits for you';
    case 'if':
      return `If ${step.when.step || '…'} ${step.when.is === 'success' ? 'succeeded' : 'failed'}${step.when.contains ? ` and says “${step.when.contains}”` : ''}`;
    case 'tool':
      return step.tool ? `Calls ${step.tool}` : 'Pick a service and a tool';
    case 'notify':
      return step.title || 'A message to your Inbox';
    case 'check':
      return step.command || 'A command';
    case 'ship':
      return `${step.how === 'accept' ? 'Accepts' : 'Opens a pull request for'} ${step.target ?? 'the agent step before it'}`;
  }
}

/** A step in two parts, for cards: who or what does it, and what it is asked. */
export function summary(
  step: FlowStep,
  nameOf: (id: string | null) => string | null,
): { meta: string; body: string } {
  switch (step.kind) {
    case 'agent': {
      const who = nameOf(step.agentId) ?? AGENT_ROLE_LABELS[step.role];
      const what =
        step.mode === 'ask' ? 'answers' : step.mode === 'job' ? 'does a job' : 'plans a goal';
      return { meta: `${who} · ${what}`, body: step.prompt || 'Say what to do' };
    }
    case 'review': {
      const who = nameOf(step.agentId) ?? AGENT_ROLE_LABELS[step.role];
      const rounds = `up to ${step.maxRounds} round${step.maxRounds === 1 ? '' : 's'}`;
      return { meta: `${who} · ${rounds}`, body: step.criteria || 'Say what good looks like' };
    }
    case 'approval': {
      const h = step.timeoutHours;
      const wait = h % 24 === 0 ? `${h / 24} day${h === 24 ? '' : 's'}` : `${h}h`;
      return { meta: `No answer in ${wait} counts as no`, body: step.message || 'Waits for you' };
    }
    case 'if':
      return { meta: 'Goes one way or the other', body: describe(step, nameOf) };
    case 'tool': {
      const args = Object.entries(step.args)
        .filter(([, v]) => v)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n');
      return {
        meta: 'No AI',
        body: step.tool ? `${step.tool}${args ? `\n${args}` : ''}` : 'Pick a service and a tool',
      };
    }
    case 'notify':
      return {
        meta: 'To your Inbox',
        body: [step.title, step.body].filter(Boolean).join('\n') || 'Say what to tell you',
      };
    case 'check':
      return { meta: 'A command · no AI', body: step.command || 'Say what to run' };
    case 'ship':
      return {
        meta: step.how === 'accept' ? 'Accepts the work' : 'A pull request, with your accounts',
        body: `The work of ${step.target ?? 'the agent step before it'}`,
      };
  }
}

/** Placeholders, said the way people read them. */
function placeholderLabel(inner: string): string {
  const k = inner.trim();
  if (k === 'trigger.details') return 'What happened';
  if (k === 'trigger.label') return 'What happened, short';
  const item = /^trigger\.item\.(.+)$/.exec(k);
  if (item) return `item ${item[1]}`;
  const st = /^steps\.([\w-]+)\.(summary|status|verdict|link)$/.exec(k);
  if (st) return st[2] === 'summary' ? `${st[1]}'s result` : `${st[1]}'s ${st[2]}`;
  return k;
}

/**
 * Text that keeps its line breaks (blank lines folded into one) and shows placeholders as
 * small labels rather than {{…}}.
 */
export function Rich({ text }: { text: string }) {
  const parts = text.replace(/\n{2,}/g, '\n').split(/(\{\{[^}]+\}\})/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = /^\{\{([^}]+)\}\}$/.exec(p);
        return m ? (
          <span
            key={i}
            className="mx-px inline-block rounded bg-primary/10 px-1 text-[0.92em] leading-snug font-medium text-primary"
          >
            {placeholderLabel(m[1]!)}
          </span>
        ) : (
          <span key={i}>{p}</span>
        );
      })}
    </>
  );
}

/** Placeholders a step can use: what happened, and results of the steps before it. */
function Placeholders({ before, onInsert }: { before: FlowStep[]; onInsert: (t: string) => void }) {
  const items = [
    { label: 'What happened', value: '{{trigger.details}}' },
    ...before
      .filter((s) => s.kind !== 'if')
      .map((s) => ({ label: `${s.id}'s result`, value: `{{steps.${s.id}.summary}}` })),
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] text-muted-foreground">Insert:</span>
      {items.map((i) => (
        <button
          key={i.value}
          type="button"
          onClick={() => onInsert(i.value)}
          className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}

function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/** Built-in roles and your own agents, as one choice. */
function AgentPick({
  role,
  agentId,
  withManager,
  onChange,
}: {
  role: AgentRole;
  agentId: string | null;
  withManager: boolean;
  onChange: (v: { role: AgentRole; agentId: string | null }) => void;
}) {
  const directory = useAgentDirectory();
  const value = agentId && directory.byId.has(agentId) ? `agent:${agentId}` : `role:${role}`;
  const roles = AGENT_ROLES.filter((r) => withManager || r !== 'manager');
  return (
    <Pick
      aria-label="Agent"
      value={value}
      onChange={(v) => {
        if (v.startsWith('agent:')) {
          const a = directory.byId.get(v.slice(6));
          onChange({ role: a?.role ?? role, agentId: v.slice(6) });
        } else onChange({ role: v.slice(5) as AgentRole, agentId: null });
      }}
      options={[
        ...roles.map((r) => ({
          value: `role:${r}`,
          label: (
            <span className="flex items-center gap-2">
              <AgentAvatar role={r} size={18} badge={false} />
              {directory.builtin.get(r)?.name ?? AGENT_ROLE_LABELS[r]}
            </span>
          ),
        })),
        ...directory.custom.map((a) => ({
          value: `agent:${a.id}`,
          label: (
            <span className="flex items-center gap-2">
              <AgentAvatar role={a.role} agentId={a.id} size={18} badge={false} />
              {a.name}
              <span className="text-xs text-muted-foreground">· your agent</span>
            </span>
          ),
        })),
      ]}
    />
  );
}

export function StepFields({
  step,
  set,
  before,
  canCommand,
}: {
  step: FlowStep;
  set: (s: FlowStep) => void;
  before: FlowStep[];
  canCommand: boolean;
}) {
  const insert = (key: 'prompt' | 'criteria' | 'message' | 'body') => (t: string) =>
    set({
      ...step,
      [key]: `${((step as Record<string, unknown>)[key] as string) ?? ''}${t}`,
    } as FlowStep);
  switch (step.kind) {
    case 'agent':
      return (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
            <FieldRow label="What it does">
              <Pick
                aria-label="What it does"
                value={step.mode}
                onChange={(m) => set({ ...step, mode: m as 'ask' | 'job' | 'goal' })}
                options={[
                  { value: 'ask', label: 'Answer (nothing changes)' },
                  { value: 'job', label: 'Do a job (for review)' },
                  { value: 'goal', label: 'Plan a goal (Manager)' },
                ]}
              />
            </FieldRow>
            {step.mode !== 'goal' ? (
              <FieldRow label="Who">
                <AgentPick
                  role={step.role}
                  agentId={step.agentId}
                  withManager={step.mode === 'ask'}
                  onChange={(v) => set({ ...step, ...v })}
                />
              </FieldRow>
            ) : (
              <FieldRow label="Who approves the plan">
                <Pick
                  aria-label="Who approves the plan"
                  value={step.planApproval}
                  onChange={(v) => set({ ...step, planApproval: v as 'person' | 'ai' })}
                  options={[
                    { value: 'person', label: 'I do' },
                    { value: 'ai', label: 'An AI reviewer (asks me if unsure)' },
                  ]}
                />
              </FieldRow>
            )}
          </div>
          {step.mode !== 'ask' && (
            <FieldRow label="Title (optional)">
              <Input
                value={step.title}
                maxLength={120}
                placeholder="{{trigger.item.title}}"
                onChange={(e) => set({ ...step, title: e.target.value })}
              />
            </FieldRow>
          )}
          <FieldRow label={step.mode === 'ask' ? 'Question' : 'Instructions'}>
            <Textarea
              value={step.prompt}
              rows={3}
              maxLength={8000}
              placeholder="Build what the issue asks for: {{trigger.details}}"
              onChange={(e) => set({ ...step, prompt: e.target.value })}
            />
            <Placeholders before={before} onInsert={insert('prompt')} />
          </FieldRow>
          <FieldRow label="AI">
            <AiPicker
              variant="field"
              value={step.ai ?? AUTO_AI}
              onChange={(ai: AiChoice) => set({ ...step, ai: ai.engine ? ai : null })}
              title="AI for this step"
              automatic="The agent's, or the workspace's"
            />
          </FieldRow>
        </div>
      );
    case 'review': {
      const agents = before.filter((s) => s.kind === 'agent');
      return (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
            <FieldRow label="Reviews">
              <Pick
                aria-label="Reviews"
                value={step.target ?? ''}
                onChange={(v) => set({ ...step, target: v || null })}
                options={[
                  { value: '', label: 'The agent step before it' },
                  ...agents.map((a) => ({ value: a.id, label: `${a.id}` })),
                ]}
              />
            </FieldRow>
            <FieldRow label="Reviewer">
              <AgentPick
                role={step.role}
                agentId={step.agentId}
                withManager={false}
                onChange={(v) => set({ ...step, ...v })}
              />
            </FieldRow>
          </div>
          <FieldRow label="It's good when…">
            <Textarea
              value={step.criteria}
              rows={3}
              maxLength={4000}
              placeholder="It does what the issue asks, tests pass, nothing unrelated changed."
              onChange={(e) => set({ ...step, criteria: e.target.value })}
            />
            <Placeholders before={before} onInsert={insert('criteria')} />
          </FieldRow>
          <FieldRow label="If changes are needed">
            <Pick
              aria-label="Rounds"
              value={String(step.maxRounds)}
              onChange={(v) => set({ ...step, maxRounds: Number(v) })}
              options={[
                { value: '1', label: 'Send it back once' },
                { value: '2', label: 'Send it back up to 2 times' },
                { value: '3', label: 'Send it back up to 3 times' },
              ]}
            />
          </FieldRow>
          <p className="text-xs text-muted-foreground">
            If it still isn’t approved after that, this step fails. Add an If after it to ask a
            person.
          </p>
        </div>
      );
    }
    case 'ship': {
      const workers = before.filter(
        (x): x is Extract<FlowStep, { kind: 'agent' }> => x.kind === 'agent' && x.mode !== 'ask',
      );
      return (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
            <FieldRow label="Ships">
              <Pick
                aria-label="Ships"
                value={step.target ?? ''}
                onChange={(v) => set({ ...step, target: v || null })}
                options={[
                  { value: '', label: 'The agent step before it' },
                  ...workers.map((a) => ({
                    value: a.id,
                    label: `${a.id} (${a.mode === 'goal' ? 'a goal' : 'a job'})`,
                  })),
                ]}
              />
            </FieldRow>
            <FieldRow label="How">
              <Pick
                aria-label="How"
                value={step.how}
                onChange={(v) => set({ ...step, how: v as 'pull_request' | 'accept' })}
                options={[
                  { value: 'pull_request', label: 'Open a pull request' },
                  { value: 'accept', label: 'Accept it (a job)' },
                ]}
              />
            </FieldRow>
          </div>
          <p className="text-xs text-muted-foreground">
            {step.how === 'pull_request'
              ? 'Opened as you, never merged here.'
              : 'Marks the job as accepted. Nothing is pushed.'}{' '}
            Put a review or an approval before it.
          </p>
        </div>
      );
    }
    case 'approval':
      return (
        <div className="flex flex-col gap-3">
          <FieldRow label="What you're asked">
            <Textarea
              value={step.message}
              rows={2}
              maxLength={1000}
              placeholder="Ship {{trigger.item.key}}? {{steps.s2.summary}}"
              onChange={(e) => set({ ...step, message: e.target.value })}
            />
            <Placeholders before={before} onInsert={insert('message')} />
          </FieldRow>
          <FieldRow label="No answer within">
            <Pick
              aria-label="No answer within"
              value={String(step.timeoutHours)}
              onChange={(v) => set({ ...step, timeoutHours: Number(v) })}
              options={[1, 4, 24, 72, 168].map((h) => ({
                value: String(h),
                label:
                  h < 24
                    ? `${h} hour${h === 1 ? '' : 's'}: counts as no`
                    : `${h / 24} day${h === 24 ? '' : 's'}: counts as no`,
              }))}
            />
          </FieldRow>
        </div>
      );
    case 'if': {
      const options = before.filter((s) => s.kind !== 'if');
      return (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_1.2fr]">
          <FieldRow label="When">
            <Pick
              aria-label="Step"
              value={step.when.step}
              placeholder="A step before"
              onChange={(v) => set({ ...step, when: { ...step.when, step: v } })}
              options={options.map((s) => ({
                value: s.id,
                label: `${s.id} · ${meta(s.kind).label}`,
              }))}
            />
          </FieldRow>
          <FieldRow label="Has">
            <Pick
              aria-label="Outcome"
              value={step.when.is}
              onChange={(v) =>
                set({ ...step, when: { ...step.when, is: v as 'success' | 'failure' } })
              }
              options={[
                { value: 'success', label: 'succeeded' },
                { value: 'failure', label: 'failed' },
              ]}
            />
          </FieldRow>
          <FieldRow label="And says (optional)">
            <Input
              value={step.when.contains ?? ''}
              maxLength={200}
              placeholder="e.g. urgent"
              onChange={(e) =>
                set({ ...step, when: { ...step.when, contains: e.target.value || null } })
              }
            />
          </FieldRow>
        </div>
      );
    }
    case 'tool':
      return (
        <ServiceToolFields
          value={{ serviceId: step.serviceId, tool: step.tool, args: step.args }}
          onChange={(v) => set({ ...step, ...v })}
          argHint="Use {{trigger.item.key}} or {{steps.s1.summary}} in any value."
        />
      );
    case 'notify':
      return (
        <div className="flex flex-col gap-3">
          <FieldRow label="Title">
            <Input
              value={step.title}
              maxLength={200}
              placeholder="{{trigger.item.key}} is ready for review"
              onChange={(e) => set({ ...step, title: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Details (optional)">
            <Textarea
              value={step.body}
              rows={2}
              maxLength={2000}
              onChange={(e) => set({ ...step, body: e.target.value })}
            />
            <Placeholders before={before} onInsert={insert('body')} />
          </FieldRow>
        </div>
      );
    case 'check':
      return (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_8rem]">
          <FieldRow label="Command">
            <Input
              value={step.command}
              maxLength={500}
              spellCheck={false}
              disabled={!canCommand}
              className="font-mono text-[13px]"
              placeholder="npm ci && npm test"
              onChange={(e) => set({ ...step, command: e.target.value })}
            />
          </FieldRow>
          <FieldRow label="Stop after">
            <Pick
              aria-label="Stop after"
              value={String(step.timeoutMinutes)}
              disabled={!canCommand}
              onChange={(v) => set({ ...step, timeoutMinutes: Number(v) })}
              options={['5', '10', '15', '30', '60'].map((m) => ({ value: m, label: `${m} min` }))}
            />
          </FieldRow>
          {!canCommand && (
            <p className="text-xs text-muted-foreground sm:col-span-2">
              Only workspace owners can add or change commands.
            </p>
          )}
        </div>
      );
  }
}

export function AddStep({
  onAdd,
  canCommand,
  label,
  children,
  open,
  onOpenChange,
}: {
  onAdd: (kind: Kind) => void;
  canCommand: boolean;
  label?: string;
  /** A different button to open the list with. */
  children?: ReactNode;
  /** Opened from outside, e.g. by a click on a canvas card. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <DropdownMenu {...(open !== undefined && { open })} {...(onOpenChange && { onOpenChange })}>
      <DropdownMenuTrigger asChild>
        {children ?? (
          <button
            type="button"
            aria-label={label ?? 'Add a step'}
            className={cn(
              'group/add flex items-center gap-1.5 self-start rounded-full border border-dashed px-2.5 py-1 text-xs text-muted-foreground transition-colors',
              'hover:border-foreground/30 hover:bg-accent hover:text-foreground',
            )}
          >
            <Plus className="size-3.5" aria-hidden />
            {label ?? 'Add a step'}
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        {KINDS.filter((k) => k.kind !== 'check' || canCommand).map((k) => (
          <DropdownMenuItem key={k.kind} onSelect={() => onAdd(k.kind)} className="gap-3 py-2">
            <StepIcon kind={k.kind} />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-medium">{k.label}</span>
              <span className="text-xs text-muted-foreground">{k.hint}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function StepList({
  steps,
  setSteps,
  all,
  before,
  canCommand,
  open,
  setOpen,
}: {
  steps: FlowStep[];
  setSteps: (s: FlowStep[]) => void;
  all: FlowStep[];
  /** Steps that run before this list starts. */
  before: FlowStep[];
  canCommand: boolean;
  open: string | null;
  setOpen: (id: string | null) => void;
}) {
  const directory = useAgentDirectory();
  const nameOf = (id: string | null) => (id ? (directory.byId.get(id)?.name ?? null) : null);
  const add = (index: number, kind: Kind) => {
    const step = newStep(kind, all, [...before, ...flatten(steps.slice(0, index))]);
    const next = [...steps];
    next.splice(index, 0, step);
    setSteps(next);
    setOpen(step.id);
  };
  return (
    <div className="flex flex-col">
      {steps.map((step, i) => {
        const m = meta(step.kind);
        const earlier = [...before, ...flatten(steps.slice(0, i))];
        const expanded = open === step.id;
        const set = (s: FlowStep) => setSteps(steps.map((x, j) => (j === i ? s : x)));
        const move = (d: -1 | 1) => {
          const next = [...steps];
          [next[i], next[i + d]] = [next[i + d]!, next[i]!];
          setSteps(next);
        };
        return (
          <div key={step.id} className="flex flex-col">
            <motion.div
              layout
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className={cn(
                'rounded-xl border bg-background/60 transition-colors',
                expanded && 'border-foreground/20',
              )}
            >
              <div className="flex items-center gap-3 px-3 py-2.5">
                <StepIcon kind={step.kind} step={step} />
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : step.id)}
                  className="flex min-w-0 flex-1 flex-col text-left"
                  aria-expanded={expanded}
                >
                  <span className="flex items-center gap-2 text-sm font-medium">
                    {m.label}
                    <span className="rounded bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
                      {step.id}
                    </span>
                  </span>
                  <span className="line-clamp-2 text-xs break-words whitespace-pre-line text-muted-foreground">
                    <Rich text={describe(step, nameOf)} />
                  </span>
                </button>
                <div className="flex shrink-0 items-center">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label="Move up"
                    disabled={i === 0}
                    onClick={() => move(-1)}
                  >
                    <ArrowUp className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label="Move down"
                    disabled={i === steps.length - 1}
                    onClick={() => move(1)}
                  >
                    <ArrowDown className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-7 text-muted-foreground hover:text-destructive"
                    aria-label={`Remove ${step.id}`}
                    disabled={step.kind === 'check' && !canCommand}
                    onClick={() => setSteps(steps.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                  <ChevronDown
                    className={cn(
                      'ml-1 size-4 text-muted-foreground transition-transform',
                      expanded && 'rotate-180',
                    )}
                    aria-hidden
                  />
                </div>
              </div>
              <AnimatePresence initial={false}>
                {expanded && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <div className="@container border-t px-4 py-4">
                      <StepFields step={step} set={set} before={earlier} canCommand={canCommand} />
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>

            {step.kind === 'if' && (
              <div className="mt-2 ml-4 grid grid-cols-1 gap-3 border-l-2 border-teal-500/30 pl-4 sm:grid-cols-2">
                {(['then', 'else'] as const).map((branch) => (
                  <div key={branch} className="flex min-w-0 flex-col gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {branch === 'then' ? 'Yes' : 'No'}
                    </span>
                    <StepList
                      steps={step[branch]}
                      setSteps={(list) => set({ ...step, [branch]: list })}
                      all={all}
                      before={[...earlier, step]}
                      canCommand={canCommand}
                      open={open}
                      setOpen={setOpen}
                    />
                  </div>
                ))}
              </div>
            )}

            {/* The line to the next step, with a way to add one in between. */}
            <div className="flex items-center gap-2 py-1.5 pl-[1.15rem]">
              <span className="h-4 w-px bg-border" aria-hidden />
              {i < steps.length - 1 && (
                <span className="opacity-0 transition-opacity hover:opacity-100 focus-within:opacity-100">
                  <AddStep onAdd={(k) => add(i + 1, k)} canCommand={canCommand} label="Insert" />
                </span>
              )}
            </div>
          </div>
        );
      })}
      <AddStep onAdd={(k) => add(steps.length, k)} canCommand={canCommand} />
    </div>
  );
}

/**
 * The flow builder (D116): steps from top to bottom, with If branches side by side. Agents
 * work, an AI reviewer checks, a person approves, services are used directly, and every
 * step can use what earlier ones found.
 */
export function FlowBuilder({
  flow,
  onChange,
  canCommand,
  error,
}: {
  flow: FlowStep[];
  onChange: (flow: FlowStep[]) => void;
  canCommand: boolean;
  error?: string | undefined;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
      {flow.length === 0 && (
        <p className="mb-2 text-sm text-muted-foreground">
          Start with an agent, then add a review, an approval or a message.
        </p>
      )}
      <StepList
        steps={flow}
        setSteps={onChange}
        all={flow}
        before={[]}
        canCommand={canCommand}
        open={open}
        setOpen={setOpen}
      />
    </div>
  );
}
