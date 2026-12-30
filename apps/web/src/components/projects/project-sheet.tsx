import { useQueryClient } from '@tanstack/react-query';
import { adoptOwnLogo } from '@/lib/logo';
import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ChevronDown,
  FolderGit2,
  FolderOpen,
  Globe,
  Layers,
  Loader2,
  type LucideIcon,
  FolderPlus,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import type { ProjectInput, ProjectSetupResult, RepoInspection } from '@worklyn/shared';
import { toast } from 'sonner';
import { projectInputSchema, type Project, type PushPolicy } from '@worklyn/shared';
import { Field } from '@/components/forms/field';
import { FolderPicker } from '@/components/projects/folder-picker';
import {
  AgentSetupFields,
  emptySetup,
  SetupSummary,
  setupIsEmpty,
  setupProblem,
  toSetupInput,
  type SetupDraft,
} from '@/components/projects/agent-setup-fields';
import { SubmitButton } from '@/components/forms/submit-button';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import {
  useCreateProject,
  useFlowSettings,
  useInspectRepo,
  useProjects,
  useSetupProject,
  useStudyProject,
  useStartProject,
  useUpdateProject,
} from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Checkbox } from '@/components/ui/checkbox';

const PUSH_OPTIONS: { value: PushPolicy; label: string; description: string }[] = [
  { value: 'never', label: 'Never', description: 'Merge locally; you push yourself.' },
  { value: 'ask', label: 'Ask', description: 'Ask before every push.' },
  { value: 'auto', label: 'Auto', description: 'Push after you approve a merge.' },
];

interface FormValues {
  name: string;
  description: string;
  repoUrl: string;
  defaultBranch: string;
  pushPolicy: PushPolicy;
  flowProjectId: string;
  harnessEnabled: boolean;
  /** Comma-separated MCP server names. */
  mcpServers: string;
  /** Comma-separated plugin names. */
  plugins: string;
}

type Source = 'fresh' | 'git' | 'folder';

const SOURCES: { value: Source; label: string; description: string; icon: LucideIcon }[] = [
  {
    value: 'fresh',
    label: 'Start fresh',
    description: 'A new repository. Describe it, and agents start building.',
    icon: FolderPlus,
  },
  {
    value: 'git',
    label: 'Git repository',
    description: 'GitHub, GitLab, Bitbucket or your own server.',
    icon: Globe,
  },
  {
    value: 'folder',
    label: 'Folder on this PC',
    description: 'On the computer that runs Worklyn, in git or not.',
    icon: FolderGit2,
  },
];

/**
 * What Worklyn will do with a local folder (D182), said before anything happens: start
 * tracking it with git, make its first commit, or use the bigger repository around it.
 */
function FolderNotes({ found }: { found: RepoInspection }) {
  if (!found.local) return null;
  const note = (text: string) => <span className="text-foreground/80">{text}</span>;
  if (found.git === 'none') {
    return note(
      'Not in git yet. Worklyn adds a hidden .git folder, a .gitignore if there is none, and a first commit. Your files stay as they are; your edits are committed before each piece of work.',
    );
  }
  if (found.git === 'no-commits') {
    return note('No commits yet: Worklyn makes the first one with what is there.');
  }
  return (
    <>
      {found.insideRepo &&
        note(`Inside the repository at ${found.insideRepo}: all of it becomes the project.`)}
      {found.uncommitted > 0 &&
        note(
          `${found.uncommitted} ${found.uncommitted === 1 ? 'file has' : 'files have'} changes that aren't committed. Agents start from your last commit, so commit what they should see.`,
        )}
    </>
  );
}

/** A folder path rather than a URL: C:\x, C:/x, \\server\share, /home/x or file://. */
const looksLocal = (v: string) => /^([A-Za-z]:[\\/]|\\\\|\/|file:\/\/)/.test(v.trim());

/** "Customer portal" → "customer-portal": a folder name for a new repository. */
const slug = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .slice(0, 60);

