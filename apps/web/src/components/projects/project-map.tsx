import { ProjectMark } from '@/components/projects/project-mark';
import { useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Bot,
  Brain,
  Compass,
  Cpu,
  FileText,
  Loader2,
  Lock,
  Plug,
  Plus,
  Puzzle,
  KeyRound,
  TerminalSquare,
  X,
  type LucideIcon,
  BookMarked,
  Settings2,
} from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  AGENT_ROLE_LABELS,
  MAX_REFERENCES,
  MEMORY_KIND_LABELS,
  aiLabel,
  sameScripts,
  type AgentRole,
  type MemoryKind,
  type Project,
  type ProjectMap,
  type ProjectScripts,
  type ProjectUpdateInput,
} from '@worklyn/shared';
import { AiPicker } from '@/components/ai/ai-picker';
import { FlowCanvas, type FlowEdge, type FlowNode } from '@/components/flow/flow-canvas';
import { AddReference } from '@/components/projects/add-reference';
import { HarnessAgentsSheet } from '@/components/projects/harness-agents-sheet';
import { Button } from '@/components/ui/button';
import { LearnMore } from '@/components/ui/info-tip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Pick } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import {
  useAddMemory,
  useConnectors,
  useFlowSettings,
  useIsOwner,
  useDeleteProjectSecret,
  useMemories,
  useProjectSecrets,
  useProjects,
  useSetProjectSecret,
  useUpdateProject,
  useWorkers,
} from '@/lib/queries';
import { cn } from '@/lib/utils';

/**
 * The project map (D70, a canvas since D101, the project's settings since D103): what feeds
 * the project on the left (its harness, connectors and memory), the project in the middle, and
 * who works on it on the right (agents and machines). Click a card to see and change it;
 * cards can be dragged; lines with work running carry moving dots.
 */

type SourceId =
  | 'brief'
  | 'claude'
  | 'references'
  | 'scripts'
  | 'secrets'
  | 'skills'
  | 'plugins'
  | 'mcp'
  | 'connectors'
  | 'memory';

interface Source {
  id: SourceId;
  icon: LucideIcon;
  label: string;
  detail: string;
  on: boolean;
}

const PROJECT = 'project';
const MACHINES = 'machines';
const SOURCE_STEP = 76;
const TARGET_STEP = 60;
const PROJECT_X = 340;
const TARGET_X = 660;

/** Rows centred on zero. */
const row = (i: number, count: number, step: number) => (i - (count - 1) / 2) * step;
const nodeOf = (id: string) => id.split(':')[0]!;

function SourceCard({ s }: { s: Source }) {
  const Icon = s.icon;
  return (
    <div
      className={cn(
        'flex w-56 items-center gap-3 rounded-2xl border bg-card/95 p-3 shadow-xs transition-opacity',
        s.on ? 'border-primary/30' : 'opacity-60',
      )}
    >
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-xl border',
          s.on ? 'border-primary/30 bg-primary/10 text-primary' : 'text-muted-foreground',
        )}
      >
        <Icon className="size-4" strokeWidth={1.8} aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{s.label}</p>
        <p className="truncate text-xs text-muted-foreground" title={s.detail}>
          {s.detail}
        </p>
      </div>
    </div>
  );
}

function ProjectCard({ project, running }: { project: Project; running: boolean }) {
  return (
    <div className="relative">
      {running && (
        <div
          aria-hidden
          className="absolute -inset-4 animate-pulse rounded-[2rem] bg-primary/15 blur-xl"
        />
      )}
      <div
        className={cn(
          'relative flex w-48 flex-col items-center gap-2 rounded-3xl border bg-card px-4 py-5 shadow-sm',
          running ? 'border-primary/50' : 'border-primary/25',
        )}
      >
        <ProjectMark id={project.id} name={project.name} className="size-14 text-lg" />
        <p className="max-w-full truncate text-sm font-semibold" title={project.name}>
          {project.name}
        </p>
        <p className="max-w-full truncate text-[11px] text-muted-foreground">
          {running
            ? 'Work running'
            : project.ai.engine
              ? aiLabel(project.ai, true)
              : "Workspace's AI"}
        </p>
      </div>
    </div>
  );
}

