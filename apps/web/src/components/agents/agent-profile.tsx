import { ProjectName } from '@/components/projects/project-mark';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { PencilLine } from 'lucide-react';
import { AGENT_ROLE_LABELS, aiLabel, type Agent } from '@worklyn/shared';
import { AgentAvatar, ROLE_STYLE } from '@/components/agent-avatar';
import { ABILITIES } from '@/components/agents/agent-abilities';
import { AiLogo } from '@/components/ai/ai-logo';
import { Markdown } from '@/components/chat/markdown';
import { RelativeTime, TaskStatusBadge } from '@/components/tasks/task-status';
import { Button } from '@/components/ui/button';
import { SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { moodOf } from '@/lib/agent-mood';
import { useIsOwner, useTaskCounts, useTaskPage } from '@/lib/queries';
import { cn } from '@/lib/utils';

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** Who an agent is and what it has done (D212). Changing it is one button away. */
export function AgentProfile({ agent, onEdit }: { agent: Agent; onEdit: () => void }) {
  const isOwner = useIsOwner();
  const counts = useTaskCounts({ agent: agent.id });
  const recent = useTaskPage({ page: 0, pageSize: 5, agent: agent.id });
  const [whole, setWhole] = useState(false);
  const color = agent.look?.color ?? ROLE_STYLE[agent.role].glow;
  const n = (...statuses: string[]) =>
    statuses.reduce((sum, s) => sum + (counts.data?.[s] ?? 0), 0);
  const now = recent.data?.items.find((t) => t.status === 'running');
  const long = agent.instructions.length > 420;

  return (
    <div className="flex-1 overflow-y-auto">
      <header className="relative flex flex-col items-center px-5 pt-12 pb-7 text-center">
        <div
          className="dot-floor pointer-events-none absolute inset-x-0 top-0 mx-auto h-60 max-w-md"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-60 max-w-md opacity-20"
          style={{ background: `radial-gradient(closest-side, ${color}, transparent)` }}
          aria-hidden
        />
        <AgentAvatar
          role={agent.role}
          agentId={agent.id}
          size={136}
          badge={false}
          state={now ? moodOf(now) : 'idle'}
          className="relative"
        />
        <SheetTitle className="relative mt-5 text-2xl tracking-tight">{agent.name}</SheetTitle>
        <SheetDescription className="relative mt-1">
          {agent.custom ? `Works as ${AGENT_ROLE_LABELS[agent.role]}` : 'Built-in agent'}
        </SheetDescription>
        {agent.description && (
          <p className="relative mt-3 max-w-md text-sm text-balance">{agent.description}</p>
        )}
        {isOwner && (
          <Button variant="outline" className="relative mt-5" onClick={onEdit}>
            <PencilLine className="size-4" />
            Edit
          </Button>
        )}
      </header>

      <div className="panel-body flex flex-col gap-8 pb-10">
        <dl className="grid grid-cols-3 divide-x rounded-xl border text-center">
          {(
            [
              ['Done', n('accepted', 'merged')],
              ['Running', n('running')],
              ['Needs review', n('review')],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse px-2 py-3.5">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{counts.data ? value : '–'}</dd>
            </div>
          ))}
        </dl>

        <Part title="What it can do">
          <ul className="grid grid-cols-2 gap-2">
            {ABILITIES.map(({ label, icon: Icon, has }) => {
              const on = agent.allowedTools.some((t) => has.test(t));
              return (
                <li
                  key={label}
                  className={cn(
                    'flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-sm',
                    !on && 'border-dashed text-muted-foreground/60',
                  )}
                >
                  <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
                  <span>{label}</span>
                  {!on && <span className="ml-auto text-xs">No</span>}
                </li>
              );
            })}
          </ul>
        </Part>

        <Part title="How it thinks">
          <dl className="divide-y rounded-xl border text-sm">
            {(
              [
                [
                  'AI and model',
                  agent.engine ? (
                    <span className="inline-flex items-center gap-2">
                      <AiLogo engine={agent.engine} className="size-4" />
                      {aiLabel({ engine: agent.engine, model: agent.model }, true)}
                    </span>
                  ) : (
                    "The workspace's AI"
                  ),
                ],
                ['Thinking', agent.thinking === 'deep' ? 'Deep think' : 'Normal'],
                ['Longest run', `${agent.maxTurns} turns`],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-4 px-3.5 py-2.5">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </Part>

        <Part title="Recent work">
          {recent.isPending ? (
            <div className="skeleton h-24 rounded-xl" />
          ) : recent.isError ? (
            <p className="text-sm text-destructive">Its work could not be loaded.</p>
          ) : recent.data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No tasks yet.</p>
          ) : (
            <ul className="divide-y overflow-clip rounded-xl border">
              {recent.data.items.map((t) => (
                <li key={t.id}>
                  <Link
                    to={`/tasks/${t.id}`}
                    className="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-accent/40"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{t.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        <ProjectName id={t.projectId} name={t.projectName} /> ·{' '}
                        <RelativeTime iso={t.updatedAt} />
                      </span>
                    </span>
                    <TaskStatusBadge status={t.status} className="shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Part>

        <Part title="Instructions">
          <div
            className={cn(
              'text-sm text-muted-foreground',
              long && !whole && 'max-h-40 overflow-hidden mask-b-from-40%',
            )}
          >
            <Markdown text={agent.instructions} />
          </div>
          {long && (
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2 self-start"
              aria-expanded={whole}
              onClick={() => setWhole((w) => !w)}
            >
              {whole ? 'Show less' : 'Show all'}
            </Button>
          )}
        </Part>
      </div>
    </div>
  );
}