const EMPTY: FormValues = {
  name: '',
  description: '',
  repoUrl: '',
  defaultBranch: 'main',
  pushPolicy: 'ask',
  flowProjectId: '',
  harnessEnabled: false,
  mcpServers: '',
  plugins: '',
};

const fromProject = (p: Project): FormValues => ({
  name: p.name,
  description: p.description,
  repoUrl: p.repoUrl,
  defaultBranch: p.defaultBranch,
  pushPolicy: p.pushPolicy,
  flowProjectId: p.flowProjectId ?? '',
  harnessEnabled: p.harness.enabled,
  mcpServers: p.harness.mcpServers.join(', '),
  plugins: p.harness.plugins.join(', '),
});

interface ProjectSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this project; create a new one when omitted. */
  project?: Project | null;
}

export function ProjectSheet({ open, onOpenChange, project }: ProjectSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent panel="projectPanel" className="flex w-full flex-col gap-0 sm:max-w-xl">
        {/* SheetContent unmounts when closed, so the form starts fresh on every open. */}
        {project ? (
          <ProjectForm project={project} onClose={() => onOpenChange(false)} />
        ) : (
          <NewProjectFlow onClose={() => onOpenChange(false)} />
        )}
      </SheetContent>
    </Sheet>
  );
}

/* ---------- New project: where the code is, its details, then agent setup (D162) ---------- */

type Step = 'source' | 'details' | 'agents';
const STEPS: { key: Step; label: string }[] = [
  { key: 'source', label: 'Start' },
  { key: 'details', label: 'Details' },
  { key: 'agents', label: 'Agents' },
];

interface FreshValues {
  name: string;
  description: string;
  parent: string;
  folder: string;
  /** The person typed a folder name: stop following the project name. */
  folderTouched: boolean;
  remoteUrl: string;
}

