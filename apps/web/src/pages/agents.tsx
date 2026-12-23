import { useState } from 'react';
import { motion } from 'motion/react';
import { Link } from 'react-router';
import {
  ChevronRight,
  Eye,
  Globe,
  PencilLine,
  Plus,
  Terminal,
  type LucideIcon,
} from 'lucide-react';
import { AGENT_ROLE_LABELS, aiLabel, type Agent, type Task } from '@worklyn/shared';
import { AiLogo } from '@/components/ai/ai-logo';
import { AgentAvatar, ROLE_STYLE } from '@/components/agent-avatar';
import { AgentSheet } from '@/components/agents/agent-sheet';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { LearnMore } from '@/components/ui/info-tip';
import { errorMessage } from '@/lib/api';
import { useAgents, useIsOwner, useTaskPage } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useListView, ViewSwitch, type ListView } from '@/components/ui/view-switch';
import { CardsLoading } from '@/components/ui/loading';

/** What an agent may do, read from its tools. */
const ABILITIES: { label: string; icon: LucideIcon; has: RegExp }[] = [
  { label: 'Reads code', icon: Eye, has: /^(Read|Grep|Glob|LS)\b/ },
  { label: 'Writes code', icon: PencilLine, has: /^(Edit|Write|MultiEdit|NotebookEdit)\b/ },
  { label: 'Runs commands', icon: Terminal, has: /^Bash\b/ },
  { label: 'Uses the web', icon: Globe, has: /^Web/ },
];

function Abilities({ tools }: { tools: string[] }) {
  return (
    <ul className="flex items-center gap-1" aria-label="What it can do">
      {ABILITIES.map(({ label, icon: Icon, has }) => {
        const on = tools.some((t) => has.test(t));
        return (
          <li
            key={label}
            title={on ? label : `${label}: no`}
            aria-label={on ? label : `${label}: no`}
            className={cn(
              'flex size-7 items-center justify-center rounded-lg border',
              on ? 'text-foreground' : 'border-dashed text-muted-foreground/30',
            )}
          >
            <Icon className="size-3.5" strokeWidth={1.75} aria-hidden />
          </li>
        );
      })}
    </ul>
  );
}

/** The AI it runs on, and how far it may go. */
function Runs({ agent }: { agent: Agent }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {agent.engine && <AiLogo engine={agent.engine} className="size-3.5 shrink-0" />}
      <span className="truncate">
        {agent.engine ? aiLabel({ engine: agent.engine, model: agent.model }, true) : 'Any AI'}
        {agent.thinking === 'deep' && ' · deep think'} · {agent.maxTurns} turns
      </span>
    </span>
  );
}

/** For the keyboard; with a mouse the whole card or row opens the agent. */
function NameButton({ agent, onEdit }: { agent: Agent; onEdit: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onEdit();
      }}
      className="block max-w-full truncate rounded text-left font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {agent.name}
    </button>
  );
}

function WorkingOn({ task }: { task: Task }) {
  return (
    <Link
      to={`/tasks/${task.id}`}
      onClick={(e) => e.stopPropagation()}
      className="inline-flex max-w-full items-center gap-2 text-sm text-foreground hover:underline"
    >
      <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-amber-400" aria-hidden />
      <span className="truncate">Working on {task.title}</span>
    </Link>
  );
}

/** A station, not a product tile (D206): the robot on its floor, and what it can do. */
function AgentCard({ agent, task, onEdit }: { agent: Agent; task?: Task; onEdit: () => void }) {
  const [awake, setAwake] = useState(false);
  const color = agent.look?.color ?? ROLE_STYLE[agent.role].glow;
  return (
    <SpotlightCard
      onClick={onEdit}
      className="group relative flex h-full min-h-44 cursor-pointer overflow-clip transition-colors hover:border-foreground/25"
      onPointerEnter={() => setAwake(true)}
      onPointerLeave={() => setAwake(false)}
    >
      <div className="relative flex w-32 shrink-0 items-center justify-center sm:w-40">
        <div className="dot-floor absolute inset-0" aria-hidden />
        <div
          className="absolute inset-0 opacity-15 transition-opacity duration-500 group-hover:opacity-30"
          style={{ background: `radial-gradient(closest-side, ${color}, transparent)` }}
          aria-hidden
        />
        <AgentAvatar
          role={agent.role}
          agentId={agent.id}
          size={96}
          badge={false}
          state={
            task ? (task.latestExecution?.agentState ?? 'thinking') : awake ? 'thinking' : 'idle'
          }
          className="relative"
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col py-5 pr-5">
        <NameButton agent={agent} onEdit={onEdit} />
        {agent.custom && (
          <p className="text-xs text-muted-foreground">Works as {AGENT_ROLE_LABELS[agent.role]}</p>
        )}
        <div className="mt-1.5 min-w-0">
          {task ? (
            <WorkingOn task={task} />
          ) : (
            <p className="line-clamp-2 text-sm text-muted-foreground">
              {agent.description || 'No description yet.'}
            </p>
          )}
        </div>
        <div className="mt-auto flex flex-col gap-2.5 pt-4">
          <Abilities tools={agent.allowedTools} />
          <Runs agent={agent} />
        </div>
      </div>
    </SpotlightCard>
  );
}

