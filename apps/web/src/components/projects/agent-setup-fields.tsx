import { projectOption } from '@/components/projects/project-mark';
import { useRef, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  FileText,
  Files,
  Layers,
  Loader2,
  Puzzle,
  Rocket,
  SquareSlash,
  Workflow,
  BookOpen,
  Library,
  Upload,
  X,
  type LucideIcon,
  BookMarked,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AGENT_ROLE_LABELS,
  BUILTIN_KICKOFF,
  MAX_REFERENCES,
  type AgentRole,
  type Project,
  type ProjectGuide,
  type ProjectSetupInput,
  type SetupDoc,
} from '@worklyn/shared';
import { AddReference } from '@/components/projects/add-reference';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Pick } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useProjectHarness, useWorkflows } from '@/lib/queries';
import { cn } from '@/lib/utils';

/*
 * Agent setup (D162): what a project gives its agents. The same fields start a new project
 * and set up an existing one later ("renew").
 */

type WorkRole = Exclude<AgentRole, 'manager'>;
const ROLES: WorkRole[] = ['backend', 'frontend', 'architect', 'qa'];
const DOC_MAX = 200_000;

export interface SetupDraft {
  guide: ProjectGuide;
  guideText: string;
  docs: SetupDoc[];
  /** '' = no harness copied. */
  harnessFrom: string;
  /** Comma or space separated. */
  plugins: string;
  /** A workflow to start with (D177), as a /command name; '' = a first task. */
  workflow: string;
  firstTask: string;
  firstRole: WorkRole;
  /** Reference projects (D163) the agents may read, read only. */
  references: string[];
  /** What the project has now, to tell whether they changed. */
  baseReferences: string[];
}

/** A new repository gets a starter guide; an existing one keeps its own unless asked. */
export const emptySetup = (mode: 'fresh' | 'existing', references: string[] = []): SetupDraft => ({
  guide: mode === 'fresh' ? 'write' : 'keep',
  guideText: '',
  docs: [],
  harnessFrom: '',
  plugins: '',
  workflow: '',
  firstTask: '',
  firstRole: 'backend',
  references,
  baseReferences: references,
});

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();
const referencesChanged = (d: SetupDraft) => !sameList(d.references, d.baseReferences);

const pluginList = (v: string) =>
  v
    .split(/[\s,]+/)
    .map((p) => p.trim())
    .filter(Boolean);

export function toSetupInput(d: SetupDraft): ProjectSetupInput {
  return {
    guide: d.guide,
    guideText: d.guide === 'mine' ? d.guideText : '',
    docs: d.docs,
    harnessFrom: d.harnessFrom || null,
    plugins: pluginList(d.plugins),
    workflow: d.workflow || null,
    firstTask: d.firstTask.trim(),
    firstRole: d.firstRole,
    references: referencesChanged(d) ? d.references : null,
  };
}

/** Nothing chosen for an existing project: there's nothing to set up. */
export const setupIsEmpty = (d: SetupDraft) =>
  d.guide === 'keep' &&
  d.docs.length === 0 &&
  !d.harnessFrom &&
  pluginList(d.plugins).length === 0 &&
  !d.firstTask.trim() &&
  !d.workflow &&
  !referencesChanged(d);

/** Why the draft can't be sent yet, if it can't. */
export function setupProblem(d: SetupDraft): string | null {
  if (d.guide === 'mine' && !d.guideText.trim()) return 'Paste or load your CLAUDE.md';
  if (d.guide === 'copy' && !d.harnessFrom) return 'Pick the project to copy CLAUDE.md from';
  return null;
}