function NewProjectFlow({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const projects = useProjects();
  const start = useStartProject();
  const create = useCreateProject();
  const setupProject = useSetupProject();
  const [step, setStep] = useState<Step>('source');
  const [source, setSource] = useState<Source>('fresh');
  const [fresh, setFresh] = useState<FreshValues>({
    name: '',
    description: '',
    parent: '',
    folder: '',
    folderTouched: false,
    remoteUrl: '',
  });
  const [freshErrors, setFreshErrors] = useState<Record<string, string>>({});
  const [existing, setExisting] = useState<ProjectInput | null>(null);
  const [setup, setSetup] = useState<SetupDraft>(() => emptySetup('fresh'));
  /** An AI reads code that is moved in once, so it isn't a stranger (D248). */
  const [reading, setReading] = useState(true);
  const study = useStudyProject();
  const [browsing, setBrowsing] = useState(false);
  const [remoteOpen, setRemoteOpen] = useState(false);
  const mode = source === 'fresh' ? 'fresh' : 'existing';
  const pending = start.isPending || create.isPending || setupProject.isPending;
  const sep = fresh.parent.includes('\\') ? '\\' : '/';
  const target =
    fresh.parent && fresh.folder
      ? `${fresh.parent.replace(/[\\/]+$/, '')}${sep}${fresh.folder}`
      : '';

  const pickSource = (s: Source) => {
    setSource(s);
    setSetup(emptySetup(s === 'fresh' ? 'fresh' : 'existing'));
    setStep('details');
  };

  const freshNext = (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!fresh.name.trim()) errs.name = 'Required';
    if (!fresh.parent.trim()) errs.parent = 'Pick where the new repository goes';
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(fresh.folder)) {
      errs.folder = 'Letters, numbers, dot, dash or underscore';
    }
    setFreshErrors(errs);
    if (Object.keys(errs).length === 0) setStep('agents');
  };

  const qc = useQueryClient();
  const done = (r: ProjectSetupResult) => {
    const first = r.tasks[0];
    // Its own logo, when its files have one (D249); it can be changed any time.
    if (source !== 'fresh') {
      void adoptOwnLogo(r.project.id).then(
        () => qc.invalidateQueries({ queryKey: ['project-logos'] }),
        () => undefined,
      );
    }
    toast.success(`Project "${r.project.name}" is ready`, {
      description: first
        ? `${r.tasks.length === 1 ? 'Its task has' : `${r.tasks.length} tasks have`} started: ${first.title}`
        : r.files.length
          ? `${r.files.length} files in its first commit.`
          : undefined,
      ...(first && {
        action: { label: 'Open', onClick: () => void navigate(`/tasks/${first.id}`) },
      }),
    });
    onClose();
    void navigate(`/projects/${r.project.id}`);
  };
  const failed = (err: unknown) => {
    const fields = serverFieldErrors(err);
    if (fields.name || fields.parent || fields.folder || fields.remoteUrl) {
      setFreshErrors(fields);
      setStep('details');
    }
    toast.error(errorMessage(err));
  };

  const finish = () => {
    const problem = setupProblem(setup);
    if (problem) return toast.error(problem);
    if (source === 'fresh') {
      start.mutate(
        {
          name: fresh.name.trim(),
          description: fresh.description.trim(),
          parent: fresh.parent.trim(),
          folder: fresh.folder,
          remoteUrl: fresh.remoteUrl.trim() || null,
          setup: toSetupInput(setup),
        },
        { onSuccess: done, onError: failed },
      );
      return;
    }
    if (!existing) return setStep('details');
    create.mutate(existing, {
      onSuccess: (project) => {
        if (reading) {
          study.mutate(project.id, {
            onError: (err) =>
              toast.error(`The AI could not start reading it: ${errorMessage(err)}`),
          });
        }
        if (setupIsEmpty(setup)) return done({ project, tasks: [], files: [] });
        setupProject.mutate(
          { id: project.id, setup: toSetupInput(setup) },
          {
            onSuccess: done,
            // The project exists: say so, and let the person set it up from its page.
            onError: (err) => {
              toast.error(`Project created, but its setup failed: ${errorMessage(err)}`);
              onClose();
              void navigate(`/projects/${project.id}`);
            },
          },
        );
      },
      onError: (err) => {
        toast.error(errorMessage(err));
        setStep('details');
      },
    });
  };

  const index = STEPS.findIndex((s) => s.key === step);

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>New project</SheetTitle>
        <SheetDescription>Start fresh, or bring code you have.</SheetDescription>
        <ol className="mt-2 flex items-center gap-2 text-xs" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s.key} className="flex items-center gap-2">
              <span
                className={cn(
                  'grid size-5 place-items-center rounded-full border text-[11px]',
                  i < index && 'border-primary/40 bg-primary/15 text-primary',
                  i === index && 'border-primary bg-primary text-primary-foreground',
                  i > index && 'text-muted-foreground',
                )}
              >
                {i + 1}
              </span>
              <span className={i === index ? 'font-medium' : 'text-muted-foreground'}>
                {s.label}
              </span>
              {i < STEPS.length - 1 && <span className="h-px w-6 bg-border" />}
            </li>
          ))}
        </ol>
      </SheetHeader>

      {step === 'source' && (
        <div className="panel-body flex flex-1 flex-col gap-3 overflow-y-auto p-4 *:shrink-0">
          {SOURCES.map(({ value, label, description, icon: Icon }) => (
            <button
              key={value}
              type="button"
              onClick={() => pickSource(value)}
              className="group flex items-start gap-4 rounded-xl border p-4 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border bg-muted/40 text-foreground/80 transition-colors group-hover:border-primary/30 group-hover:text-primary">
                <Icon className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{label}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {step === 'details' && source === 'fresh' && (
        <form onSubmit={freshNext} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="panel-body flex flex-1 flex-col gap-5 overflow-y-auto p-4 *:shrink-0">
            <Field id="name" label="Name" error={freshErrors.name}>
              <Input
                id="name"
                autoFocus
                value={fresh.name}
                placeholder="Customer portal"
                aria-invalid={Boolean(freshErrors.name)}
                onChange={(e) =>
                  setFresh((f) => ({
                    ...f,
                    name: e.target.value,
                    folder: f.folderTouched ? f.folder : slug(e.target.value),
                  }))
                }
              />
            </Field>
            <Field id="description" label="What is it?">
              <Textarea
                id="description"
                rows={3}
                value={fresh.description}
                onChange={(e) => setFresh((f) => ({ ...f, description: e.target.value }))}
                placeholder="A web shop for our socks, with a product list, a cart and checkout."
              />
            </Field>
            <Field
              id="parent"
              label="Where"
              error={freshErrors.parent}
              info="A folder on the PC that runs Worklyn. The new repository goes inside it."
            >
              <div className="flex gap-2">
                <Input
                  id="parent"
                  value={fresh.parent}
                  onChange={(e) => setFresh((f) => ({ ...f, parent: e.target.value }))}
                  className="font-mono text-[13px]"
                  placeholder="C:\projects  or  /home/me/projects"
                  spellCheck={false}
                  aria-invalid={Boolean(freshErrors.parent)}
                />
                <Button type="button" variant="outline" onClick={() => setBrowsing(true)}>
                  <FolderOpen className="h-4 w-4" />
                  Browse…
                </Button>
              </div>
            </Field>
            <Field
              id="folder"
              label="Folder name"
              error={freshErrors.folder}
              hint={target ? <span className="font-mono">{target}</span> : undefined}
            >
              <Input
                id="folder"
                value={fresh.folder}
                onChange={(e) =>
                  setFresh((f) => ({ ...f, folder: e.target.value.trim(), folderTouched: true }))
                }
                className="font-mono text-[13px]"
                spellCheck={false}
                aria-invalid={Boolean(freshErrors.folder)}
              />
            </Field>
            <div>
              <button
                type="button"
                onClick={() => setRemoteOpen((o) => !o)}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              >
                <ChevronDown
                  className={cn('size-3.5 transition-transform', remoteOpen && 'rotate-180')}
                />
                Push it to a remote later (optional)
              </button>
              <AnimatePresence initial={false}>
                {remoteOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="pt-3">
                      <Field
                        id="remoteUrl"
                        label="Empty remote repository"
                        error={freshErrors.remoteUrl}
                        info="Create an empty repository on GitHub or GitLab and paste its URL. It becomes origin, and pull requests go there."
                      >
                        <Input
                          id="remoteUrl"
                          value={fresh.remoteUrl}
                          onChange={(e) => setFresh((f) => ({ ...f, remoteUrl: e.target.value }))}
                          className="font-mono text-[13px]"
                          placeholder="https://github.com/your-org/new-repo.git"
                          spellCheck={false}
                        />
                      </Field>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <FolderPicker
              open={browsing}
              onOpenChange={setBrowsing}
              initialPath={fresh.parent || null}
              choose="folder"
              onPick={(folder) => setFresh((f) => ({ ...f, parent: folder }))}
            />
          </div>
          <SheetFooter className="flex-row justify-between border-t">
            <Button type="button" variant="ghost" onClick={() => setStep('source')}>
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
            <Button type="submit">Next: agents</Button>
          </SheetFooter>
        </form>
      )}

      {step === 'details' && source !== 'fresh' && (
        <ProjectForm
          project={null}
          onClose={onClose}
          source={source}
          initial={existing}
          onBack={() => setStep('source')}
          onNext={(input) => {
            setExisting(input);
            setStep('agents');
          }}
        />
      )}

      {step === 'agents' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="panel-body flex flex-1 flex-col gap-4 overflow-y-auto pb-4 *:shrink-0">
            {source !== 'fresh' && (
              <label className="mx-4 mt-4 flex items-start gap-3 rounded-lg border p-3">
                <Checkbox
                  checked={reading}
                  onCheckedChange={(on) => setReading(on === true)}
                  className="mt-0.5"
                />
                <span>
                  <span className="block text-sm font-medium">
                    Let an AI read the project first
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    It writes down the screens, parts, words and rules, so drafts and agents fit
                    what you have. It uses your AI once, for a few minutes, and changes nothing.
                  </span>
                </span>
              </label>
            )}
            <AgentSetupFields
              mode={mode}
              value={setup}
              onChange={setSetup}
              projects={projects.data ?? []}
            />
            <SetupSummary
              mode={mode}
              value={setup}
              folder={target}
              projects={projects.data ?? []}
            />
          </div>
          <SheetFooter className="flex-row justify-between border-t">
            <Button type="button" variant="ghost" onClick={() => setStep('details')}>
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
            <Button type="button" onClick={finish} disabled={pending}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" />}
              {source === 'fresh'
                ? 'Create project'
                : setupIsEmpty(setup)
                  ? 'Create project'
                  : 'Create and set up'}
            </Button>
          </SheetFooter>
        </div>
      )}
    </>
  );
}

/* ---------- A project linked to existing code: edit, or the details step of New ---------- */

function ProjectForm({
  project,
  onClose,
  source: fixedSource,
  initial,
  onBack,
  onNext,
}: {
  project: Project | null;
  onClose: () => void;
  /** In the New project flow: where the code is, chosen in step 1. */
  source?: 'git' | 'folder';
  /** In the New project flow: what was typed before going back. */
  initial?: ProjectInput | null;
  onBack?: () => void;
  /** In the New project flow: hand the checked input on instead of saving. */
  onNext?: (input: ProjectInput) => void;
}) {
  const create = useCreateProject();
  const update = useUpdateProject();
  const flow = Boolean(onNext);
  const [values, setValues] = useState<FormValues>(() =>
    project
      ? fromProject(project)
      : initial
        ? {
            ...EMPTY,
            name: initial.name,
            description: initial.description ?? '',
            repoUrl: initial.repoUrl,
            defaultBranch: initial.defaultBranch ?? 'main',
            pushPolicy: initial.pushPolicy ?? 'ask',
            flowProjectId: initial.flowProjectId ?? '',
            harnessEnabled: initial.harness?.enabled ?? false,
            mcpServers: (initial.harness?.mcpServers ?? []).join(', '),
          }
        : EMPTY,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const isEdit = Boolean(project);
  const pending = create.isPending || update.isPending;
  const inspect = useInspectRepo();
  const [found, setFound] = useState<RepoInspection | null>(null);
  const [checkedUrl, setCheckedUrl] = useState(project?.repoUrl ?? '');
  const [more, setMore] = useState(isEdit);
  // Flow is one optional integration, linked later in Edit project, never asked for when a
  // project is created. There it shows once the workspace connects Flow, or while the project
  // is linked to it (so the link can still be changed or removed).
  const flowConnected = useFlowSettings().data?.configured ?? false;
  const showFlow = !flow && (flowConnected || Boolean(project?.flowProjectId));

  // Where the code lives (D79): a git URL, or a folder on the Worklyn PC.
  const [source, setSource] = useState<'git' | 'folder'>(
    () => fixedSource ?? (project?.local || looksLocal(project?.repoUrl ?? '') ? 'folder' : 'git'),
  );
  const [browsing, setBrowsing] = useState(false);

  /** The address whose answer the person has seen (D258); they may still go on with it. */
  const [seenUrl, setSeenUrl] = useState(project?.repoUrl ?? '');

  /** Detect the folder or remote once the address is filled in, and suggest its branch. */
  const detect = (value?: string) => {
    const url = (value ?? values.repoUrl).trim();
    if (!url || url === checkedUrl) return;
    setCheckedUrl(url);
    inspect.mutate(url, {
      onSuccess: (r) => {
        setFound(r);
        setSeenUrl(url);
        if (r.defaultBranch) setValues((v) => ({ ...v, defaultBranch: r.defaultBranch! }));
        setErrors((e) => ({ ...e, repoUrl: '' }));
      },
      onError: (err) => {
        setFound(null);
        const fields = serverFieldErrors(err);
        setErrors((e) => ({ ...e, repoUrl: fields.repoUrl ?? errorMessage(err) }));
      },
    });
  };

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    if (key === 'repoUrl') setFound(null);
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const url = values.repoUrl.trim();
    // Clicking the button right after typing: the address is checked before anything is made.
    if (source === 'git' && url && url !== seenUrl && validate(projectInputSchema, toInput()).ok) {
      setCheckedUrl(url);
      inspect.mutate(url, {
        onSuccess: (r) => {
          setFound(r);
          setSeenUrl(url);
          const branch = values.defaultBranch === 'main' ? r.defaultBranch : null;
          if (branch) setValues((v) => ({ ...v, defaultBranch: branch }));
          if (!r.problem) save({ ...toInput(), ...(branch && { defaultBranch: branch }) });
        },
        onError: (err) =>
          setErrors((all) => ({
            ...all,
            repoUrl: serverFieldErrors(err).repoUrl ?? errorMessage(err),
          })),
      });
      return;
    }
    save(toInput());
  };

  const toInput = () => {
    const { harnessEnabled, mcpServers, plugins, ...rest } = values;
    const list = (v: string) =>
      v
        .split(/[\s,]+/)
        .map((n) => n.trim())
        .filter(Boolean);
    return {
      ...rest,
      flowProjectId: values.flowProjectId.trim() || null,
      harness: {
        enabled: harnessEnabled,
        mcpServers: list(mcpServers),
        plugins: list(plugins),
      },
    };
  };

  const save = (input: ReturnType<typeof toInput>) => {
    const result = validate(projectInputSchema, input);
    if (!result.ok) return setErrors(result.errors);
    if (onNext) return onNext(input);

    const onError = (err: unknown) => {
      const fields = serverFieldErrors(err);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(errorMessage(err));
    };
    if (project) {
      update.mutate(
        { id: project.id, input },
        {
          onSuccess: () => {
            toast.success('Project updated');
            onClose();
          },
          onError,
        },
      );
    } else {
      create.mutate(input, {
        onSuccess: (p) => {
          toast.success(`Project "${p.name}" created`);
          onClose();
        },
        onError,
      });
    }
  };

  const harnessError = Object.entries(errors).find(
    ([k, v]) => k.startsWith('harness.mcpServers') && v,
  )?.[1];
  const pluginsError = Object.entries(errors).find(
    ([k, v]) => k.startsWith('harness.plugins') && v,
  )?.[1];

  const input = (key: Exclude<keyof FormValues, 'pushPolicy' | 'harnessEnabled'>) => ({
    id: key,
    value: values[key],
    'aria-invalid': Boolean(errors[key]),
    onChange: (e: { target: { value: string } }) => set(key, e.target.value),
  });

  return (
    <>
      {!flow && (
        <SheetHeader className="border-b">
          <SheetTitle>{isEdit ? 'Edit project' : 'New project'}</SheetTitle>
          <SheetDescription>One git repository your agents work in.</SheetDescription>
        </SheetHeader>
      )}

      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="panel-body flex flex-1 flex-col gap-5 overflow-y-auto p-4 *:shrink-0">
          <Field id="name" label="Name" error={errors.name}>
            <Input {...input('name')} placeholder="Customer portal" autoFocus />
          </Field>
          {!fixedSource && (
            <div className="flex flex-col gap-2">
              <span className="text-[13px] font-medium">Code from</span>
              <div
                role="radiogroup"
                aria-label="Code from"
                className="flex h-9 rounded-lg border p-0.5"
              >
                {(
                  [
                    { value: 'git', label: 'Git repository URL', icon: Globe },
                    { value: 'folder', label: 'Folder on this PC', icon: FolderGit2 },
                  ] as const
                ).map(({ value, label, icon: Icon }) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={source === value}
                    onClick={() => {
                      if (source === value) return;
                      setSource(value);
                      setFound(null);
                      set('repoUrl', '');
                      setCheckedUrl('');
                    }}
                    className={cn(
                      'relative flex flex-1 items-center justify-center rounded-md text-xs transition-colors',
                      source === value
                        ? 'text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {source === value && (
                      <motion.span
                        layoutId="repo-source"
                        className="absolute inset-0 rounded-md bg-accent"
                        transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                      />
                    )}
                    <span className="relative inline-flex items-center gap-1.5">
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <Field
            id="repoUrl"
            label={source === 'git' ? 'Repository URL' : 'Project folder'}
            error={errors.repoUrl}
            info={
              source === 'git'
                ? 'Workers clone it with their own git sign-in.'
                : 'Not in git yet? Worklyn sets that up.'
            }
            hint={
              inspect.isPending ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3 w-3 animate-spin" /> Checking…
                </span>
              ) : found?.problem ? (
                <span className="whitespace-pre-line text-amber-700 dark:text-warning">
                  {found.problem} You can go on, but agents can’t start until this works.
                </span>
              ) : found ? (
                <span className="flex flex-col gap-1">
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {found.local ? (
                      <FolderGit2 className="h-3 w-3" />
                    ) : (
                      <Globe className="h-3 w-3" />
                    )}
                    {found.local ? 'Local folder' : 'Remote repository'}
                    {found.defaultBranch && <> · branch {found.defaultBranch}</>}
                    {found.local &&
                      found.git === 'ready' &&
                      (found.upstreamUrl ? (
                        <> · pull requests go to {found.upstreamUrl}</>
                      ) : (
                        <> · no origin remote, so no pull requests</>
                      ))}
                  </span>
                  <FolderNotes found={found} />
                </span>
              ) : source === 'git' ? (
                'An https or ssh URL.'
              ) : (
                'A folder on the PC that runs Worklyn.'
              )
            }
          >
            <div className="flex gap-2">
              <Input
                {...input('repoUrl')}
                onBlur={() => detect()}
                className="font-mono text-[13px]"
                placeholder={
                  source === 'git'
                    ? 'https://github.com/your-org/your-repo.git'
                    : 'C:\\projects\\my-app  or  /home/me/projects/my-app'
                }
                spellCheck={false}
              />
              {source === 'folder' && (
                <Button type="button" variant="outline" onClick={() => setBrowsing(true)}>
                  <FolderOpen className="h-4 w-4" />
                  Browse…
                </Button>
              )}
            </div>
          </Field>
          <FolderPicker
            open={browsing}
            onOpenChange={setBrowsing}
            initialPath={found?.folder ?? null}
            onPick={(folder) => {
              set('repoUrl', folder);
              detect(folder);
            }}
          />
          <Field id="defaultBranch" label="Default branch" error={errors.defaultBranch}>
            <Input
              {...input('defaultBranch')}
              className="font-mono text-[13px]"
              spellCheck={false}
            />
          </Field>
          <Field id="description" label="Description" error={errors.description}>
            <Textarea
              {...input('description')}
              rows={3}
              placeholder="What is this project about?"
            />
          </Field>

          <div className="flex flex-col gap-3 rounded-xl border p-4">
            <div className="flex items-start gap-3">
              <Layers
                className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                strokeWidth={1.75}
              />
              <div className="min-w-0 flex-1">
                <span className="flex items-center gap-1 text-[13px] font-medium">
                  <span id="harness-label">Use this repo's agent harness</span>
                  <InfoTip about="the agent harness" docs="setting-up-projects#set-up-for-agents">
                    Its CLAUDE.md and project settings apply either way.
                  </InfoTip>
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Agents may run the skills and sub-agents in its <code>.claude/</code> folder.
                </span>
              </div>
              <Switch
                aria-labelledby="harness-label"
                className="mt-0.5"
                checked={values.harnessEnabled}
                onCheckedChange={(checked) => set('harnessEnabled', checked)}
              />
            </div>
            <AnimatePresence initial={false}>
              {values.harnessEnabled && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden"
                >
                  {!flow && (
                    <>
                      <Field
                        id="plugins"
                        label="Required plugins (optional)"
                        error={pluginsError}
                        hint="Only workers that have them take this project's tasks."
                        info="Claude Code plugins the agents need, e.g. my-plugin or my-plugin@my-marketplace."
                      >
                        <Input
                          {...input('plugins')}
                          className="font-mono text-[13px]"
                          placeholder="my-plugin"
                          spellCheck={false}
                        />
                      </Field>
                      <div className="h-4" />
                    </>
                  )}
                  <Field
                    id="mcpServers"
                    label="Approved MCP servers (optional)"
                    error={harnessError}
                    hint="Only these start, on the worker machines."
                    info="Names from .mcp.json on the default branch, with commas between."
                  >
                    <Input
                      {...input('mcpServers')}
                      className="font-mono text-[13px]"
                      placeholder="docs, jira"
                      spellCheck={false}
                    />
                  </Field>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {flow && (
            <button
              type="button"
              onClick={() => setMore((o) => !o)}
              className="inline-flex items-center gap-1 self-start text-xs text-muted-foreground hover:text-foreground"
            >
              <ChevronDown className={cn('size-3.5 transition-transform', more && 'rotate-180')} />
              {showFlow ? 'Pushing and Flow' : 'Pushing'}
            </button>
          )}
          <AnimatePresence initial={false}>
            {more && (
              <motion.div
                initial={flow ? { height: 0, opacity: 0 } : false}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="flex shrink-0 flex-col gap-5 overflow-hidden"
              >
                <div className="flex flex-col gap-2">
                  <span className="text-[13px] font-medium">Push to remote</span>
                  <div
                    role="radiogroup"
                    aria-label="Push policy"
                    className="grid grid-cols-3 gap-2"
                  >
                    {PUSH_OPTIONS.map((o) => {
                      const active = values.pushPolicy === o.value;
                      return (
                        <button
                          key={o.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => set('pushPolicy', o.value)}
                          className={cn(
                            'relative rounded-xl border p-3 text-left transition-colors',
                            active ? 'border-primary/50' : 'hover:bg-accent/50',
                          )}
                        >
                          {active && (
                            <motion.span
                              layoutId="push-policy"
                              className="absolute inset-0 rounded-xl bg-primary/10"
                              transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                            />
                          )}
                          <span className="relative block text-sm font-medium">{o.label}</span>
                          <span className="relative mt-0.5 block text-xs text-muted-foreground">
                            {o.description}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {showFlow && (
                  <Field
                    id="flowProjectId"
                    label="Flow project ID (optional)"
                    error={errors.flowProjectId}
                    info="Tasks sync to this Flow project."
                  >
                    <Input
                      {...input('flowProjectId')}
                      className="font-mono text-[13px]"
                      spellCheck={false}
                    />
                  </Field>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <SheetFooter className={cn('flex-row border-t', flow ? 'justify-between' : 'justify-end')}>
          {flow ? (
            <>
              <Button type="button" variant="ghost" onClick={onBack}>
                <ArrowLeft className="h-4 w-4" />
                Back
              </Button>
              <Button type="submit" disabled={inspect.isPending}>
                {found?.problem ? 'Go on anyway' : 'Next: agents'}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <SubmitButton pending={pending || inspect.isPending}>
                {isEdit ? 'Save changes' : found?.problem ? 'Create it anyway' : 'Create project'}
              </SubmitButton>
            </>
          )}
        </SheetFooter>
      </form>
    </>
  );
}
