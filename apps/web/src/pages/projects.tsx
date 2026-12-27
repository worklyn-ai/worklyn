import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpFromLine,
  FolderGit2,
  GitBranch,
  Link2,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Trash2,
  Layers,
  Bot,
  BookOpen,
  ChevronDown,
  HardDrive,
  ImageIcon,
  SlidersHorizontal,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import type { Project } from '@worklyn/shared';
import { EmptyMark } from '@/components/effects/empty-mark';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { HarnessAgentsSheet } from '@/components/projects/harness-agents-sheet';
import { ProjectSheet } from '@/components/projects/project-sheet';
import { ProjectSetupSheet } from '@/components/projects/project-setup-sheet';
import { ProjectLogoDialog } from '@/components/projects/project-logo-dialog';
import { ProjectMark } from '@/components/projects/project-mark';
import { RunTaskSheet } from '@/components/tasks/run-task-sheet';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { errorMessage } from '@/lib/api';
import { useDeleteProject, useIsOwner, useProjects, useUpdateProject } from '@/lib/queries';
import { CardsLoading } from '@/components/ui/loading';
import { Pager, usePages } from '@/components/ui/pager';

/** "github.com/acme/web" from https or scp-style URLs. */
export function repoLabel(url: string) {
  // Local folder projects (D67): show the folder.
  if (url.startsWith('file:///')) {
    const path = decodeURIComponent(url.slice('file:///'.length));
    return /^[a-z]:/i.test(path) ? path.replace(/\//g, '\\') : `/${path}`;
  }
  const scp = url.match(/^git@([^:]+):(.+?)(\.git)?$/);
  if (scp) return `${scp[1]}/${scp[2]}`;
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname.replace(/\.git$/, '')}`;
  } catch {
    return url;
  }
}

const PUSH_LABEL = { never: 'Manual push', ask: 'Ask to push', auto: 'Auto push' } as const;

function ProjectCard({
  project,
  onEdit,
  onDelete,
  onRun,
  onAgents,
  onSetup,
  onReferenceOnly,
  onLogo,
  canManage,
}: {
  project: Project;
  onEdit: () => void;
  onDelete: () => void;
  onRun: () => void;
  onAgents: () => void;
  /** Set it up for agents (D162). */
  onSetup: () => void;
  /** Keep it only for other projects to read (D164). */
  onReferenceOnly: () => void;
  onLogo: () => void;
  /** Owners manage projects; members only run work. */
  canManage: boolean;
}) {
  const navigate = useNavigate();
  return (
    <SpotlightCard className="group flex h-full flex-col p-5">
      <div className="flex items-start gap-3">
        <button
          type="button"
          disabled={!canManage}
          onClick={onLogo}
          title={canManage ? 'Change the logo' : undefined}
          aria-label={`Logo of ${project.name}`}
          className="rounded-[26%] outline-none transition-opacity enabled:hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ProjectMark id={project.id} name={project.name} className="size-10 text-sm" />
        </button>
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => navigate(`/projects/${project.id}`)}
            className="block max-w-full truncate text-left font-semibold hover:underline"
          >
            {project.name}
          </button>
          <div className="truncate font-mono text-xs text-muted-foreground" title={project.repoUrl}>
            {repoLabel(project.repoUrl)}
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={`Actions for ${project.name}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onRun}>
              <Play />
              Run a task
            </DropdownMenuItem>
            {canManage && (
              <>
                <DropdownMenuItem onSelect={onEdit}>
                  <Pencil />
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onLogo}>
                  <ImageIcon />
                  Logo
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onSetup}>
                  <SlidersHorizontal />
                  Set up for agents
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onAgents}>
                  <Bot />
                  Harness agents
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onReferenceOnly}>
                  <BookOpen />
                  Use only as a reference
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                  <Trash2 />
                  Delete
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <p className="mt-4 line-clamp-2 min-h-10 text-sm text-muted-foreground">
        {project.description || 'No description'}
      </p>

      <div className="mt-4 flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono">
          <GitBranch className="h-3 w-3" />
          {project.defaultBranch}
        </span>
        <span className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5">
          <ArrowUpFromLine className="h-3 w-3" />
          {PUSH_LABEL[project.pushPolicy]}
        </span>
        {project.local && (
          <span
            className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5"
            title={project.folder ?? undefined}
          >
            <HardDrive className="h-3 w-3" />
            Local
          </span>
        )}
        {project.harness.enabled && (
          <span
            className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5"
            title="Agents use this repo's skills and sub-agents"
          >
            <Layers className="h-3 w-3" />
            Harness
          </span>
        )}
        {project.references.length > 0 && (
          <span
            className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5"
            title="Agents also read these projects, read only (reference projects)"
          >
            <BookOpen className="h-3 w-3" />
            Reads {project.references.length}{' '}
            {project.references.length === 1 ? 'project' : 'projects'}
          </span>
        )}
        {project.flowProjectId && (
          <span className="inline-flex items-center gap-1 rounded-md border border-primary/30 px-1.5 py-0.5 text-primary">
            <Link2 className="h-3 w-3" />
            Flow
          </span>
        )}
      </div>
    </SpotlightCard>
  );
}

