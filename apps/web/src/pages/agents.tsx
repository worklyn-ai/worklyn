import { useState } from 'react';
import { motion } from 'motion/react';
import { Brain, Pencil, Plus, Repeat, Wrench } from 'lucide-react';
import { AGENT_ROLE_LABELS, aiLabel, type Agent } from '@worklyn/shared';
import { AiLogo } from '@/components/ai/ai-logo';
import { AgentAvatar, ROLE_STYLE } from '@/components/agent-avatar';
import { AgentSheet } from '@/components/agents/agent-sheet';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { useAgents, useIsOwner } from '@/lib/queries';
import { CardsLoading } from '@/components/ui/loading';

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
      {children}
    </span>
  );
}

function AgentCard({ agent, onEdit }: { agent: Agent; onEdit: () => void }) {
  return (
    <SpotlightCard className="group relative flex h-full flex-col overflow-clip p-6">
      <div
        className="pointer-events-none absolute -right-16 -top-16 h-40 w-40 rounded-full opacity-0 blur-3xl transition-opacity duration-500 group-hover:opacity-15"
        style={{ background: agent.look?.color ?? ROLE_STYLE[agent.role].glow }}
      />
      <div className="flex items-start justify-between">
        <AgentAvatar role={agent.role} agentId={agent.id} size={56} />
        <Button variant="ghost" size="sm" onClick={onEdit}>
          <Pencil className="h-3.5 w-3.5" />
          Edit
        </Button>
      </div>
      <div className="mt-5">
        <h3 className="font-semibold">{agent.name}</h3>
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
          {agent.description || 'No description yet.'}
        </p>
      </div>
      <div className="mt-4 flex flex-wrap gap-1.5">
        {agent.custom && <Chip>Works as {AGENT_ROLE_LABELS[agent.role]}</Chip>}
        {agent.engine && (
          <Chip>
            <AiLogo engine={agent.engine} className="size-3" />
            {aiLabel({ engine: agent.engine, model: agent.model }, true)}
          </Chip>
        )}
        {agent.thinking === 'deep' && (
          <Chip>
            <Brain className="h-3 w-3" />
            Deep think
          </Chip>
        )}
      </div>
      <div className="mt-auto flex items-center gap-4 pt-5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Wrench className="h-3.5 w-3.5" />
          {agent.allowedTools.length} tools
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Repeat className="h-3.5 w-3.5" />
          Up to {agent.maxTurns} turns
        </span>
      </div>
    </SpotlightCard>
  );
}

function Grid({ agents, onEdit }: { agents: Agent[]; onEdit: (a: Agent) => void }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {agents.map((agent, i) => (
        <motion.div
          key={agent.id}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.06, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        >
          <AgentCard agent={agent} onEdit={() => onEdit(agent)} />
        </motion.div>
      ))}
    </div>
  );
}

const SAMPLE_LOOKS = [
  { body: 'qa', color: '#f87171' },
  { body: 'frontend', color: '#f472b6' },
  { body: 'manager', color: '#a78bfa' },
] as const;

export function AgentsPage() {
  const agents = useAgents();
  const isOwner = useIsOwner();
  const [editing, setEditing] = useState<Agent | 'new' | null>(null);
  const builtIn = agents.data?.filter((a) => !a.custom) ?? [];
  const custom = agents.data?.filter((a) => a.custom) ?? [];

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Agents</h1>
          <p className="mt-1 text-muted-foreground">
            Your AI team: build your own agents and give them a look, a brain and skills.
          </p>
        </div>
        {isOwner && (
          <Button onClick={() => setEditing('new')}>
            <Plus className="h-4 w-4" />
            New agent
          </Button>
        )}
      </header>

      {agents.isPending ? (
        <CardsLoading count={6} cardClassName="h-64" />
      ) : agents.isError ? (
        <p className="text-sm text-destructive">{errorMessage(agents.error)}</p>
      ) : (
        <>
          <section className="flex flex-col gap-4">
            <div>
              <h2 className="text-lg font-semibold">Your agents</h2>
              <p className="text-sm text-muted-foreground">
                Specialists you made. Pick them in chat or for a new task; the Manager can put them
                in plans.
              </p>
            </div>
            {custom.length > 0 ? (
              <Grid agents={custom} onEdit={setEditing} />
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
                  A security reviewer, a test writer, a deep thinker… Start from a template or from
                  scratch.
                </p>
              </button>
            )}
          </section>

          <section className="flex flex-col gap-4">
            <div>
              <h2 className="text-lg font-semibold">Built-in team</h2>
              <p className="text-sm text-muted-foreground">
                One per role. You can change their instructions, tools, brain and look.
              </p>
            </div>
            <Grid agents={builtIn} onEdit={setEditing} />
          </section>
        </>
      )}

      <AgentSheet agent={editing} onOpenChange={(open) => !open && setEditing(null)} />
    </div>
  );
}