function TargetCard({
  label,
  running,
  machine,
  faded,
}: {
  label: string;
  running: number;
  machine: boolean;
  faded?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex max-w-64 items-center gap-2.5 rounded-full border bg-card/95 py-2 pr-4 pl-3 shadow-xs',
        running > 0 && 'border-primary/40',
        faded && 'opacity-60',
      )}
    >
      {machine ? (
        <Cpu className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} aria-hidden />
      ) : (
        <span
          aria-hidden
          className={cn(
            'size-2 shrink-0 rounded-full',
            running > 0 ? 'animate-pulse bg-primary' : 'bg-muted-foreground/50',
          )}
        />
      )}
      <span className="truncate text-sm font-medium" title={label}>
        {label}
      </span>
      {running > 0 && <span className="shrink-0 text-xs text-primary">{running} running</span>}
    </div>
  );
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function ProjectMapView({
  project,
  map,
  onOpenMemory,
}: {
  project: Project;
  map: ProjectMap;
  /** Show the Memory tab, for notes to review. */
  onOpenMemory: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const connectors = useConnectors();
  // Whether work tasks may make changes in Flow (Settings → Flow, D112).
  const flowWrites = useFlowSettings().data?.allowChanges ?? false;
  const workers = useWorkers();
  const secretCount = useProjectSecrets(project.id).data?.length ?? 0;
  const allProjects = useProjects().data ?? [];
  const readsFrom = project.references
    .map((id) => allProjects.find((p) => p.id === id))
    .filter((p): p is Project => !!p);
  const enabledConnectors = (connectors.data ?? []).filter((c) => c.enabled);

  const allowedConnectors =
    project.connectors === null
      ? enabledConnectors
      : enabledConnectors.filter((c) => project.connectors!.includes(c.id));
  const sources: Source[] = [
    {
      id: 'brief',
      icon: Compass,
      label: 'Project briefing',
      detail: map.repo.brief ? 'Agents read it first' : 'Made from the repo',
      on: !!map.repo.brief,
    },
    {
      id: 'claude',
      icon: FileText,
      label: 'CLAUDE.md',
      detail: map.repo.claudeMd ? 'Project rules' : 'None yet',
      on: map.repo.claudeMd,
    },
    // Reference projects (D163): other projects the agents read, never change.
    {
      id: 'references',
      icon: BookOpen,
      label: 'Reference projects',
      detail: readsFrom.length ? readsFrom.map((p) => p.name).join(', ') : 'None',
      on: readsFrom.length > 0,
    },
    // The project's commands from worklyn.json (D144): run only once an owner approves them.
    // Without a worklyn.json an owner sets them here (D262), so Worklyn can run the tests.
    {
      id: 'scripts',
      icon: TerminalSquare,
      label: 'Project commands',
      detail: map.repo.scriptsError
        ? 'worklyn.json has a problem'
        : !project.scripts
          ? map.repo.scripts
            ? 'In worklyn.json, not approved'
            : 'Set the test command'
          : map.repo.scripts && !sameScripts(project.scripts, map.repo.scripts)
            ? 'worklyn.json changed: review'
            : [
                project.scripts.setup && 'setup',
                project.scripts.test && 'test',
                project.scripts.dev && 'run',
              ]
                .filter(Boolean)
                .join(' · ') || 'Approved',
      on: !!project.scripts,
    },
    {
      id: 'skills',
      icon: BookMarked,
      label: 'Skills & repo agents',
      detail: !map.harness.enabled
        ? 'Off'
        : [
            map.repo.skills.length && count(map.repo.skills.length, 'skill'),
            map.repo.agents.length && count(map.repo.agents.length, 'agent'),
          ]
            .filter(Boolean)
            .join(' · ') || 'On, none in the repo',
      on: map.harness.enabled && (map.repo.skills.length > 0 || map.repo.agents.length > 0),
    },
    {
      id: 'plugins',
      icon: Puzzle,
      label: 'Plugins',
      detail: map.harness.plugins.length ? map.harness.plugins.join(', ') : 'None required',
      on: map.harness.plugins.length > 0,
    },
    {
      id: 'mcp',
      icon: Plug,
      label: 'MCP servers',
      // Flow comes through Worklyn (D75), not the repo's .mcp.json.
      detail:
        [
          ...map.harness.approvedMcp,
          ...(map.harness.flow
            ? [flowWrites ? 'Flow (can make changes)' : 'Flow (read-only)']
            : []),
        ].join(', ') || 'None approved',
      on: map.harness.approvedMcp.length > 0 || map.harness.flow,
    },
    // The workspace's integrations (Settings → Integrations): always shown, so "Add →
    // Integration" has a card to open, and an empty workspace learns where to connect one.
    {
      id: 'connectors',
      icon: Bot,
      label: 'Integrations',
      detail: !enabledConnectors.length
        ? 'None connected'
        : project.connectors === null
          ? `All ${enabledConnectors.length}`
          : allowedConnectors.map((c) => c.name).join(', ') || 'None for this project',
      on: allowedConnectors.length > 0,
    },
    // The project's secrets (D147): names only; agents get them as environment variables.
    {
      id: 'secrets',
      icon: KeyRound,
      label: 'Secrets',
      detail: secretCount ? count(secretCount, 'secret') : 'None',
      on: secretCount > 0,
    },
    {
      id: 'memory',
      icon: Brain,
      label: 'Memory',
      detail: `${count(map.memory.active, 'note')}${map.memory.suggested ? ` · ${map.memory.suggested} to review` : ''}`,
      on: map.memory.active > 0,
    },
  ];

  // Machines: the ones the project allows (online or not), else every online one.
  const runningOn = new Map(map.workers.map((w) => [w.id, w.running]));
  const machines =
    project.workers === null
      ? map.workers.map((w) => ({ id: w.id, name: w.name, running: w.running, online: true }))
      : (workers.data ?? [])
          .filter((w) => project.workers!.includes(w.id))
          .map((w) => ({
            id: w.id,
            name: w.name,
            running: runningOn.get(w.id) ?? 0,
            online: w.online,
          }));
  const targets = [
    ...map.roles.map((r) => ({
      id: `role:${r.role}`,
      label: r.imported
        ? `${AGENT_ROLE_LABELS[r.role]} · ${r.imported}`
        : AGENT_ROLE_LABELS[r.role],
      running: r.running,
      machine: false,
      faded: false,
    })),
    ...(machines.length
      ? machines.map((w) => ({
          id: `${MACHINES}:${w.id}`,
          label: w.online ? w.name : `${w.name} (offline)`,
          running: w.running,
          machine: true,
          faded: !w.online,
        }))
      : [
          {
            id: `${MACHINES}:none`,
            label: project.workers === null ? 'No machine online' : 'No machine allowed',
            running: 0,
            machine: true,
            faded: true,
          },
        ]),
  ];
  const anyRunning = targets.some((t) => t.running > 0);

  const nodes: FlowNode[] = [
    ...sources.map((s, i) => ({
      id: `source:${s.id}`,
      x: 0,
      y: row(i, sources.length, SOURCE_STEP) - 30,
      content: <SourceCard s={s} />,
    })),
    {
      id: PROJECT,
      x: PROJECT_X,
      y: -78,
      content: <ProjectCard project={project} running={anyRunning} />,
    },
    ...targets.map((t, i) => ({
      id: t.id,
      x: TARGET_X,
      y: row(i, targets.length, TARGET_STEP) - 20,
      content: (
        <TargetCard label={t.label} running={t.running} machine={t.machine} faded={t.faded} />
      ),
    })),
  ];
  const edges: FlowEdge[] = [
    ...sources.map((s): FlowEdge => ({
      from: `source:${s.id}`,
      to: PROJECT,
      state: !s.on ? 'off' : anyRunning ? 'active' : 'on',
    })),
    ...targets.map((t): FlowEdge => ({
      from: PROJECT,
      to: t.id,
      state: t.running > 0 ? 'active' : t.faded ? 'off' : 'on',
    })),
  ];
  const tallest = Math.max(sources.length * SOURCE_STEP, targets.length * TARGET_STEP);

  const close = () => setSelected(null);
  let panel: ReactNode = null;
  if (selected) {
    const kind = nodeOf(selected);
    const rest = selected.slice(kind.length + 1);
    if (kind === 'source') {
      const s = sources.find((x) => x.id === rest);
      // A card that isn't on the map opens nothing, never a broken page.
      panel = s && (
        <Panel icon={s.icon} title={s.label} subtitle={s.detail} onClose={close}>
          {rest === 'brief' && <BriefBody text={map.repo.brief} />}
          {rest === 'claude' && <ClaudeMdBody found={map.repo.claudeMd} />}
          {rest === 'scripts' && <ScriptsBody project={project} map={map} />}
          {rest === 'secrets' && <SecretsBody project={project} />}
          {rest === 'references' && <ReferencesBody project={project} />}
          {rest === 'skills' && (
            <SkillsBody project={project} map={map} onPickAgents={() => setAgentsOpen(true)} />
          )}
          {rest === 'plugins' && <PluginsBody project={project} />}
          {rest === 'mcp' && <McpBody project={project} map={map} />}
          {rest === 'connectors' && <ConnectorsBody project={project} />}
          {rest === 'memory' && (
            <MemoryBody project={project} map={map} onOpenMemory={onOpenMemory} />
          )}
        </Panel>
      );
    } else if (kind === PROJECT) {
      panel = (
        <Panel icon={Settings2} title={project.name} subtitle="Project settings" onClose={close}>
          <ProjectBody key={project.updatedAt} project={project} />
        </Panel>
      );
    } else if (kind === 'role') {
      const role = map.roles.find((r) => r.role === rest);
      if (role) {
        panel = (
          <Panel
            icon={Bot}
            title={AGENT_ROLE_LABELS[role.role]}
            subtitle={role.running ? `${role.running} running` : 'Idle'}
            onClose={close}
          >
            <RoleBody
              role={role.role}
              imported={role.imported}
              onPickAgents={() => setAgentsOpen(true)}
            />
          </Panel>
        );
      }
    } else if (kind === MACHINES) {
      panel = (
        <Panel
          icon={Cpu}
          title="Machines"
          subtitle="Which machines run this project's work"
          onClose={close}
        >
          <MachinesBody project={project} />
        </Panel>
      );
    }
  }

  const go = (id: string) => setSelected(id);

  return (
    <>
      <FlowCanvas
        storageKey={`project:${project.id}`}
        nodes={nodes}
        edges={edges}
        height={Math.min(660, Math.max(520, tallest + 120))}
        label={`Map of ${project.name}`}
        selectedId={selected}
        onSelect={setSelected}
        panel={panel}
        hint="Click a card to see or change it"
        toolbar={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="h-8 bg-background/90">
                <Plus className="size-3.5" />
                Add
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => go('source:memory')}>
                <Brain className="size-4" /> Memory note
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go('source:plugins')}>
                <Puzzle className="size-4" /> Plugin
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go('source:mcp')}>
                <Plug className="size-4" /> MCP server from the repo
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go('source:connectors')}>
                <Bot className="size-4" /> Integration
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go('source:secrets')}>
                <KeyRound className="size-4" /> Secret
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go('source:references')}>
                <BookOpen className="size-4" /> Reference project
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setAgentsOpen(true)}>
                <Bot className="size-4" /> Repo agent for a role
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go(`${MACHINES}:all`)}>
                <Cpu className="size-4" /> Machine
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <HarnessAgentsSheet
        project={agentsOpen ? project : null}
        onClose={() => setAgentsOpen(false)}
      />
    </>
  );
}

