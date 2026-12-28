import { useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  BookOpenCheck,
  Brain,
  GitBranch,
  MessageSquare,
  Network,
  Play,
  Users,
  SquareTerminal,
} from 'lucide-react';
import { appWindow } from '@/lib/app-window';
import { useProjectFolder } from '@/lib/editor';
import { toast } from 'sonner';
import { Link, useNavigate, useParams, useLocation } from 'react-router';
import { SpotlightCard } from '@/components/effects/spotlight-card';
import { MemoryPanel } from '@/components/projects/memory-panel';
import { ProjectMapView } from '@/components/projects/project-map';
import { SetupOnComputer } from '@/components/projects/setup-on-computer';
import { AgentSetupCard } from '@/components/projects/project-setup-sheet';
import { ProjectPeople } from '@/components/team/project-access';
import { RunTaskSheet } from '@/components/tasks/run-task-sheet';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import {
  useIsOwner,
  useMemories,
  useProjectMap,
  useProjects,
  useUpdateProject,
} from '@/lib/queries';
import { cn } from '@/lib/utils';
import { repoLabel } from './projects';
import { DetailLoading, Shimmer } from '@/components/ui/loading';
import { ProjectLogoDialog } from '@/components/projects/project-logo-dialog';
import { ProjectMark } from '@/components/projects/project-mark';
import { KnowledgePanel, UnreadProject } from '@/components/projects/knowledge-panel';

/** One project: how it works (map) and what the team knows about it (memory), D70. */
export function ProjectDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const folder = useProjectFolder(id);
  const projects = useProjects();
  const map = useProjectMap(id);
  const memories = useMemories(id);
  const { hash } = useLocation();
  const [tab, setTab] = useState<'map' | 'look' | 'memory' | 'people'>(() =>
    // From the chat that made its UI kit (D254).
    hash === '#look' ? 'look' : 'map',
  );
  const [running, setRunning] = useState(false);
  const [logo, setLogo] = useState(false);
  const project = projects.data?.find((p) => p.id === id);
  const readers = (projects.data ?? []).filter((p) => p.references.includes(id));
  const isOwner = useIsOwner();
  const update = useUpdateProject();
  const toReview = (memories.data ?? []).filter((m) => m.status === 'suggested').length;

  // All at once: cards that come in later would push what is being read down.
  if (projects.isPending) return <DetailLoading />;
  if (projects.isSuccess && !project) {
    return (
      <p className="text-sm text-muted-foreground">
        This project doesn’t exist, or you can’t open it.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <ProjectLogoDialog
        project={logo && project ? project : null}
        onClose={() => setLogo(false)}
      />
      <Link
        to="/projects"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        All projects
      </Link>

      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            {project && (
              <button
                type="button"
                disabled={!isOwner}
                onClick={() => setLogo(true)}
                title={isOwner ? 'Change the logo' : undefined}
                aria-label="Project logo"
                className="rounded-[26%] outline-none transition-opacity enabled:hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ProjectMark id={project.id} name={project.name} className="size-11 text-base" />
              </button>
            )}
            <h1 className="text-3xl font-semibold tracking-tight">{project?.name ?? '…'}</h1>
          </div>
          {project && (
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              <span className="truncate font-mono text-xs">{repoLabel(project.repoUrl)}</span>
              <span className="inline-flex items-center gap-1 font-mono text-xs">
                <GitBranch className="h-3 w-3" />
                {project.defaultBranch}
              </span>
            </p>
          )}
        </div>
        {!project?.referenceOnly && (
          <div className="flex gap-2">
            {project && appWindow?.terminal && (
              <Button
                variant="outline"
                onClick={() =>
                  appWindow?.terminal?.({ id: project.id, name: project.name, folder })
                }
              >
                <SquareTerminal className="h-4 w-4" />
                Terminal
              </Button>
            )}
            <Button variant="outline" onClick={() => navigate('/chat')}>
              <MessageSquare className="h-4 w-4" />
              Chat
            </Button>
            <Button onClick={() => setRunning(true)}>
              <Play className="h-4 w-4" />
              Run a task
            </Button>
          </div>
        )}
      </header>

      {project?.referenceOnly ? (
        // Only read by other projects (D164): no work starts here.
        <SpotlightCard className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <BookOpen className="size-4 text-primary" />
              Read-only reference
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {readers.length
                ? `Agents of ${readers.map((r) => r.name).join(', ')} read it, and never change it.`
                : 'Other projects can read it, and never change it. None does yet.'}{' '}
              It stays out of tasks, chats, goals and automations.
            </p>
          </div>
          {isOwner && (
            <Button
              variant="outline"
              className="shrink-0"
              disabled={update.isPending}
              onClick={() =>
                update.mutate(
                  { id: project.id, input: { referenceOnly: false } },
                  {
                    onSuccess: () => toast.success(`"${project.name}" is a normal project again`),
                    onError: (err) => toast.error(errorMessage(err)),
                  },
                )
              }
            >
              Use as a normal project
            </Button>
          )}
        </SpotlightCard>
      ) : (
        <>
          {/* This project on your own computer (D132): set it up once, then open it from here. */}
          {project && tab !== 'look' && (
            <UnreadProject key={`unread-${project.id}`} project={project} />
          )}
          {project && <SetupOnComputer key={project.id} project={project} />}
          {/* What agents get from the repository, and setting it up now or later (D162). */}
          {project && <AgentSetupCard key={`setup-${project.id}`} project={project} />}
        </>
      )}

      <div role="tablist" aria-label="Project view" className="flex gap-1 overflow-x-auto border-b">
        {(
          [
            ['map', 'Map', Network],
            ...(project?.referenceOnly
              ? []
              : [['look', 'Look and knowledge', BookOpenCheck] as const]),
            ['memory', 'Memory', Brain],
            ...(isOwner ? [['people', 'People', Users] as const] : []),
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
              tab === key
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="h-4 w-4" />
            {label}
            {key === 'memory' && toReview > 0 && (
              <span className="rounded-full bg-warning px-1.5 text-[11px] leading-5 text-black">
                {toReview}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === 'map' ? (
        <SpotlightCard className="overflow-hidden p-2">
          {map.data && project ? (
            <ProjectMapView
              project={project}
              map={map.data}
              onOpenMemory={() => setTab('memory')}
            />
          ) : (
            <Shimmer className="h-[620px] rounded-xl" />
          )}
          {map.data?.repo.error && (
            <p className="mt-2 px-2 pb-1 text-xs text-destructive">
              Could not read the repo: {map.data.repo.error}
            </p>
          )}
        </SpotlightCard>
      ) : tab === 'look' ? (
        project && <KnowledgePanel key={project.id} project={project} />
      ) : tab === 'memory' ? (
        <MemoryPanel projectId={id} />
      ) : (
        <ProjectPeople projectId={id} />
      )}

      <RunTaskSheet open={running} onOpenChange={setRunning} projectId={id} />
    </div>
  );
}
