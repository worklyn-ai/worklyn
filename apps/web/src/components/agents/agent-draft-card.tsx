import { motion } from 'motion/react';
import { ArrowRight, Brain, CheckCircle2, Eye, FilePen, Globe, Terminal } from 'lucide-react';
import { Link } from 'react-router';
import {
  AGENT_ROLE_LABELS,
  agentToolRisks,
  type AgentDraft,
  type AgentLook,
} from '@worklyn/shared';
import { AgentAvatar, ROLE_STYLE } from '@/components/agent-avatar';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const draftLook = (draft: AgentDraft): AgentLook => ({
  body: draft.role,
  color: draft.color ?? ROLE_STYLE[draft.role].glow,
});

/** What the agent may do, in plain words; riskier abilities stand out. */
export function DraftAbilities({ tools, className }: { tools: string[]; className?: string }) {
  const risk = agentToolRisks(tools);
  const reads = tools.some((t) => ['Read', 'Grep', 'Glob'].includes(t.replace(/\(.*$/, '')));
  const chips: { icon: typeof Eye; label: string; tone: 'plain' | 'warn' | 'danger' }[] = [];
  if (reads) chips.push({ icon: Eye, label: 'Reads code', tone: 'plain' });
  if (risk.changesFiles) chips.push({ icon: FilePen, label: 'Changes files', tone: 'warn' });
  if (risk.anyCommand) chips.push({ icon: Terminal, label: 'Runs any command', tone: 'danger' });
  else if (risk.commands.length) {
    const shown = risk.commands.slice(0, 3).join(', ');
    const more = risk.commands.length > 3 ? ` +${risk.commands.length - 3}` : '';
    chips.push({ icon: Terminal, label: `Runs ${shown}${more}`, tone: 'warn' });
  }
  if (risk.web) chips.push({ icon: Globe, label: 'Uses the web', tone: 'warn' });
  if (!chips.length) chips.push({ icon: Eye, label: 'No tools', tone: 'plain' });
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)}>
      {chips.map(({ icon: Icon, label, tone }) => (
        <span
          key={label}
          className={cn(
            'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]',
            tone === 'plain' && 'text-muted-foreground',
            tone === 'warn' && 'border-warning/30 bg-warning/10 text-warning',
            tone === 'danger' && 'border-destructive/30 bg-destructive/10 text-destructive',
          )}
        >
          <Icon className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{label}</span>
        </span>
      ))}
    </div>
  );
}

/**
 * An agent the AI drafted (D100). Nothing is created from it directly: "Review and create"
 * opens the agent form with it filled in.
 */
export function AgentDraftCard({
  draft,
  onReview,
  createdAgentId,
  disabledReason,
  compact = false,
}: {
  draft: AgentDraft;
  onReview: () => void;
  /** Set once an agent was made from this draft. */
  createdAgentId?: string | null;
  /** Why it can't be used (e.g. not an owner). */
  disabledReason?: string;
  compact?: boolean;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
      className="relative overflow-hidden rounded-2xl border bg-card/60 p-4 shadow-xs"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-16 opacity-60"
        style={{
          background: `linear-gradient(180deg, ${draftLook(draft).color}1f, transparent)`,
        }}
      />
      <div className="relative flex items-start gap-3">
        <AgentAvatar
          role={draft.role}
          size={compact ? 40 : 48}
          state="idle"
          look={draftLook(draft)}
        />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-medium tracking-wider text-muted-foreground/80 uppercase">
            Agent draft
          </p>
          <p className="truncate font-semibold">{draft.name}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {AGENT_ROLE_LABELS[draft.role]}
            {draft.thinking === 'deep' && (
              <>
                <span aria-hidden>·</span>
                <Brain className="size-3" aria-hidden />
                Deep think
              </>
            )}
          </p>
        </div>
      </div>
      {draft.description && (
        <p className="relative mt-3 line-clamp-2 text-sm text-muted-foreground">
          {draft.description}
        </p>
      )}
      <DraftAbilities tools={draft.allowedTools} className="relative mt-3" />
      <div className="relative mt-4 flex items-center justify-between gap-3">
        {createdAgentId ? (
          <p className="flex items-center gap-1.5 text-sm">
            <CheckCircle2 className="size-4 text-success" aria-hidden />
            Created.
            <Link to="/agents" className="text-primary hover:underline">
              Open agents
            </Link>
          </p>
        ) : (
          <>
            <span className="text-xs text-muted-foreground">
              {disabledReason ?? 'You check everything before it is created.'}
            </span>
            <Button size="sm" onClick={onReview} disabled={!!disabledReason}>
              Review and create
              <ArrowRight className="size-3.5" />
            </Button>
          </>
        )}
      </div>
    </motion.div>
  );
}