const GUIDES: Record<'fresh' | 'existing', { value: ProjectGuide; label: string; hint: string }[]> =
  {
    fresh: [
      {
        value: 'write',
        label: 'Starter',
        hint: 'Written from the name, description and first task. It grows with the project.',
      },
      { value: 'mine', label: 'My own', hint: 'Use your own CLAUDE.md, as it is.' },
      {
        value: 'copy',
        label: 'Copy',
        hint: 'Start from the harness project’s CLAUDE.md (pick it under Harness).',
      },
    ],
    existing: [
      { value: 'keep', label: 'Keep', hint: 'Leave the repository’s CLAUDE.md as it is.' },
      {
        value: 'write',
        label: 'Write from the code',
        hint: 'An agent reads the code and writes it, or improves the one there.',
      },
      {
        value: 'mine',
        label: 'My own',
        hint: 'Use your own CLAUDE.md; an agent only fixes paths that don’t fit.',
      },
      {
        value: 'copy',
        label: 'Copy',
        hint: 'Start from the harness project’s, and an agent fits it to this repository.',
      },
    ],
  };

function Section({
  icon: Icon,
  title,
  description,
  info,
  docs,
  done,
  children,
}: {
  icon: LucideIcon;
  title: string;
  /** At most one short line; the rest goes in `info` (D198). */
  description?: ReactNode;
  info?: ReactNode;
  docs?: string;
  done: boolean;
  children: ReactNode;
}) {
  return (
    <section className="flex gap-3 border-b py-4 last:border-b-0">
      <span
        className={cn(
          'grid size-8 shrink-0 place-items-center rounded-lg border transition-colors',
          done
            ? 'border-primary/30 bg-primary/10 text-primary'
            : 'bg-muted/40 text-muted-foreground',
        )}
      >
        {done ? <Check className="size-4" /> : <Icon className="size-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <h3 className="text-sm font-medium">{title}</h3>
          {info && (
            <InfoTip about={title} {...(docs && { docs })}>
              {info}
            </InfoTip>
          )}
        </div>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        <div className="mt-3">{children}</div>
      </div>
    </section>
  );
}

/** Reads Markdown files the person picks, refusing ones that are too big. */
function useTextFiles(onFiles: (files: SetupDoc[]) => void) {
  const input = useRef<HTMLInputElement>(null);
  const open = () => input.current?.click();
  const element = (
    <input
      ref={input}
      type="file"
      accept=".md,.markdown,.txt,text/markdown,text/plain"
      multiple
      hidden
      onChange={async (e) => {
        const picked = [...(e.target.files ?? [])];
        e.target.value = '';
        const read: SetupDoc[] = [];
        for (const f of picked) {
          if (f.size > DOC_MAX) {
            toast.error(`${f.name} is over 200 KB`);
            continue;
          }
          read.push({ name: f.name, content: await f.text() });
        }
        if (read.length) onFiles(read);
      }}
    />
  );
  return { open, element };
}

/**
 * How the project starts (D177): like a terminal with a skill pack, pick a workflow (Worklyn's
 * guided kickoff, a skill of the project or its harness, or a plugin's) and it runs as a skill
 * session that asks its questions to click. Or none: a first task, planned first.
 */
function WorkflowSection({
  value,
  onChange,
  projectId,
  harnessFrom,
}: {
  value: string;
  onChange: (v: string) => void;
  projectId: string | null;
  harnessFrom: string | null;
}) {
  const options = useWorkflows({ projectId, harnessFrom });
  const list = options.data ?? [];
  const row = (key: string, icon: ReactNode, title: string, hint: string, tag?: string) => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={value === key}
      onClick={() => onChange(key)}
      className={cn(
        'flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors',
        value === key ? 'border-primary/40 bg-primary/10' : 'hover:bg-accent/50',
      )}
    >
      <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="text-xs font-medium">{title}</span>
          {tag && <span className="truncate text-[11px] text-muted-foreground">{tag}</span>}
        </span>
        <span className="line-clamp-2 text-[11px] text-muted-foreground">{hint}</span>
      </span>
    </button>
  );
  return (
    <Section
      icon={Workflow}
      title="Workflow"
      description="How the project starts."
      info="A guided kickoff, or a skill from this project, its harness or a plugin. It runs on its own branch and asks you its questions, with options to click."
      docs="setting-up-projects#start-with-a-workflow"
      done={!!value}
    >
      <div
        role="radiogroup"
        aria-label="Workflow"
        className="flex max-h-72 flex-col gap-1.5 overflow-y-auto pr-1"
      >
        {row(
          '',
          <Rocket className="size-3.5" />,
          'No workflow',
          'Just the first task below, planned first.',
        )}
        {options.isPending && (
          <span className="inline-flex items-center gap-1.5 px-1 py-1 text-xs text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> Finding workflows…
          </span>
        )}
        {list.map((c) =>
          c.source === 'builtin'
            ? row(
                c.command,
                <BookMarked className="size-3.5" />,
                'Guided kickoff',
                c.description,
                'built in',
              )
            : row(
                c.command,
                c.source === 'plugin' ? (
                  <Puzzle className="size-3.5" />
                ) : (
                  <SquareSlash className="size-3.5" />
                ),
                `/${c.command}`,
                c.description,
                c.plugin ?? 'project skill',
              ),
        )}
      </div>
    </Section>
  );
}