/* ---------- Panel parts ---------- */

function Panel({
  icon: Icon,
  title,
  subtitle,
  onClose,
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const isOwner = useIsOwner();
  return (
    <>
      <div className="flex items-start gap-3 border-b p-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 text-primary">
          <Icon className="size-4" strokeWidth={1.8} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{title}</p>
          <p className="truncate text-xs text-muted-foreground" title={subtitle}>
            {subtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
        {!isOwner && (
          <p className="flex items-center gap-1.5 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <Lock className="size-3.5" aria-hidden />
            Only owners change project settings.
          </p>
        )}
        {children}
      </div>
    </>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>;
}

/** Reference projects (D163): see, remove and add the projects agents read here. */
function ReferencesBody({ project }: { project: Project }) {
  const isOwner = useIsOwner();
  const all = useProjects().data ?? [];
  const update = useUpdateProject();
  const refs = project.references;
  const reading = refs.map((id) => all.find((p) => p.id === id)).filter((p): p is Project => !!p);
  const others = all.filter((p) => p.id !== project.id && !refs.includes(p.id));
  const save = (next: string[], done: string) =>
    update.mutate(
      { id: project.id, input: { references: next } },
      {
        onSuccess: () => toast.success(done),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  return (
    <>
      <Note>
        Agents may read these, never change them.{' '}
        <LearnMore page="setting-up-projects#reference-projects" />
      </Note>
      <ul className="divide-y rounded-md border">
        {reading.length === 0 && (
          <li className="px-3 py-2 text-xs text-muted-foreground">None yet.</li>
        )}
        {reading.map((p) => (
          <li key={p.id} className="flex items-center gap-2 px-3 py-2">
            <BookOpen className="size-3.5 shrink-0 text-primary" />
            <Link
              to={`/projects/${p.id}`}
              className="min-w-0 flex-1 truncate text-xs font-medium hover:underline"
            >
              {p.name}
            </Link>
            <span className="text-[11px] text-muted-foreground">read only</span>
            {isOwner && (
              <button
                type="button"
                aria-label={`Stop reading ${p.name}`}
                disabled={update.isPending}
                onClick={() =>
                  save(
                    refs.filter((id) => id !== p.id),
                    `Agents no longer read ${p.name}`,
                  )
                }
                className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {isOwner && refs.length < MAX_REFERENCES && (
        <>
          {others.length > 0 && (
            <>
              <Heading>Read another project</Heading>
              <div className="flex flex-wrap gap-1.5">
                {others.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={update.isPending}
                    onClick={() => save([...refs, p.id], `Agents now read ${p.name}`)}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                  >
                    <Plus className="size-3.5" />
                    {p.name}
                  </button>
                ))}
              </div>
            </>
          )}
          <AddReference
            startOpen={false}
            onAdded={(p) => save([...refs, p.id], `Agents now read ${p.name}`)}
          />
        </>
      )}
    </>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <p className="text-xs font-medium text-muted-foreground">{children}</p>;
}

/** Saves a project change at once, with a short confirmation. */
function useSave(project: Project) {
  const update = useUpdateProject();
  const isOwner = useIsOwner();
  const save = (input: ProjectUpdateInput, done = 'Saved') =>
    update.mutate(
      { id: project.id, input },
      {
        onSuccess: () => toast.success(done),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  return { save, busy: update.isPending, canEdit: isOwner };
}

function ToggleRow({
  label,
  detail,
  checked,
  disabled,
  onChange,
}: {
  label: ReactNode;
  detail?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label
      className={cn(
        'flex items-start gap-3 rounded-xl border p-3 transition-colors',
        disabled ? 'opacity-70' : 'cursor-pointer hover:bg-accent/30',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        {detail && <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>}
      </span>
      <Switch
        className="mt-0.5"
        checked={checked}
        disabled={!!disabled}
        onCheckedChange={onChange}
      />
    </label>
  );
}

function BriefBody({ text }: { text: string }) {
  return (
    <>
      <Note>
        Made from the repo for every new commit: its folders, stack and commands. Agents start from
        it instead of exploring.
      </Note>
      {text ? (
        <pre className="max-h-[420px] overflow-auto rounded-lg border bg-background/60 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground">
          {text.replace(/^## Project map\n[^\n]*\n\n/, '')}
        </pre>
      ) : (
        <Note>It appears once the repo can be read.</Note>
      )}
      <Note>To change it, change the repo (its README or scripts).</Note>
    </>
  );
}

function ClaudeMdBody({ found }: { found: boolean }) {
  return (
    <>
      <Note>
        {found
          ? 'Every agent reads the repo’s CLAUDE.md first.'
          : 'No CLAUDE.md yet. Add one to the repo with the project’s rules, and every agent follows it.'}
      </Note>
      <Note>It lives in the repo: change it there.</Note>
    </>
  );
}

function SkillsBody({
  project,
  map,
  onPickAgents,
}: {
  project: Project;
  map: ProjectMap;
  onPickAgents: () => void;
}) {
  const { save, busy, canEdit } = useSave(project);
  return (
    <>
      <ToggleRow
        label="Use the repo’s skills and sub-agents"
        detail="Agents load .claude/skills and .claude/agents from the repo while they work."
        checked={project.harness.enabled}
        disabled={!canEdit || busy}
        onChange={(enabled) =>
          save({ harness: { ...project.harness, enabled } }, enabled ? 'Turned on' : 'Turned off')
        }
      />
      <div className="space-y-1.5">
        <Heading>Skills in the repo</Heading>
        <Chips items={map.repo.skills} empty="None in .claude/skills" />
      </div>
      <div className="space-y-1.5">
        <Heading>Agents in the repo</Heading>
        <Chips items={map.repo.agents} empty="None in .claude/agents" />
      </div>
      <Button variant="outline" size="sm" onClick={onPickAgents} disabled={!canEdit}>
        <Bot className="size-3.5" />
        Use a repo agent for a role…
      </Button>
    </>
  );
}

function Chips({
  items,
  empty,
  onRemove,
}: {
  items: string[];
  empty: string;
  onRemove?: (item: string) => void;
}) {
  if (!items.length) return <p className="text-xs text-muted-foreground">{empty}</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <span
          key={item}
          className={cn(
            'inline-flex max-w-full items-center gap-1 rounded-full border bg-muted/40 py-0.5 text-xs',
            onRemove ? 'pr-1 pl-2.5' : 'px-2.5',
          )}
        >
          <span className="truncate font-mono">{item}</span>
          {onRemove && (
            <button
              type="button"
              aria-label={`Remove ${item}`}
              onClick={() => onRemove(item)}
              className="flex size-4 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

const PLUGIN = /^[A-Za-z0-9._-]+(@[A-Za-z0-9._-]+)?$/;

function PluginsBody({ project }: { project: Project }) {
  const { save, busy, canEdit } = useSave(project);
  const [name, setName] = useState('');
  const plugins = project.harness.plugins;
  const valid = PLUGIN.test(name.trim());
  const setPlugins = (next: string[], done: string) =>
    save({ harness: { ...project.harness, plugins: next } }, done);
  return (
    <>
      <Note>
        Claude Code plugins this project’s agents need. Only machines that have them installed run
        its work.
        {!project.harness.enabled && ' They apply once “Skills & repo agents” is on.'}
      </Note>
      <Chips
        items={plugins}
        empty="No plugins required."
        {...(canEdit && {
          onRemove: (p: string) =>
            setPlugins(
              plugins.filter((x) => x !== p),
              `Removed ${p}`,
            ),
        })}
      />
      {canEdit && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid || plugins.includes(name.trim())) return;
            setPlugins([...plugins, name.trim()], `Added ${name.trim()}`);
            setName('');
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="name or name@marketplace"
            aria-label="Plugin"
            className="h-8 font-mono text-xs"
          />
          <Button size="sm" type="submit" disabled={!valid || busy}>
            Add
          </Button>
        </form>
      )}
    </>
  );
}

function McpBody({ project, map }: { project: Project; map: ProjectMap }) {
  const { save, busy, canEdit } = useSave(project);
  const [flowId, setFlowId] = useState(project.flowProjectId ?? '');
  const approved = project.harness.mcpServers;
  const toggle = (name: string, on: boolean) =>
    save(
      {
        harness: {
          ...project.harness,
          mcpServers: on ? [...approved, name] : approved.filter((n) => n !== name),
        },
      },
      on ? `${name} approved` : `${name} turned off`,
    );
  return (
    <>
      <Note>
        MCP servers from the repo’s .mcp.json start only when you approve them here, and only while
        “Skills & repo agents” is on.
      </Note>
      {map.repo.mcpServers.length === 0 ? (
        <p className="text-xs text-muted-foreground">The repo’s .mcp.json lists no servers.</p>
      ) : (
        map.repo.mcpServers.map((name) => (
          <ToggleRow
            key={name}
            label={<span className="font-mono text-xs">{name}</span>}
            checked={approved.includes(name)}
            disabled={!canEdit || busy}
            onChange={(on) => toggle(name, on)}
          />
        ))
      )}
      <div className="space-y-1.5 border-t pt-4">
        <Heading>Flow project</Heading>
        <Note>
          {map.harness.flow
            ? 'Agents can read this Flow project’s tasks (through Worklyn, read-only).'
            : 'Link a Flow project so agents can read its tasks.'}
        </Note>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save({ flowProjectId: flowId.trim() || null }, 'Flow project saved');
          }}
        >
          <Input
            value={flowId}
            onChange={(e) => setFlowId(e.target.value.replace(/\D/g, ''))}
            placeholder="Numeric ID, like 2967688"
            inputMode="numeric"
            aria-label="Flow project ID"
            disabled={!canEdit}
            className="h-8 font-mono text-xs"
          />
          <Button
            size="sm"
            type="submit"
            disabled={!canEdit || busy || flowId === (project.flowProjectId ?? '')}
          >
            Save
          </Button>
        </form>
      </div>
    </>
  );
}

/** The project's commands (D144): what worklyn.json says, and what an owner approved. */
function ScriptsBody({ project, map }: { project: Project; map: ProjectMap }) {
  const { save, busy, canEdit } = useSave(project);
  const file = map.repo.scripts;
  const approved = project.scripts;
  const changed = !!approved && !!file && !sameScripts(approved, file);
  const rows = (s: ProjectScripts) =>
    (
      [
        ['Set up', s.setup, 'Runs once in a new checkout, and when dependencies change'],
        ['Test', s.test, 'Worklyn runs it after an agent’s work; a failure goes back to the agent'],
        ['Run', s.dev, s.previewUrl ? `Opens at ${s.previewUrl}` : 'For Try it'],
      ] as const
    ).filter(([, cmd]) => cmd);
  const list = (s: ProjectScripts) => (
    <dl className="space-y-2">
      {rows(s).map(([label, cmd, hint]) => (
        <div key={label}>
          <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
          <dd className="font-mono text-xs [overflow-wrap:anywhere]">{cmd}</dd>
          <dd className="text-[11px] text-muted-foreground">{hint}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <>
      <Note>
        {file
          ? 'From worklyn.json in the repository. These run on teammates’ machines, so they only run once an owner approves them, exactly as shown; if the file changes, approve again.'
          : 'Worklyn runs the tests itself after each agent’s work, without AI. They run on teammates’ machines, so an owner sets them.'}
      </Note>
      {map.repo.scriptsError && <p className="text-xs text-destructive">{map.repo.scriptsError}</p>}
      {approved && (file || !canEdit) && (
        <div className="space-y-2">
          <div className="text-xs font-semibold">Approved{changed ? ' (still in use)' : ''}</div>
          {list(approved)}
        </div>
      )}
      {file && (!approved || changed) && (
        <div className="space-y-2">
          <div className="text-xs font-semibold">
            {changed ? 'worklyn.json now says' : 'In worklyn.json'}
          </div>
          {list(file)}
          {canEdit ? (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => save({ scripts: file }, 'Commands approved')}
            >
              {changed ? 'Approve the new commands' : 'Approve these commands'}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">A workspace owner approves them.</p>
          )}
        </div>
      )}
      {!file && canEdit && (
        <OwnCommands
          key={JSON.stringify(approved)}
          from={approved ?? map.repo.suggested}
          approved={approved}
          busy={busy}
          onSave={(scripts) => save({ scripts }, 'Commands approved')}
        />
      )}
      {!file && !canEdit && !approved && (
        <p className="text-xs text-muted-foreground">Not set yet. A workspace owner sets them.</p>
      )}
      {approved && canEdit && (
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive"
          disabled={busy}
          onClick={() => save({ scripts: null }, 'Commands turned off')}
        >
          Turn off
        </Button>
      )}
    </>
  );
}

/** The setup and test command without a worklyn.json (D262), filled in with what Worklyn found. */
function OwnCommands({
  from,
  approved,
  busy,
  onSave,
}: {
  from: ProjectScripts | null;
  approved: ProjectScripts | null;
  busy: boolean;
  onSave: (scripts: ProjectScripts) => void;
}) {
  const [setup, setSetup] = useState(from?.setup ?? '');
  const [test, setTest] = useState(from?.test ?? '');
  const next: ProjectScripts = {
    // What only a file could set before stays as it is.
    ...(approved?.dev && { dev: approved.dev }),
    ...(approved?.previewUrl && { previewUrl: approved.previewUrl }),
    ...(setup.trim() && { setup: setup.trim() }),
    ...(test.trim() && { test: test.trim() }),
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(next);
      }}
    >
      {!approved && from && (
        <p className="text-xs text-muted-foreground">Found in the project’s files. Check them.</p>
      )}
      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Set up</span>
        <Input
          value={setup}
          onChange={(e) => setSetup(e.target.value)}
          placeholder="Optional"
          className="h-8 font-mono text-xs md:text-xs"
        />
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Test</span>
        <Input
          value={test}
          onChange={(e) => setTest(e.target.value)}
          placeholder="npm test"
          className="h-8 font-mono text-xs md:text-xs"
        />
      </label>
      <Button
        size="sm"
        type="submit"
        disabled={busy || (!next.setup && !next.test) || sameScripts(approved, next)}
      >
        {approved ? 'Save' : 'Approve these commands'}
      </Button>
    </form>
  );
}

/** A project's secrets (D147): names for everyone; owners add, replace and remove values. */
export function SecretsBody({ project, suggest }: { project: Project; suggest?: string }) {
  const isOwner = useIsOwner();
  const secrets = useProjectSecrets(project.id);
  const set = useSetProjectSecret(project.id);
  const remove = useDeleteProjectSecret(project.id);
  const [name, setName] = useState(suggest ?? '');
  const [value, setValue] = useState('');
  const nameOk = /^[A-Z][A-Z0-9_]{1,63}$/.test(name);
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!nameOk || !value) return;
    set.mutate(
      { name, value },
      {
        onSuccess: () => {
          toast.success(`${name} saved`);
          setName('');
          setValue('');
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };
  return (
    <>
      <Note>
        Agents get these as environment variables on the machine doing the work. They are stored
        encrypted, never shown again, and hidden from the live log.
      </Note>
      <ul className="divide-y rounded-md border">
        {(secrets.data ?? []).length === 0 && (
          <li className="px-3 py-2 text-xs text-muted-foreground">No secrets yet.</li>
        )}
        {(secrets.data ?? []).map((s) => (
          <li key={s.name} className="flex items-center gap-2 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-xs">{s.name}</div>
              <div className="text-[11px] text-muted-foreground">
                {s.updatedBy ? `${s.updatedBy} · ` : ''}
                {new Date(s.updatedAt).toLocaleDateString()}
              </div>
            </div>
            {isOwner && (
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(s.name, {
                    onSuccess: () => toast.success(`${s.name} removed`),
                    onError: (err) => toast.error(errorMessage(err)),
                  })
                }
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      {isOwner ? (
        <form onSubmit={add} className="space-y-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))}
            placeholder="NAME, e.g. STRIPE_API_KEY"
            aria-label="Secret name"
            className="font-mono text-xs"
          />
          <Input
            type="password"
            autoComplete="off"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Value"
            aria-label="Secret value"
          />
          <Button size="sm" type="submit" disabled={!nameOk || !value || set.isPending}>
            Save secret
          </Button>
        </form>
      ) : (
        <p className="text-xs text-muted-foreground">A workspace owner adds and changes secrets.</p>
      )}
    </>
  );
}

function ConnectorsBody({ project }: { project: Project }) {
  const { save, busy, canEdit } = useSave(project);
  const connectors = useConnectors();
  const enabled = (connectors.data ?? []).filter((c) => c.enabled);
  const all = project.connectors === null;
  const chosen = new Set(project.connectors ?? enabled.map((c) => c.id));
  return (
    <>
      <Note>
        Services agents can use here. Read-only unless an owner allowed changes in Settings.
      </Note>
      {connectors.isPending ? (
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      ) : enabled.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No integrations are connected in this workspace yet. Connect one in Settings, then turn it
          on here.
        </p>
      ) : (
        <>
          <ToggleRow
            label="All of the workspace’s integrations"
            detail="New integrations are included too."
            checked={all}
            disabled={!canEdit || busy}
            onChange={(on) =>
              save(
                { connectors: on ? null : enabled.map((c) => c.id) },
                on ? 'All integrations' : 'Pick the integrations below',
              )
            }
          />
          {!all && (
            <div className="space-y-1">
              {enabled.map((c) => (
                <label
                  key={c.id}
                  className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent/40"
                >
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  {c.write && <span className="text-[11px] text-warning">Can change things</span>}
                  <Switch
                    checked={chosen.has(c.id)}
                    disabled={!canEdit || busy}
                    aria-label={c.name}
                    onCheckedChange={(on) =>
                      save(
                        {
                          connectors: on
                            ? [...chosen, c.id]
                            : [...chosen].filter((id) => id !== c.id),
                        },
                        on ? `${c.name} on for this project` : `${c.name} off for this project`,
                      )
                    }
                  />
                </label>
              ))}
            </div>
          )}
        </>
      )}
      <Link
        to="/settings/integrations"
        className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
      >
        Add or manage integrations in Settings
        <ArrowUpRight className="size-3" />
      </Link>
    </>
  );
}

const KINDS = Object.keys(MEMORY_KIND_LABELS) as MemoryKind[];

function MemoryBody({
  project,
  map,
  onOpenMemory,
}: {
  project: Project;
  map: ProjectMap;
  onOpenMemory: () => void;
}) {
  const memories = useMemories(project.id);
  const add = useAddMemory(project.id);
  const [kind, setKind] = useState<MemoryKind>('convention');
  const [text, setText] = useState('');
  const recent = (memories.data ?? []).filter((m) => m.status === 'active').slice(0, 5);
  return (
    <>
      <Note>Every agent reads it before it starts.</Note>
      <form
        className="space-y-2 rounded-xl border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim().length < 3) return;
          add.mutate(
            { kind, text: text.trim() },
            {
              onSuccess: () => {
                toast.success('Remembered');
                setText('');
              },
              onError: (err) => toast.error(errorMessage(err)),
            },
          );
        }}
      >
        <Heading>Add a note</Heading>
        <Pick
          size="sm"
          value={kind}
          onChange={(v) => setKind(v as MemoryKind)}
          options={KINDS.map((k) => ({ value: k, label: MEMORY_KIND_LABELS[k] }))}
          aria-label="Kind of note"
          className="h-8 w-full"
        />
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          maxLength={1000}
          placeholder="e.g. Use pnpm, never npm"
          aria-label="Note"
          className="text-sm"
        />
        <Button size="sm" type="submit" disabled={text.trim().length < 3 || add.isPending}>
          {add.isPending ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Plus className="size-3.5" />
          )}
          Remember
        </Button>
      </form>
      {recent.length > 0 && (
        <div className="space-y-1.5">
          <Heading>Latest notes</Heading>
          <ul className="space-y-1.5">
            {recent.map((m) => (
              <li key={m.id} className="rounded-lg bg-muted/40 px-3 py-2 text-xs">
                <span className="text-muted-foreground">{MEMORY_KIND_LABELS[m.kind]} · </span>
                {m.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button variant="outline" size="sm" onClick={onOpenMemory}>
        {map.memory.suggested ? `Review ${map.memory.suggested} suggested` : 'Open all notes'}
        <ArrowUpRight className="size-3.5" />
      </Button>
    </>
  );
}

function ProjectBody({ project }: { project: Project }) {
  const { save, busy, canEdit } = useSave(project);
  const [name, setName] = useState(project.name);
  const [branch, setBranch] = useState(project.defaultBranch);
  const dirty = name.trim() !== project.name || branch.trim() !== project.defaultBranch;
  return (
    <>
      <div className="space-y-1.5">
        <Heading>Default AI</Heading>
        <AiPicker
          value={project.ai}
          onChange={(ai) => save({ ai }, `This project now uses ${aiLabel(ai)}`)}
          title="AI for this project"
          automatic="The workspace's AI"
          variant="field"
          disabled={!canEdit || busy}
          className="w-full"
        />
        <Note>Used unless a task or its agent picks another AI.</Note>
      </div>
      <div className="space-y-1.5">
        <Heading>Push finished goals</Heading>
        <Pick
          value={project.pushPolicy}
          onChange={(v) => save({ pushPolicy: v as Project['pushPolicy'] })}
          options={[
            { value: 'ask', label: 'Ask each time' },
            { value: 'auto', label: 'Push automatically' },
            { value: 'never', label: 'Never push' },
          ]}
          disabled={!canEdit || busy}
          aria-label="Push policy"
          className="w-full"
        />
      </div>
      <form
        className="space-y-3 border-t pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          save({ name: name.trim(), defaultBranch: branch.trim() });
        }}
      >
        <div className="space-y-1.5">
          <Heading>Name</Heading>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            disabled={!canEdit}
            aria-label="Project name"
          />
        </div>
        <div className="space-y-1.5">
          <Heading>Main branch</Heading>
          <Input
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            disabled={!canEdit}
            aria-label="Main branch"
            className="font-mono text-xs"
          />
        </div>
        {canEdit && (
          <Button size="sm" type="submit" disabled={!dirty || !name.trim() || busy}>
            Save
          </Button>
        )}
      </form>
    </>
  );
}

function RoleBody({
  role,
  imported,
  onPickAgents,
}: {
  role: AgentRole;
  imported: string | null;
  onPickAgents: () => void;
}) {
  const isOwner = useIsOwner();
  return (
    <>
      <Note>
        {imported
          ? `In this project, the ${AGENT_ROLE_LABELS[role]} also follows “${imported}” from the repo’s .claude/agents.`
          : `In this project, the ${AGENT_ROLE_LABELS[role]} works as set up on the Agents page.`}
      </Note>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={onPickAgents} disabled={!isOwner}>
          <Bot className="size-3.5" />
          {imported ? 'Change repo agent…' : 'Use a repo agent…'}
        </Button>
        <Button variant="ghost" size="sm" asChild>
          <Link to="/agents">
            Agents page
            <ArrowUpRight className="size-3.5" />
          </Link>
        </Button>
      </div>
    </>
  );
}

function MachinesBody({ project }: { project: Project }) {
  const { save, busy, canEdit } = useSave(project);
  const workers = useWorkers();
  const list = workers.data ?? [];
  const any = project.workers === null;
  const chosen = new Set(project.workers ?? list.map((w) => w.id));
  return (
    <>
      <ToggleRow
        label="Any machine"
        detail="Work goes to whichever machine is free and has the right AI."
        checked={any}
        disabled={!canEdit || busy}
        onChange={(on) =>
          save(
            { workers: on ? null : list.map((w) => w.id) },
            on ? 'Any machine runs this project' : 'Pick the machines below',
          )
        }
      />
      {!any && (
        <div className="space-y-1">
          {list.map((w) => (
            <label
              key={w.id}
              className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent/40"
            >
              <span
                aria-hidden
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  w.online ? 'bg-success' : 'bg-muted-foreground/40',
                )}
              />
              <span className="min-w-0 flex-1 truncate">{w.name}</span>
              <span className="text-[11px] text-muted-foreground">
                {w.online ? 'Online' : 'Offline'}
              </span>
              <Switch
                checked={chosen.has(w.id)}
                disabled={!canEdit || busy}
                aria-label={w.name}
                onCheckedChange={(on) =>
                  save(
                    {
                      workers: on ? [...chosen, w.id] : [...chosen].filter((id) => id !== w.id),
                    },
                    on ? `${w.name} runs this project` : `${w.name} no longer runs this project`,
                  )
                }
              />
            </label>
          ))}
          {chosen.size === 0 && (
            <p className="px-2 text-xs text-warning">
              No machine is picked, so this project’s work waits.
            </p>
          )}
        </div>
      )}
      <Link
        to="/workers"
        className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
      >
        Add or manage machines
        <ArrowUpRight className="size-3" />
      </Link>
    </>
  );
}