function AgentRow({ agent, task, onEdit }: { agent: Agent; task?: Task; onEdit: () => void }) {
  return (
    <div
      onClick={onEdit}
      className="group flex cursor-pointer items-center gap-4 px-5 py-3 transition-colors hover:bg-accent/40"
    >
      <AgentAvatar
        role={agent.role}
        agentId={agent.id}
        size={40}
        badge={false}
        state={task ? (task.latestExecution?.agentState ?? 'thinking') : 'idle'}
      />
      <div className="min-w-0 flex-1">
        <NameButton agent={agent} onEdit={onEdit} />
        {task ? (
          <WorkingOn task={task} />
        ) : (
          <p className="truncate text-xs text-muted-foreground">
            {agent.description || 'No description yet.'}
          </p>
        )}
      </div>
      <div className="hidden shrink-0 sm:block">
        <Abilities tools={agent.allowedTools} />
      </div>
      <div className="hidden w-44 shrink-0 justify-end lg:flex">
        <Runs agent={agent} />
      </div>
      <ChevronRight
        className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
        aria-hidden
      />
    </div>
  );
}

function Team({
  agents,
  view,
  onEdit,
}: {
  agents: Agent[];
  view: ListView;
  onEdit: (a: Agent) => void;
}) {
  // What each one is really doing now (a built-in agent's tasks carry only its role).
  const running = useTaskPage({ page: 0, pageSize: 50, status: 'running' });
  const taskOf = (a: Agent) =>
    running.data?.items.find((t) =>
      a.custom ? t.agentId === a.id : t.agentId === null && t.role === a.role,
    );
  if (view === 'list') {
    return (
      <SpotlightCard className="divide-y overflow-clip p-0">
        {agents.map((a) => (
          <AgentRow key={a.id} agent={a} task={taskOf(a)} onEdit={() => onEdit(a)} />
        ))}
      </SpotlightCard>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {agents.map((agent, i) => (
        <motion.div
          key={agent.id}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.06, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        >
          <AgentCard agent={agent} task={taskOf(agent)} onEdit={() => onEdit(agent)} />
        </motion.div>
      ))}
    </div>
  );
}

const SAMPLE_LOOKS = [
  { body: 'qa', color: '#f87171' },
  { body: 'frontend', color: '#f472b6' },
  { body: 'manager', color: '#94a3b8' },
] as const;

export function AgentsPage() {
  const agents = useAgents();
  const isOwner = useIsOwner();
  const [view, setView] = useListView('worklyn.agentsView', 'cards');
  const [editing, setEditing] = useState<Agent | 'new' | null>(null);
  const builtIn = agents.data?.filter((a) => !a.custom) ?? [];
  const custom = agents.data?.filter((a) => a.custom) ?? [];

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Agents</h1>
          <p className="mt-1 text-muted-foreground">
            Your AI team. <LearnMore page="concepts#agents" />
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ViewSwitch value={view} onChange={setView} label="Show agents as" />
          {isOwner && (
            <Button onClick={() => setEditing('new')}>
              <Plus className="h-4 w-4" />
              New agent
            </Button>
          )}
        </div>
      </header>

      {agents.isPending ? (
        <CardsLoading count={6} cardClassName="h-44" />
      ) : agents.isError ? (
        <p className="text-sm text-destructive">{errorMessage(agents.error)}</p>
      ) : (
        <>
          <section className="flex flex-col gap-4">
            <div>
              <h2 className="text-lg font-semibold">Your agents</h2>
              <p className="text-sm text-muted-foreground">
                Pick them in chat or for a task; the Manager can too.
              </p>
            </div>
            {custom.length > 0 ? (
              <Team view={view} agents={custom} onEdit={setEditing} />
            ) : (
              <button
                type="button"
                disabled={!isOwner}
                onClick={() => setEditing('new')}
                className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-10 text-center transition-colors enabled:hover:bg-accent/40"
              >
                <div className="flex -space-x-3">
                  {SAMPLE_LOOKS.map((look) => (
                    <AgentAvatar
                      key={look.body}
                      role="backend"
                      size={44}
                      badge={false}
                      photo={null}
                      look={look}
                    />
                  ))}
                </div>
                <div className="font-medium">Create your first agent</div>
                <p className="max-w-sm text-sm text-muted-foreground">
                  A security reviewer, a test writer, a deep thinker…
                </p>
              </button>
            )}
          </section>

          <section className="flex flex-col gap-4">
            <div>
              <h2 className="text-lg font-semibold">Built-in team</h2>
              <p className="text-sm text-muted-foreground">One per role. You can change them.</p>
            </div>
            <Team view={view} agents={builtIn} onEdit={setEditing} />
          </section>
        </>
      )}

      <AgentSheet agent={editing} onOpenChange={(open) => !open && setEditing(null)} />
    </div>
  );
}