/**
 * Projects only read by other projects' agents (D164), like a legacy app: folded away from the
 * cards, and from every place where work starts.
 */
function ReferenceProjects({
  refs,
  work,
  canManage,
  pending,
  onNormal,
  onDelete,
}: {
  refs: Project[];
  work: Project[];
  canManage: boolean;
  pending: boolean;
  onNormal: (p: Project) => void;
  onDelete: (p: Project) => void;
}) {
  const navigate = useNavigate();
  const paged = usePages(refs, 10);
  const [open, setOpen] = useState(false);
  return (
    <section className="flex flex-col gap-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex items-center gap-2 self-start text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        <BookOpen className="h-4 w-4" />
        Reference projects (read only)
        <span className="rounded-full border px-1.5 text-[11px] leading-5">{refs.length}</span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <p className="mb-3 max-w-2xl text-xs text-muted-foreground">
              Other projects’ agents read these, and never change them.
            </p>
            <ul className="divide-y rounded-xl border">
              {paged.shown.map((p) => {
                const readers = work.filter((w) => w.references.includes(p.id));
                return (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <ProjectMark id={p.id} name={p.name} className="size-7 text-[10px]" />
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => navigate(`/projects/${p.id}`)}
                        className="block max-w-full truncate text-left text-sm font-medium hover:underline"
                      >
                        {p.name}
                      </button>
                      <div className="text-xs text-muted-foreground">
                        {readers.length
                          ? `Read by ${readers.map((r) => r.name).join(', ')}`
                          : 'Not read by any project yet'}
                      </div>
                      <div
                        className="truncate font-mono text-[11px] text-muted-foreground/80"
                        title={p.repoUrl}
                      >
                        {/* A plain folder's own place, not Worklyn's copy of it (D163a). */}
                        {p.description.startsWith('Read-only copy of the folder ')
                          ? p.description
                              .slice('Read-only copy of the folder '.length)
                              .replace(/, refreshed when work starts\.$/, '')
                          : repoLabel(p.repoUrl)}
                      </div>
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() => onNormal(p)}
                        >
                          Use as a normal project
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          aria-label={`Delete ${p.name}`}
                          onClick={() => onDelete(p)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="mt-3">
              <Pager {...paged.pager} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function EmptyState({ onCreate, canCreate }: { onCreate: () => void; canCreate: boolean }) {
  return (
    <SpotlightCard className="flex flex-col items-center gap-5 px-6 py-20 text-center">
      <EmptyMark icon={FolderGit2} />
      <div>
        <div className="text-lg font-semibold">No projects yet</div>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
          Your agents work in a project’s code.
        </p>
      </div>
      {canCreate ? (
        <Button onClick={onCreate}>
          <Plus className="h-4 w-4" />
          New project
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">
          Ask a workspace owner to add one, or to let you open one.
        </p>
      )}
    </SpotlightCard>
  );
}

export function ProjectsPage() {
  const projects = useProjects();
  const isOwner = useIsOwner();
  const remove = useDeleteProject();
  // ?new=1 opens New project at once: the welcome walk-through ends here (D190).
  const [params, setParams] = useSearchParams();
  const [logoFor, setLogoFor] = useState<Project | null>(null);
  const [sheetOpen, setSheetOpen] = useState(() => params.get('new') === '1');
  const [editing, setEditing] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [running, setRunning] = useState<Project | null>(null);
  const [agentsFor, setAgentsFor] = useState<Project | null>(null);
  const [setupFor, setSetupFor] = useState<Project | null>(null);
  const update = useUpdateProject();
  // Work projects as cards; reference-only ones (D164) folded away at the bottom.
  const all = projects.data ?? [];
  const work = all.filter((p) => !p.referenceOnly);
  const refs = all.filter((p) => p.referenceOnly);
  const paged = usePages(work, 12);
  const setReferenceOnly = (p: Project, referenceOnly: boolean) =>
    update.mutate(
      { id: p.id, input: { referenceOnly } },
      {
        onSuccess: () =>
          toast.success(
            referenceOnly
              ? `"${p.name}" is now only read by other projects`
              : `"${p.name}" is a normal project again`,
            {
              description: referenceOnly
                ? 'It’s under Reference projects, at the bottom.'
                : 'Tasks, chats and goals can use it.',
            },
          ),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  const openCreate = () => {
    setEditing(null);
    setSheetOpen(true);
  };
  const openEdit = (p: Project) => {
    setEditing(p);
    setSheetOpen(true);
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const name = deleting.name;
    remove.mutate(deleting.id, {
      onSuccess: () => toast.success(`Project "${name}" deleted`),
      onError: (err) => toast.error(errorMessage(err)),
    });
    setDeleting(null);
  };

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Projects</h1>
          <p className="mt-1 text-muted-foreground">Git repositories your AI team works on.</p>
        </div>
        {isOwner && all.length > 0 && (
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" />
            New project
          </Button>
        )}
      </header>

      {projects.isPending ? (
        <CardsLoading count={3} cardClassName="h-44" />
      ) : projects.isError ? (
        <p className="text-sm text-destructive">{errorMessage(projects.error)}</p>
      ) : work.length === 0 ? (
        <EmptyState onCreate={openCreate} canCreate={isOwner} />
      ) : (
        <motion.div layout className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <AnimatePresence initial={false}>
            {paged.shown.map((p, i) => (
              <motion.div
                key={p.id}
                layout
                initial={{ opacity: 0, y: 12, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.3, delay: Math.min(i, 8) * 0.04 }}
              >
                <ProjectCard
                  project={p}
                  onEdit={() => openEdit(p)}
                  onLogo={() => setLogoFor(p)}
                  onDelete={() => setDeleting(p)}
                  onAgents={() => setAgentsFor(p)}
                  onSetup={() => setSetupFor(p)}
                  onReferenceOnly={() => setReferenceOnly(p, true)}
                  canManage={isOwner}
                  onRun={() => setRunning(p)}
                />
              </motion.div>
            ))}
          </AnimatePresence>
        </motion.div>
      )}

      <Pager {...paged.pager} />
      <ProjectLogoDialog project={logoFor} onClose={() => setLogoFor(null)} />

      {refs.length > 0 && (
        <ReferenceProjects
          refs={refs}
          work={work}
          canManage={isOwner}
          pending={update.isPending}
          onNormal={(p) => setReferenceOnly(p, false)}
          onDelete={(p) => setDeleting(p)}
        />
      )}

      <ProjectSheet
        open={sheetOpen && (isOwner || params.get('new') !== '1')}
        onOpenChange={(o) => {
          setSheetOpen(o);
          if (!o && params.has('new')) setParams({}, { replace: true });
        }}
        project={editing}
      />
      <HarnessAgentsSheet project={agentsFor} onClose={() => setAgentsFor(null)} />
      <ProjectSetupSheet project={setupFor} onClose={() => setSetupFor(null)} />
      <RunTaskSheet
        open={running !== null}
        onOpenChange={(o) => !o && setRunning(null)}
        {...(running && { projectId: running.id })}
      />

      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{deleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the project from Worklyn. Your git repository is not touched. This cannot
              be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDelete}>
              Delete project
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
