import { motion } from 'motion/react';
import {
  Bug,
  Check,
  CheckCheck,
  Hammer,
  Inbox,
  type LucideIcon,
  MousePointerClick,
  PackagePlus,
  Pencil,
  ThumbsUp,
} from 'lucide-react';
import type { RequestKind, RequestSize, RequestStatus } from '@worklyn/shared';
import { STEP_OF, STEPS } from '@/lib/request-steps';
import { cn } from '@/lib/utils';

const quiet = { className: 'text-muted-foreground', dot: 'bg-muted-foreground/50' };
const needs = { className: 'border-warning/40 text-warning', dot: 'bg-warning' };
const fresh = {
  className: 'border-violet-500/40 text-violet-600 dark:text-violet-400',
  dot: 'bg-violet-500',
};
const agreed = {
  className: 'border-cyan-600/40 text-cyan-700 dark:text-cyan-400',
  dot: 'bg-cyan-600 dark:bg-cyan-500',
};
const going = { className: 'border-running/40 text-running', dot: 'bg-running' };

export const STATUS: Record<
  RequestStatus,
  { label: string; className: string; dot: string; live?: boolean }
> = {
  review: { label: 'New', ...fresh },
  question: { label: 'Question', ...needs },
  approval: { label: 'Needs approval', ...needs },
  accepted: { label: 'Accepted', ...agreed },
  building: { label: 'Building', ...going, live: true },
  try: { label: 'Ready to try', ...needs },
  done: { label: 'Done', className: 'border-success/40 text-success', dot: 'bg-success' },
  later: { label: 'Later', ...quiet },
  declined: { label: 'Not now', ...quiet },
  withdrawn: { label: 'Taken back', ...quiet },
};

/** The five steps in the colours of their badges (D264), each with an icon beside the colour. */
const STEP_LOOK = [
  { icon: Inbox, tint: 'bg-violet-500/10 text-violet-600 dark:text-violet-400' },
  { icon: ThumbsUp, tint: 'bg-cyan-600/10 text-cyan-700 dark:text-cyan-400' },
  { icon: Hammer, tint: 'bg-running/10 text-running' },
  { icon: MousePointerClick, tint: 'bg-warning/15 text-warning' },
  { icon: CheckCheck, tint: 'bg-success/10 text-success' },
];

/** The top of a column on the board: its step's colour, name and how many. */
export function StepHeading({
  step,
  title,
  count,
}: {
  step: number;
  title: string;
  count: number;
}) {
  const { icon: Icon, tint } = STEP_LOOK[step]!;
  return (
    <h2 className="mb-3 flex items-center gap-2 text-sm font-medium">
      <span className={cn('grid size-6 shrink-0 place-items-center rounded-md', tint)}>
        <Icon className="size-3.5" aria-hidden />
      </span>
      {title}
      <span
        className={cn(
          'min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11px] leading-none tabular-nums',
          count ? tint : 'bg-muted text-muted-foreground',
        )}
      >
        {count}
      </span>
    </h2>
  );
}

export function RequestStatusBadge({
  status,
  checking = false,
}: {
  status: RequestStatus;
  /** Business looks at it before the developers get it (D230). */
  checking?: boolean;
}) {
  const m =
    checking && status === 'review'
      ? { ...STATUS.review, label: 'Business checks' }
      : STATUS[status];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium',
        m.className,
      )}
    >
      <span className="relative flex size-1.5">
        {m.live && (
          <motion.span
            className={cn('absolute inset-0 rounded-full', m.dot)}
            animate={{ scale: [1, 2.4], opacity: [0.7, 0] }}
            transition={{ duration: 1.4, repeat: Infinity }}
          />
        )}
        <span className={cn('relative size-1.5 rounded-full', m.dot)} />
      </span>
      {m.label}
    </span>
  );
}

export const KIND: Record<RequestKind, { label: string; icon: LucideIcon }> = {
  feature: { label: 'Feature', icon: PackagePlus },
  change: { label: 'Change', icon: Pencil },
  bug: { label: 'Problem', icon: Bug },
};

export function KindMark({ kind }: { kind: RequestKind }) {
  const { label, icon: Icon } = KIND[kind];
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      <Icon className="size-3.5" />
      {label}
    </span>
  );
}

const KIND_TINT: Record<RequestKind, string> = {
  feature: 'bg-ember/10 text-ember',
  change: 'bg-running/10 text-running',
  bug: 'bg-destructive/10 text-destructive',
};

/** The kind as a small coloured mark (D264), so a problem stands out from an idea. */
export function KindTile({ kind, label = false }: { kind: RequestKind; label?: boolean }) {
  const { label: name, icon: Icon } = KIND[kind];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium" title={name}>
      <span
        className={cn(
          'grid shrink-0 place-items-center',
          label ? 'size-6 rounded-md' : 'size-9 rounded-lg',
          KIND_TINT[kind],
        )}
      >
        <Icon className={label ? 'size-3.5' : 'size-4'} aria-hidden />
      </span>
      <span className={label ? '' : 'sr-only'}>{name}</span>
    </span>
  );
}

/** How far it is, as five short bars; the badge beside it says the step in words. */
export function RequestWay({ status }: { status: RequestStatus }) {
  const at = STEP_OF[status];
  if (at === undefined) return null;
  return (
    <span className="flex gap-0.5" title={`Step ${at + 1} of 5: ${STEPS[at]}`} aria-hidden>
      {STEPS.map((s, i) => (
        <span
          key={s}
          className={cn('h-1 w-4 rounded-full', i <= at ? STATUS[status].dot : 'bg-muted')}
        />
      ))}
    </span>
  );
}

export const SIZE_LABEL: Record<RequestSize, string> = { S: 'Small', M: 'Medium', L: 'Large' };

/** Where a request is, in five steps; nothing when it was set aside or taken back. */
export function RequestSteps({ status }: { status: RequestStatus }) {
  const at = STEP_OF[status];
  if (at === undefined) return null;
  return (
    <ol className="flex items-start" aria-label={`Step ${at + 1} of 5: ${STEPS[at]}`}>
      {STEPS.map((label, i) => {
        const done = i < at || status === 'done';
        const now = i === at && !done;
        return (
          <li key={label} className="relative flex flex-1 flex-col items-center gap-2">
            {i > 0 && (
              <span
                className={cn(
                  'absolute top-[9px] right-[calc(50%+14px)] left-[calc(-50%+14px)] h-px',
                  i <= at ? 'bg-ember/60' : 'bg-border',
                )}
              />
            )}
            <span
              className={cn(
                'grid size-[19px] place-items-center rounded-full border',
                done && 'border-ember bg-ember text-white',
                now && 'border-ember',
              )}
            >
              {done ? (
                <Check className="size-3" strokeWidth={3} />
              ) : (
                now && (
                  <motion.span
                    className="size-2 rounded-full bg-ember"
                    animate={{ opacity: [1, 0.45, 1] }}
                    transition={{ duration: 2.4, repeat: Infinity }}
                  />
                )
              )}
            </span>
            <span
              className={cn('text-xs', now ? 'font-medium' : 'text-muted-foreground')}
              aria-hidden
            >
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
