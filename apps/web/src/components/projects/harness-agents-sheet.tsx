import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, FileText, Loader2, TriangleAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  AGENT_ROLE_LABELS,
  AGENT_ROLES,
  type AgentRole,
  type HarnessAgent,
  type Project,
  type ProjectAgent,
  type ProjectAgentMode,
} from '@worklyn/shared';
import { AgentAvatar } from '@/components/agent-avatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { errorMessage } from '@/lib/api';
import { useAssignProjectAgent, useHarnessAgents, useRemoveProjectAgent } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Pick } from '@/components/ui/select';
import { Shimmer } from '@/components/ui/loading';

const MODE_LABEL: Record<ProjectAgentMode, string> = {
  append: 'Adds to default',
  replace: 'Replaces default',
};

function Chip({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] text-muted-foreground',
        className,
      )}
    >
      {children}
    </span>
  );
}

function RoleRow({
  role,
  assigned,
  projectId,
}: {
  role: AgentRole;
  assigned: ProjectAgent | undefined;
  projectId: string;
}) {
  const remove = useRemoveProjectAgent(projectId);
  return (
    <li className="flex items-center gap-3 py-2.5">
      <AgentAvatar role={role} size={34} badge={false} />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{AGENT_ROLE_LABELS[role]}</div>
        {assigned ? (
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <span className="truncate font-mono text-xs">{assigned.name}</span>
            <Chip>{MODE_LABEL[assigned.mode]}</Chip>
            {assigned.useTools && <Chip>its tools</Chip>}
          </div>
        ) : (
          <div className="mt-0.5 text-xs text-muted-foreground">Default Worklyn agent</div>
        )}
      </div>
      {assigned && (
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground hover:text-destructive"
          aria-label={`Use the default ${AGENT_ROLE_LABELS[role]}`}
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(role, {
              onSuccess: () => toast.success(`${AGENT_ROLE_LABELS[role]} is back to default`),
              onError: (err) => toast.error(errorMessage(err)),
            })
          }
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </li>
  );
}

function FoundAgent({
  agent,
  usedAs,
  projectId,
}: {
  agent: HarnessAgent;
  usedAs: AgentRole[];
  projectId: string;
}) {
  const assign = useAssignProjectAgent(projectId);
  const [role, setRole] = useState<AgentRole | ''>(agent.suggestedRole ?? '');
  const [mode, setMode] = useState<ProjectAgentMode>('append');
  const [useTools, setUseTools] = useState(false);
  const isManager = role === 'manager';

  const submit = () => {
    if (!role) return;
    assign.mutate(
      { role, input: { sourcePath: agent.path, mode, useTools } },
      {
        onSuccess: (a) =>
          toast.success(`${AGENT_ROLE_LABELS[a.role]} now follows ${a.name}`, {
            description: 'Applies to new runs in this project.',
          }),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <li className="rounded-xl border p-4">
      <div className="flex items-start gap-3">
        <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-medium">{agent.name}</span>
            {usedAs.map((r) => (
              <Chip key={r} className="border-primary/30 text-primary">
                <Check className="mr-1 h-3 w-3" />
                {AGENT_ROLE_LABELS[r]}
              </Chip>
            ))}
          </div>
          {agent.description && (
            <p
              className="mt-1 line-clamp-2 text-xs text-muted-foreground"
              title={agent.description}
            >
              {agent.description}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-1">
            {agent.tools ? (
              agent.tools.map((t) => (
                <Chip key={t} className="font-mono">
                  {t}
                </Chip>
              ))
            ) : (
              <Chip>No tool list</Chip>
            )}
            {agent.model && <Chip className="font-mono">model: {agent.model}</Chip>}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-3">
        <Pick
          size="sm"
          aria-label={`Worklyn role for ${agent.name}`}
          value={role}
          onChange={(v) => setRole(v as AgentRole | '')}
          placeholder="Choose a role…"
          options={AGENT_ROLES.map((r) => ({ value: r, label: AGENT_ROLE_LABELS[r] }))}
        />

        <div role="radiogroup" aria-label="How to combine" className="flex rounded-lg border p-0.5">
          {(['append', 'replace'] as const).map((m) => {
            const disabled = m === 'replace' && isManager;
            const active = (isManager ? 'append' : mode) === m;
            return (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                onClick={() => setMode(m)}
                title={disabled ? 'The Manager keeps its planning instructions' : MODE_LABEL[m]}
                className={cn(
                  'rounded-md px-2 py-1 text-xs transition-colors disabled:opacity-40',
                  active ? 'bg-primary/10 text-foreground' : 'text-muted-foreground',
                )}
              >
                {m === 'append' ? 'Add to default' : 'Replace'}
              </button>
            );
          })}
        </div>

        <label
          className={cn(
            'flex items-center gap-1.5 text-xs text-muted-foreground',
            (!agent.tools || isManager) && 'opacity-40',
          )}
          title={isManager ? 'The Manager stays read-only' : undefined}
        >
          <Checkbox
            checked={useTools && !isManager && Boolean(agent.tools)}
            disabled={!agent.tools || isManager}
            onCheckedChange={(checked) => setUseTools(checked === true)}
            // The label already dims the row when it can't be used.
            className="disabled:opacity-100"
          />
          Use its tools
        </label>

        <Button size="sm" className="ml-auto" disabled={!role || assign.isPending} onClick={submit}>
          {assign.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {role ? `Use as ${AGENT_ROLE_LABELS[role]}` : 'Use'}
        </Button>
      </div>
    </li>
  );
}

export function HarnessAgentsSheet({
  project,
  onClose,
}: {
  project: Project | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={Boolean(project)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-xl">
        {project && <HarnessAgentsBody project={project} />}
      </SheetContent>
    </Sheet>
  );
}

function HarnessAgentsBody({ project }: { project: Project }) {
  const query = useHarnessAgents(project.id);
  const data = query.data;
  const byRole = new Map(data?.assigned.map((a) => [a.role, a]));

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>Harness agents · {project.name}</SheetTitle>
        <SheetDescription>
          Agents defined in this repo's <code>.claude/agents</code> folder. Pick one for a Worklyn
          role and that role follows it on this project's tasks.
        </SheetDescription>
      </SheetHeader>

      <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-4">
        <section>
          <h3 className="text-sm font-semibold">Roles in this project</h3>
          <ul className="mt-1 divide-y">
            {AGENT_ROLES.map((role) => (
              <RoleRow key={role} role={role} assigned={byRole.get(role)} projectId={project.id} />
            ))}
          </ul>
        </section>

        <section>
          <h3 className="text-sm font-semibold">
            Found in the repo
            {data && !data.error && (
              <span className="ml-1.5 font-normal text-muted-foreground">{data.found.length}</span>
            )}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Read from <span className="font-mono">{project.defaultBranch}</span>. Importing takes a
            snapshot; import again after the file changes.
          </p>

          <AnimatePresence mode="wait" initial={false}>
            {query.isPending ? (
              <motion.div key="loading" className="mt-3 flex flex-col gap-3" exit={{ opacity: 0 }}>
                {[0, 1].map((i) => (
                  <Shimmer key={i} className="h-28 rounded-xl" />
                ))}
              </motion.div>
            ) : query.isError || data?.error ? (
              <motion.div
                key="error"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="mt-3 flex gap-2 rounded-xl border border-destructive/40 p-3 text-sm text-destructive"
              >
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                {data?.error ?? errorMessage(query.error)}
              </motion.div>
            ) : data && data.found.length === 0 ? (
              <motion.p
                key="empty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="mt-3 rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground"
              >
                No agent files in <span className="font-mono">.claude/agents</span> on{' '}
                <span className="font-mono">{project.defaultBranch}</span>.
              </motion.p>
            ) : (
              <motion.ul
                key="list"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="mt-3 flex flex-col gap-3"
              >
                {data?.found.map((agent) => (
                  <FoundAgent
                    key={agent.path}
                    agent={agent}
                    projectId={project.id}
                    usedAs={(data.assigned ?? [])
                      .filter((a) => a.sourcePath === agent.path)
                      .map((a) => a.role)}
                  />
                ))}
              </motion.ul>
            )}
          </AnimatePresence>
        </section>
      </div>
    </>
  );
}
