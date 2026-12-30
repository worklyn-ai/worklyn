import { useState } from 'react';
import { BookOpen, Check, Loader2, SlidersHorizontal } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { Project, ProjectHarnessInfo } from '@worklyn/shared';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import {
  AgentSetupFields,
  emptySetup,
  SetupSummary,
  setupIsEmpty,
  setupProblem,
  toSetupInput,
  type SetupDraft,
} from '@/components/projects/agent-setup-fields';
import { Button } from '@/components/ui/button';
import { Shimmer } from '@/components/ui/loading';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { errorMessage } from '@/lib/api';
import { useIsOwner, useProjectHarness, useProjects, useSetupProject } from '@/lib/queries';
import { cn } from '@/lib/utils';

/** What the repository has for agents, as short labels; missing ones marked. */
function harnessItems(h: ProjectHarnessInfo): { label: string; on: boolean }[] {
  const n = (count: number, one: string, many: string) =>
    `${count || 'No'} ${count === 1 ? one : many}`;
  return [
    { label: 'CLAUDE.md', on: h.guide },
    { label: n(h.docs, 'doc', 'docs'), on: h.docs > 0 },
    { label: n(h.agents, 'agent', 'agents'), on: h.agents > 0 },
    { label: n(h.skills, 'skill', 'skills'), on: h.skills > 0 },
    { label: n(h.commands, 'command', 'commands'), on: h.commands > 0 },
    { label: h.hooks ? 'Hooks' : 'No hooks', on: h.hooks },
    {
      label: h.mcpServers.length ? `MCP: ${h.mcpServers.join(', ')}` : 'No MCP servers',
      on: h.mcpServers.length > 0,
    },
  ];
}

export function HarnessChips({ info }: { info: ProjectHarnessInfo }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {harnessItems(info).map((i) => (
        <span
          key={i.label}
          className={cn(
            'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs',
            i.on ? 'bg-muted/40 text-foreground' : 'border-dashed text-muted-foreground',
          )}
        >
          {i.on && <Check className="size-3 text-success" />}
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** Set an existing project up for agents (D162): the same choices as a new one. */
export function ProjectSetupSheet({
  project,
  onClose,
}: {
  project: Project | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={!!project} onOpenChange={(o) => !o && onClose()}>
      <SheetContent panel="setupPanel" className="flex w-full flex-col gap-0 sm:max-w-xl">
        {project && <SetupBody project={project} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function SetupBody({ project, onClose }: { project: Project; onClose: () => void }) {
  const navigate = useNavigate();
  const projects = useProjects();
  const info = useProjectHarness(project.id);
  const setup = useSetupProject();
  const [draft, setDraft] = useState<SetupDraft>(() => emptySetup('existing', project.references));

  const submit = () => {
    const problem = setupProblem(draft);
    if (problem) return toast.error(problem);
    setup.mutate(
      { id: project.id, setup: toSetupInput(draft) },
      {
        onSuccess: (r) => {
          const first = r.tasks[0];
          toast.success(first ? 'Setup started' : 'Project settings updated', {
            ...(first && {
              description: r.tasks.map((t) => t.title).join(' · '),
              action: { label: 'Open', onClick: () => void navigate(`/tasks/${first.id}`) },
            }),
          });
          onClose();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>Set up for agents</SheetTitle>
        <SheetDescription>
          Files arrive as a task you review, never straight on {project.defaultBranch}.
        </SheetDescription>
      </SheetHeader>
      <div className="panel-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pb-4 *:shrink-0">
        <div className="pt-4">
          <p className="mb-2 text-xs font-medium text-muted-foreground">
            On {project.defaultBranch} now
          </p>
          {info.isPending ? (
            <Shimmer className="h-6 w-full" />
          ) : info.data?.error ? (
            <p className="text-xs text-destructive">Could not read it: {info.data.error}</p>
          ) : info.data ? (
            <HarnessChips info={info.data} />
          ) : null}
        </div>
        <AgentSetupFields
          mode="existing"
          value={draft}
          onChange={setDraft}
          projects={projects.data ?? []}
          selfId={project.id}
        />
        <SetupSummary mode="existing" value={draft} projects={projects.data ?? []} />
      </div>
      <SheetFooter className="flex-row justify-end border-t">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={setupIsEmpty(draft) || setup.isPending}>
          {setup.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          Start setup
        </Button>
      </SheetFooter>
    </>
  );
}

/** On the project page: what the repository has for agents, and a way to set it up. */
export function AgentSetupCard({ project }: { project: Project }) {
  const isOwner = useIsOwner();
  const info = useProjectHarness(project.id);
  const all = useProjects().data ?? [];
  const readsFrom = project.references
    .map((id) => all.find((p) => p.id === id))
    .filter((p): p is Project => !!p);
  const [open, setOpen] = useState(false);
  const h = info.data;
  const ready = !!h && !h.error && h.guide;
  return (
    <SpotlightCard className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <SlidersHorizontal className="size-4 text-primary" />
          Agent setup
        </h2>
        {!ready && (
          <p className="mt-0.5 text-xs text-muted-foreground">
            Agents work better with a guide, your docs and a harness.
          </p>
        )}
        <div className="mt-2">
          {info.isPending ? (
            <Shimmer className="h-6 w-72" />
          ) : h?.error ? (
            <div className="max-w-2xl text-xs text-muted-foreground">
              <p className="text-warning">Agents can’t work in this project yet.</p>
              {/* What git said and what to do, not only that it failed (D256). */}
              <p className="mt-1 whitespace-pre-line break-words">{h.error}</p>
            </div>
          ) : h ? (
            <HarnessChips info={h} />
          ) : null}
        </div>
        {readsFrom.length > 0 && (
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <BookOpen className="size-3.5" />
            Reads (read only):
            {readsFrom.map((p) => (
              <Link
                key={p.id}
                to={`/projects/${p.id}`}
                className="rounded-md border border-primary/25 bg-primary/5 px-2 py-0.5 text-foreground transition-colors hover:border-primary/50"
              >
                {p.name}
              </Link>
            ))}
          </p>
        )}
      </div>
      {isOwner && (
        <Button
          variant={ready ? 'outline' : 'default'}
          className="shrink-0"
          onClick={() => setOpen(true)}
        >
          <SlidersHorizontal className="h-4 w-4" />
          {ready ? 'Update setup' : 'Set up for agents'}
        </Button>
      )}
      <ProjectSetupSheet project={open ? project : null} onClose={() => setOpen(false)} />
    </SpotlightCard>
  );
}
