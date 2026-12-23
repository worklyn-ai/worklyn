import { Fragment } from 'react';
import { motion } from 'motion/react';
import {
  CircleCheck,
  Clock,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Hand,
  Inbox,
  MousePointerClick,
  Plug,
  Send,
  Terminal,
  Webhook,
  type LucideIcon,
} from 'lucide-react';
import {
  flatten,
  type AgentRole,
  type Automation,
  type AutomationDraft,
  type AutomationEvent,
  type FlowStep,
} from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { cn } from '@/lib/utils';

/** One stop on the path: an icon, or the robot that does it. */
interface Stop {
  label: string;
  icon?: LucideIcon;
  agent?: { role: AgentRole; id: string | null };
}

const EVENT: Record<AutomationEvent['kind'], [string, LucideIcon]> = {
  push: ['Push', GitCommitHorizontal],
  task_finished: ['Task done', CircleCheck],
  goal_delivered: ['Goal done', CircleCheck],
  webhook: ['Webhook', Webhook],
  service_item: ['Service', Plug],
  telegram: ['Telegram', Send],
};

function flowStop(s: FlowStep): Stop {
  switch (s.kind) {
    case 'agent':
      return {
        label: s.mode === 'ask' ? 'Answer' : s.mode === 'goal' ? 'Goal' : 'Build',
        agent: { role: s.role, id: s.agentId },
      };
    case 'review':
      return { label: 'Review', agent: { role: s.role, id: s.agentId } };
    case 'check':
      return { label: 'Check', icon: Terminal };
    case 'approval':
      return { label: 'You', icon: Hand };
    case 'tool':
      return { label: 'Service', icon: Plug };
    case 'notify':
      return { label: 'Inbox', icon: Inbox };
    case 'ship':
      return { label: 'Ship', icon: GitPullRequest };
    case 'if':
      return { label: 'If', icon: GitBranch };
  }
}

/** What starts it, what it does and where the result goes, in order. */
export function stopsOf(
  a: Pick<Automation | AutomationDraft, 'event' | 'schedule' | 'check' | 'action'> & {
    flow?: FlowStep[] | null;
  },
): Stop[] {
  const [label, icon] = a.event
    ? EVENT[a.event.kind]
    : a.schedule
      ? (['Schedule', Clock] as const)
      : (['You start', MousePointerClick] as const);
  const start = { label, icon };
  if (a.flow?.length) return [start, ...flatten(a.flow).map(flowStop)];
  const stops: Stop[] = [start];
  if (a.check) stops.push({ label: 'Check', icon: Terminal });
  if (a.action.kind === 'goal') stops.push({ label: 'Goal', agent: { role: 'manager', id: null } });
  else if (a.action.kind !== 'none')
    stops.push({
      label: a.action.kind === 'ask' ? 'Answer' : 'Build',
      agent: { role: a.action.role, id: a.action.agentId },
    });
  return [...stops, { label: 'Inbox', icon: Inbox }];
}

/** An automation drawn as the path its work takes; a light runs along it while it works. */
export function StepPath({
  stops,
  running = false,
  off = false,
  compact = false,
  max = 7,
}: {
  stops: Stop[];
  running?: boolean;
  off?: boolean;
  /** Smaller, without names under the stops. */
  compact?: boolean;
  max?: number;
}) {
  // A long flow keeps its start and its end; the middle is counted.
  const hidden = stops.length > max ? stops.length - max + 1 : 0;
  const head = hidden ? stops.slice(0, max - 2) : stops;
  const tail = hidden ? stops.slice(-1) : [];
  const size = compact ? 28 : 40;
  const node = (s: Stop, i: number) => (
    <span key={i} className="relative flex shrink-0 flex-col items-center">
      <span
        style={{ width: size, height: size }}
        className={cn(
          'flex items-center justify-center rounded-full border bg-background',
          running && 'border-amber-400/50',
        )}
      >
        {s.agent ? (
          <AgentAvatar
            role={s.agent.role}
            agentId={s.agent.id}
            size={size - (compact ? 6 : 8)}
            badge={false}
          />
        ) : (
          s.icon && (
            <s.icon className={compact ? 'size-3.5' : 'size-4'} strokeWidth={1.75} aria-hidden />
          )
        )}
      </span>
      {!compact && (
        <span className="absolute top-full mt-1.5 text-[11px] whitespace-nowrap text-muted-foreground">
          {s.label}
        </span>
      )}
    </span>
  );
  const line = <span className="h-px min-w-1.5 flex-1 bg-foreground/15" aria-hidden />;
  return (
    <div
      role="img"
      aria-label={`Steps: ${stops.map((s) => s.label).join(', then ')}`}
      // Clicks go to the card or row around it.
      className={cn(
        'pointer-events-none relative flex w-full items-center',
        !compact && 'pb-6',
        off && 'opacity-50',
      )}
    >
      {running && (
        <motion.span
          aria-hidden
          className="absolute z-0 h-px w-16 bg-linear-to-r from-transparent to-amber-400"
          style={{ top: size / 2 }}
          initial={{ left: '0%', opacity: 0 }}
          animate={{ left: ['0%', '85%'], opacity: [0, 1, 1, 0] }}
          transition={{ duration: 2.2, repeat: Infinity, ease: 'linear' }}
        />
      )}
      {head.map((s, i) => (
        <Fragment key={i}>
          {i > 0 && line}
          {node(s, i)}
        </Fragment>
      ))}
      {hidden > 0 && (
        <>
          {line}
          <span className="px-1 text-xs text-muted-foreground tabular-nums">+{hidden}</span>
          {line}
          {tail.map((s) => node(s, stops.length))}
        </>
      )}
    </div>
  );
}