const kb = (s: string) => `${Math.max(1, Math.round(new Blob([s]).size / 1024))} KB`;

export function AgentSetupFields({
  mode,
  value,
  onChange,
  projects,
  selfId,
}: {
  mode: 'fresh' | 'existing';
  value: SetupDraft;
  onChange: (next: SetupDraft) => void;
  /** Projects the harness can come from. */
  projects: Project[];
  /** The project being set up, left out of the harness choices. */
  selfId?: string;
}) {
  const set = <K extends keyof SetupDraft>(k: K, v: SetupDraft[K]) =>
    onChange({ ...value, [k]: v });
  const guides = GUIDES[mode];
  const guideHint = guides.find((g) => g.value === value.guide)?.hint;
  const source = useProjectHarness(value.harnessFrom || null);
  const docs = useTextFiles((files) =>
    onChange({ ...value, docs: [...value.docs, ...files].slice(0, 20) }),
  );
  const guideFile = useTextFiles((files) =>
    onChange({ ...value, guide: 'mine', guideText: files[0]!.content }),
  );
  const others = projects.filter((p) => p.id !== selfId);
  const s = source.data;

  return (
    <div className="flex flex-col">
      <WorkflowSection
        value={value.workflow}
        onChange={(v) => set('workflow', v)}
        projectId={selfId ?? null}
        harnessFrom={value.harnessFrom || null}
      />

      <Section
        icon={FileText}
        title="Project guide"
        description={
          <>
            <code>CLAUDE.md</code>, which every agent reads first.
          </>
        }
        done={value.guide !== 'keep'}
      >
        <div role="radiogroup" aria-label="Project guide" className="flex flex-wrap gap-1.5">
          {guides.map((g) => (
            <button
              key={g.value}
              type="button"
              role="radio"
              aria-checked={value.guide === g.value}
              onClick={() => set('guide', g.value)}
              className={cn(
                'rounded-lg border px-3 py-1.5 text-xs transition-colors',
                value.guide === g.value
                  ? 'border-primary/40 bg-primary/10 text-foreground'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
              )}
            >
              {g.label}
            </button>
          ))}
        </div>
        {guideHint && <p className="mt-2 text-xs text-muted-foreground">{guideHint}</p>}
        <AnimatePresence initial={false}>
          {value.guide === 'mine' && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="flex flex-col gap-2 pt-3">
                <Textarea
                  value={value.guideText}
                  onChange={(e) => set('guideText', e.target.value)}
                  rows={6}
                  maxLength={100_000}
                  className="max-h-64 font-mono text-xs"
                  placeholder={'# My project\n\nHow we work, how to build and test it…'}
                  aria-label="Your CLAUDE.md"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={guideFile.open}
                >
                  <Upload className="h-3.5 w-3.5" />
                  Load from a file
                </Button>
                {guideFile.element}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </Section>

      <Section
        icon={Files}
        title="Docs for the agents"
        description={
          <>
            Specs and notes, saved in <code>docs/</code>.
          </>
        }
        done={value.docs.length > 0}
      >
        {value.docs.length > 0 && (
          <ul className="mb-2 flex flex-col divide-y rounded-lg border">
            {value.docs.map((d, i) => (
              <li key={`${d.name}-${i}`} className="flex items-center gap-2 px-3 py-1.5 text-xs">
                <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-mono">{d.name}</span>
                <span className="text-muted-foreground">{kb(d.content)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${d.name}`}
                  onClick={() =>
                    set(
                      'docs',
                      value.docs.filter((_, j) => j !== i),
                    )
                  }
                  className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={docs.open}
          disabled={value.docs.length >= 20}
        >
          <Upload className="h-3.5 w-3.5" />
          Add Markdown files
        </Button>
        {docs.element}
      </Section>

      <Section
        icon={Library}
        title="Reference projects"
        description="Agents may read these, never change them."
        info="Like an old system you are rebuilding, a sister app or shared code. Only Worklyn's server needs access to them."
        docs="setting-up-projects#reference-projects"
        done={value.references.length > 0}
      >
        {others.length > 0 && (
          <div role="group" aria-label="Reference projects" className="flex flex-wrap gap-1.5">
            {others.map((p) => {
              const on = value.references.includes(p.id);
              const full = !on && value.references.length >= MAX_REFERENCES;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={on}
                  disabled={full}
                  onClick={() =>
                    set(
                      'references',
                      on
                        ? value.references.filter((id) => id !== p.id)
                        : [...value.references, p.id],
                    )
                  }
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors disabled:opacity-40',
                    on
                      ? 'border-primary/40 bg-primary/10 text-foreground'
                      : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                  )}
                >
                  {on ? (
                    <Check className="size-3.5 text-primary" />
                  ) : (
                    <BookOpen className="size-3.5" />
                  )}
                  {p.name}
                </button>
              );
            })}
          </div>
        )}
        {/* Not in Worklyn yet: add it right here, and it's picked at once. */}
        {value.references.length < MAX_REFERENCES && (
          <AddReference
            startOpen={others.length === 0}
            onAdded={(p) => set('references', [...value.references, p.id])}
          />
        )}
      </Section>

      <Section
        icon={Layers}
        title="Harness"
        description="Copied from another project."
        info="Its agents, skills, commands, hooks and MCP servers. Keep a private harness in its own repository, add that as a project once, and copy it from there."
        docs="setting-up-projects#a-private-harness"
        done={!!value.harnessFrom}
      >
        <Pick
          value={value.harnessFrom}
          onChange={(v) => set('harnessFrom', v)}
          options={[{ value: '', label: 'None' }, ...others.map((p) => projectOption(p))]}
          aria-label="Copy the harness from"
          className="w-full sm:w-72"
        />
        {value.harnessFrom && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {source.isPending ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="size-3 animate-spin" /> Reading its harness…
              </span>
            ) : s?.error ? (
              <span className="text-destructive">Could not read it: {s.error}</span>
            ) : s ? (
              <>
                {[
                  s.guide && 'CLAUDE.md',
                  s.agents && `${s.agents} ${s.agents === 1 ? 'agent' : 'agents'}`,
                  s.skills && `${s.skills} ${s.skills === 1 ? 'skill' : 'skills'}`,
                  s.commands && `${s.commands} ${s.commands === 1 ? 'command' : 'commands'}`,
                  s.hooks && 'hooks',
                  s.mcpServers.length && `MCP: ${s.mcpServers.join(', ')}`,
                  s.plugins.length && `plugins: ${s.plugins.join(', ')}`,
                ]
                  .filter(Boolean)
                  .map((t) => (
                    <span key={String(t)} className="rounded-md border bg-muted/30 px-1.5 py-0.5">
                      {t}
                    </span>
                  ))}
                {!s.agents && !s.skills && !s.commands && !s.hooks && !s.mcpServers.length && (
                  <span>No harness in its repository yet.</span>
                )}
              </>
            ) : null}
          </div>
        )}
      </Section>

      <Section
        icon={Puzzle}
        title="Plugins"
        description="Only machines that have them take this project's work."
        info="Claude Code plugins the agents need."
        done={pluginList(value.plugins).length > 0}
      >
        <Input
          value={value.plugins}
          onChange={(e) => set('plugins', e.target.value)}
          placeholder="my-plugin, kit@my-marketplace"
          className="font-mono text-[13px]"
          spellCheck={false}
          aria-label="Plugins"
        />
      </Section>

      <Section
        icon={Rocket}
        title={value.workflow ? 'What to start with' : 'First task'}
        description={
          value.workflow
            ? 'Optional. What you want to build, and what you already know.'
            : 'Optional. You approve a plan before any code is written.'
        }
        done={!!value.firstTask.trim()}
      >
        <Textarea
          value={value.firstTask}
          onChange={(e) => set('firstTask', e.target.value)}
          rows={3}
          maxLength={8000}
          placeholder={
            mode === 'fresh'
              ? 'e.g. Set up a Vite + React app with a product list page and tests'
              : 'e.g. Add a health check endpoint and document it'
          }
          aria-label="First task"
        />
        <div
          className={cn(
            'mt-2 flex items-center gap-2 text-xs text-muted-foreground',
            value.workflow && 'hidden',
          )}
        >
          Done by
          <Pick
            size="sm"
            value={value.firstRole}
            onChange={(v) => set('firstRole', v as WorkRole)}
            options={ROLES.map((r) => ({ value: r, label: AGENT_ROLE_LABELS[r] }))}
            aria-label="Who does the first task"
            className="w-44"
          />
        </div>
      </Section>
    </div>
  );
}

/** What pressing the button will do, in plain words. */
export function SetupSummary({
  mode,
  value,
  folder,
  projects = [],
}: {
  mode: 'fresh' | 'existing';
  value: SetupDraft;
  folder?: string;
  /** To name the reference projects. */
  projects?: Project[];
}) {
  const plugins = pluginList(value.plugins);
  const files = value.docs.length + (value.harnessFrom ? 1 : 0) + (value.guide !== 'keep' ? 1 : 0);
  const lines: string[] =
    mode === 'fresh'
      ? [
          `A new git repository${folder ? ` in ${folder}` : ''}, with README, .gitignore and CLAUDE.md${
            value.docs.length
              ? `, ${value.docs.length} ${value.docs.length === 1 ? 'doc' : 'docs'}`
              : ''
          }${value.harnessFrom ? ' and the harness' : ''} in its first commit.`,
        ]
      : files > 0
        ? ['A setup task on its own branch. You review it before anything is merged.']
        : [];
  if (plugins.length) lines.push(`Agents need ${plugins.join(', ')}.`);
  if (referencesChanged(value)) {
    const names = value.references
      .map((id) => projects.find((p) => p.id === id)?.name)
      .filter(Boolean);
    lines.push(
      names.length
        ? `Agents can read ${names.join(', ')} (read only) from their next task.`
        : 'Agents stop reading other projects.',
    );
  }
  if (value.workflow) {
    lines.push(
      value.workflow === BUILTIN_KICKOFF
        ? 'A guided kickoff: an agent asks you questions in the task’s chat, then writes a product brief and CLAUDE.md for you to review.'
        : `It starts with /${value.workflow}, on its own branch, and asks you its questions in the task’s chat.`,
    );
  } else if (value.firstTask.trim()) lines.push('A first task, planned first.');
  if (!lines.length) return null;
  return (
    <div className="rounded-lg border bg-muted/30 p-3 text-xs">
      <p className="font-medium">What happens</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  );
}
