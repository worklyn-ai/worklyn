import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  AUTO_AI,
  BUILTIN_KICKOFF,
  type Project,
  type ProjectHarnessInfo,
  type ProjectSetup,
  type ProjectSetupResult,
  type SetupDoc,
} from '@worklyn/shared';
import { withRepoLock } from '@worklyn/worker';
import { gitProblem, HttpError } from '../http/errors.js';
import type { ServerRepos } from '../live/server-repos.js';
import { newBranch } from './branches.js';
import { audit, newId, type Scope } from './context.js';
import {
  assertNameFree,
  checkReferences,
  createProject,
  getProject,
  updateProject,
} from './projects.js';
import { warmReferences } from './references.js';
import { createTask } from './tasks.js';

/*
 * The project builder (D162). A project can start from nothing (Worklyn makes a new git
 * repository on its PC), from a git URL or from a folder, and any project can be set up for
 * agents, now or later ("renew"): a project guide (CLAUDE.md), the person's own docs, a
 * harness copied from another project (a private harness kept in its own repo), plugins, and
 * a first task. A new repository gets these files in its first commit. An existing one never
 * gets a silent commit: they go on a setup task's branch, an agent fits them to the repo,
 * and the person reviews it like any task.
 */

/** What a harness is made of, copied as is from the harness project. */
const HARNESS_DIRS = [
  '.claude/agents/',
  '.claude/skills/',
  '.claude/commands/',
  '.claude/hooks/',
  '.claude/output-styles/',
];
const HARNESS_FILES = ['.claude/settings.json', '.mcp.json'];
const GUIDE = 'CLAUDE.md';
const MAX_FILES = 400;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const IDENTITY = { name: 'Worklyn', email: 'worklyn@worklyn.local' };

export interface SetupFile {
  path: string;
  content: Buffer;
  /** Run as a program (a hook script). */
  executable?: boolean;
}

/* ---------- git, with stdin, env and raw output ---------- */

function run(
  cwd: string,
  args: string[],
  opts: { env?: Record<string, string>; input?: Buffer; timeoutMs?: number } = {},
): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('git', args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...opts.env },
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? 60_000);
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.on('error', (e) => (clearTimeout(timer), reject(e)));
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolvePromise(Buffer.concat(out));
      else
        reject(
          new Error(`git ${args[0]} failed: ${Buffer.concat(err).toString().trim().slice(0, 400)}`),
        );
    });
    child.stdin.end(opts.input ?? undefined);
  });
}
const text = async (cwd: string, args: string[]) => (await run(cwd, args)).toString('utf8');

/* ---------- Reading a project's repository ---------- */

interface Blob {
  path: string;
  mode: string;
  size: number;
}

/** Every file of the default branch, as the mirror last saw it. */
async function treeOf(
  repos: ServerRepos,
  project: Project,
): Promise<{ repo: string; ref: string; blobs: Blob[] }> {
  await repos.prepare(project, { maxAgeMs: 60_000 });
  const repo = repos.repoDir(project.id);
  const ref = `refs/remotes/origin/${project.defaultBranch}`;
  const listing = await text(repo, ['ls-tree', '-r', '-l', '--full-tree', ref]);
  const blobs = listing
    .split('\n')
    .map((line) => /^(\d+) blob \S+\s+(\d+)\t(.+)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ mode: m[1]!, size: Number(m[2]), path: m[3]! }));
  return { repo, ref, blobs };
}

const isHarness = (path: string) =>
  HARNESS_FILES.includes(path) || HARNESS_DIRS.some((d) => path.startsWith(d));

function jsonKeys(raw: string | null, pick: (j: Record<string, unknown>) => unknown): string[] {
  if (!raw) return [];
  try {
    const value = pick(JSON.parse(raw) as Record<string, unknown>);
    return value && typeof value === 'object' ? Object.keys(value) : [];
  } catch {
    return [];
  }
}

/** What a repository already has for agents (D162), shown on the project page. */
export async function detectHarness(
  repos: ServerRepos,
  scope: Scope,
  projectId: string,
): Promise<ProjectHarnessInfo> {
  const project = await getProject(scope, projectId);
  const empty: ProjectHarnessInfo = {
    guide: false,
    agents: 0,
    skills: 0,
    commands: 0,
    hooks: false,
    docs: 0,
    mcpServers: [],
    plugins: [],
    error: null,
  };
  try {
    const { repo, ref, blobs } = await treeOf(repos, project);
    const has = (p: string) => blobs.some((b) => b.path === p);
    const show = async (p: string) =>
      has(p) ? await text(repo, ['show', `${ref}:${p}`]).catch(() => null) : null;
    const settings = await show('.claude/settings.json');
    return {
      guide: has(GUIDE) || has('.claude/CLAUDE.md'),
      agents: blobs.filter((b) => /^\.claude\/agents\/.+\.md$/.test(b.path)).length,
      skills: blobs.filter((b) => /^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(b.path)).length,
      commands: blobs.filter((b) => /^\.claude\/commands\/.+\.md$/.test(b.path)).length,
      hooks:
        blobs.some((b) => b.path.startsWith('.claude/hooks/')) ||
        jsonKeys(settings, (j) => j.hooks).length > 0,
      docs: blobs.filter((b) => /^docs\/.+\.md$/i.test(b.path)).length,
      mcpServers: jsonKeys(await show('.mcp.json'), (j) => j.mcpServers),
      plugins: jsonKeys(settings, (j) => j.enabledPlugins),
      error: null,
    };
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    return { ...empty, error: gitProblem(error, 'member') ?? error.message };
  }
}

/** The harness of a project, to copy into another one; with its CLAUDE.md when asked. */
async function harnessOf(
  repos: ServerRepos,
  source: Project,
  withGuide: boolean,
): Promise<{ files: SetupFile[]; guide: Buffer | null; mcpServers: string[] }> {
  const { repo, ref, blobs } = await treeOf(repos, source);
  const picked = blobs.filter((b) => isHarness(b.path) && b.size <= MAX_FILE_BYTES);
  if (picked.length > MAX_FILES) {
    throw new HttpError(
      409,
      'too_big',
      `That project's harness has ${picked.length} files: at most ${MAX_FILES} can be copied`,
    );
  }
  let total = 0;
  const files: SetupFile[] = [];
  for (const b of picked) {
    total += b.size;
    if (total > MAX_TOTAL_BYTES) {
      throw new HttpError(409, 'too_big', "That project's harness is over 8 MB: too big to copy");
    }
    files.push({
      path: b.path,
      content: await run(repo, ['show', `${ref}:${b.path}`]),
      executable: b.mode === '100755',
    });
  }
  const mcp = files.find((f) => f.path === '.mcp.json');
  const guideBlob = withGuide ? blobs.find((b) => b.path === GUIDE) : undefined;
  return {
    files,
    guide: guideBlob ? await run(repo, ['show', `${ref}:${GUIDE}`]) : null,
    mcpServers: jsonKeys(mcp ? mcp.content.toString('utf8') : null, (j) => j.mcpServers),
  };
}

/* ---------- Building the files ---------- */

/** docs/<name>.md, unique, for each of the person's files. */
function docFiles(docs: SetupDoc[]): SetupFile[] {
  const used = new Set<string>();
  return docs.map((d) => {
    let name = d.name.trim().replace(/\s+/g, '-');
    if (!/\.(md|markdown|txt)$/i.test(name)) name = `${name}.md`;
    let path = `docs/${name}`;
    for (let n = 2; used.has(path.toLowerCase()); n += 1) {
      path = `docs/${name.replace(/(\.[^.]+)$/, `-${n}$1`)}`;
    }
    used.add(path.toLowerCase());
    return { path, content: Buffer.from(d.content, 'utf8') };
  });
}

/** A first CLAUDE.md for a brand-new repository: agents fill it in as the project grows. */
function starterGuide(name: string, description: string, firstTask: string, docs: SetupFile[]) {
  const lines = [
    `# ${name}`,
    '',
    description || 'A new project.',
    '',
    "## What we're building",
    '',
    firstTask || 'Not decided yet: the first task sets this out.',
    '',
    '## How to work here',
    '',
    '- Keep this file current: when you add a way to build, test or run the project, write it under Commands.',
    '- Put design notes and specs under docs/ and link them from Docs below.',
    '- Make small, reviewable changes, and say what changed and why in your summary.',
    '',
    '## Commands',
    '',
    '_None yet._',
  ];
  if (docs.length) {
    lines.push('', '## Docs', '', ...docs.map((d) => `- [${d.path}](${d.path})`));
  }
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}

const README = (name: string, description: string) =>
  Buffer.from(
    `# ${name}\n\n${description ? `${description}\n\n` : ''}Started with Worklyn. Agents read [CLAUDE.md](CLAUDE.md) before they work on it.\n`,
    'utf8',
  );

const GITIGNORE = Buffer.from(
  [
    'node_modules/',
    'dist/',
    'build/',
    'coverage/',
    '.venv/',
    '__pycache__/',
    '*.log',
    '.DS_Store',
    '.env',
    '.env.*',
    '!.env.example',
    '.claude/settings.local.json',
    '',
  ].join('\n'),
  'utf8',
);

/* ---------- Writing ---------- */

/**
 * One commit on a new branch of the project's mirror, on top of its default branch, made
 * without touching the mirror's checkout: a separate index, then commit-tree and update-ref.
 * Workers start a task from its branch when the mirror has it (D47), so the agent carries on
 * from these files.
 */
async function commitToBranch(
  repos: ServerRepos,
  project: Project,
  branch: string,
  files: SetupFile[],
  message: string,
): Promise<void> {
  await repos.prepare(project, { maxAgeMs: 60_000 });
  const repo = repos.repoDir(project.id);
  await withRepoLock(repo, async () => {
    const index = join(tmpdir(), `worklyn-index-${randomBytes(6).toString('hex')}`);
    const env = { GIT_INDEX_FILE: index };
    try {
      const base = `refs/remotes/origin/${project.defaultBranch}`;
      await run(repo, ['read-tree', base], { env });
      for (const f of files) {
        const blob = (await run(repo, ['hash-object', '-w', '--stdin'], { input: f.content }))
          .toString()
          .trim();
        await run(
          repo,
          [
            'update-index',
            '--add',
            '--cacheinfo',
            `${f.executable ? '100755' : '100644'},${blob},${f.path}`,
          ],
          { env },
        );
      }
      const tree = (await run(repo, ['write-tree'], { env })).toString().trim();
      const commit = (
        await run(repo, ['commit-tree', tree, '-p', base, '-m', message], {
          env: {
            GIT_AUTHOR_NAME: IDENTITY.name,
            GIT_AUTHOR_EMAIL: IDENTITY.email,
            GIT_COMMITTER_NAME: IDENTITY.name,
            GIT_COMMITTER_EMAIL: IDENTITY.email,
          },
        })
      )
        .toString()
        .trim();
      await run(repo, ['update-ref', `refs/heads/${branch}`, commit]);
    } finally {
      rmSync(index, { force: true });
    }
  });
}

/** A new git repository with these files in its first commit, on main. */
async function createRepository(folder: string, files: SetupFile[], remoteUrl: string | null) {
  mkdirSync(folder, { recursive: true });
  for (const f of files) {
    const target = resolve(folder, f.path);
    if (!target.startsWith(resolve(folder))) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, f.content);
  }
  await run(folder, ['init', '--quiet']);
  await run(folder, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  await run(folder, ['add', '-A']);
  for (const f of files.filter((x) => x.executable)) {
    await run(folder, ['update-index', '--chmod=+x', '--', f.path]).catch(() => undefined);
  }
  await run(folder, [
    '-c',
    `user.name=${IDENTITY.name}`,
    '-c',
    `user.email=${IDENTITY.email}`,
    'commit',
    '--quiet',
    '-m',
    'Start the project with Worklyn',
  ]);
  if (remoteUrl) await run(folder, ['remote', 'add', 'origin', remoteUrl]);
}

/* ---------- The two ways in ---------- */

function firstLine(t: string, max = 110): string {
  const line =
    t
      .split('\n')
      .find((l) => l.trim())
      ?.trim() ?? t.trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function setupInstructions(o: {
  files: SetupFile[];
  guide: ProjectSetup['guide'];
  source: Project | null;
  docs: SetupFile[];
}): string {
  const steps: string[] = [];
  if (o.guide === 'write') {
    steps.push(
      'Write CLAUDE.md at the repository root from the code: what the project is, how it is organised, how to build, test and run it (from its package files, scripts and CI config), and the conventions the code follows. Keep it short and factual: agents read it before every task. If a CLAUDE.md exists, improve it rather than starting over.',
    );
  } else if (o.guide === 'copy' && o.source) {
    steps.push(
      `CLAUDE.md was copied from the project "${o.source.name}" as a starting point. Rewrite the parts that describe that project so they describe this repository (purpose, structure, commands); keep its working rules.`,
    );
  } else if (o.guide === 'mine') {
    steps.push(
      "CLAUDE.md is the person's own: keep it. Only fix paths or commands that don't match this repository.",
    );
  }
  if (o.source) {
    steps.push(
      `The harness in .claude/ and .mcp.json was copied from "${o.source.name}". Check each agent, skill, command and hook against this repository: fix paths, commands and names that refer to the other project. Keep them all.`,
    );
  }
  if (o.docs.length) {
    steps.push(
      `The person's docs are in ${o.docs.map((d) => d.path).join(', ')}. Link each from CLAUDE.md under a "Docs" heading, with one line on what it is for. Don't change their content.`,
    );
  }
  const added = o.files.map((f) => `- ${f.path}`);
  return [
    'Set this repository up for AI agents (Worklyn project setup).',
    added.length
      ? `Already on this branch, added by Worklyn from the person's choices:\n${added.slice(0, 40).join('\n')}${added.length > 40 ? `\n- and ${added.length - 40} more` : ''}`
      : '',
    `Do this:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    "Don't change the application code. In your summary, list what you set up and anything the person should check.",
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function harnessSource(scope: Scope, setup: ProjectSetup, selfId: string | null) {
  if (!setup.harnessFrom) return null;
  if (setup.harnessFrom === selfId) {
    throw new HttpError(400, 'validation_error', 'Copy the harness from another project', [
      { path: 'harnessFrom', message: 'Pick another project' },
    ]);
  }
  return getProject(scope, setup.harnessFrom);
}

function checkSetup(setup: ProjectSetup) {
  if (setup.guide === 'mine' && !setup.guideText.trim()) {
    throw new HttpError(400, 'validation_error', 'Add your CLAUDE.md', [
      { path: 'guideText', message: 'Paste or upload your CLAUDE.md' },
    ]);
  }
  if (setup.guide === 'copy' && !setup.harnessFrom) {
    throw new HttpError(400, 'validation_error', 'Pick the project to copy CLAUDE.md from', [
      { path: 'harnessFrom', message: 'Pick a project' },
    ]);
  }
}

/** The plugin a workflow comes from ("kit" for "kit:plan-project"), if it is a plugin's skill. */
function workflowPlugin(workflow: string | null): string | null {
  if (!workflow || workflow === BUILTIN_KICKOFF) return null;
  const at = workflow.indexOf(':');
  return at > 0 ? workflow.slice(0, at) : null;
}

/**
 * Start with a workflow (D177): one skill session (D176) that runs the skill, or Worklyn's
 * kickoff, and asks its questions to click. Harness files still waiting on the setup task's
 * branch go on this task's branch too, so the skill is there when it runs; both branches add
 * the same files, so they merge cleanly.
 */
async function startWorkflow(
  repos: ServerRepos,
  scope: Scope,
  project: Project,
  setup: ProjectSetup,
  carry: SetupFile[],
): Promise<{ id: string; title: string }> {
  const command = setup.workflow!;
  const id = newId();
  const branch = await newBranch(scope.db, 'task', id, scope.actor.id);
  if (carry.length) {
    await commitToBranch(
      repos,
      project,
      branch,
      carry,
      'Harness files from Worklyn, for the first workflow',
    );
  }
  const task = await createTask(
    scope,
    {
      projectId: project.id,
      role: 'architect',
      title: command === BUILTIN_KICKOFF ? 'Guided kickoff' : `/${command}`,
      description: `/${command}${setup.firstTask ? ` ${setup.firstTask}` : ''}`,
    },
    { prepared: { id, branch } },
  );
  return { id: task.id, title: task.title };
}

/** The project's harness settings once a harness is copied in or plugins are added. */
function mergedHarness(
  current: Project['harness'],
  setup: ProjectSetup,
  source: Project | null,
  copiedServers: string[],
) {
  const plugin = workflowPlugin(setup.workflow);
  const plugins = [
    ...new Set([
      ...current.plugins,
      ...setup.plugins,
      ...(source?.harness.plugins ?? []),
      ...(plugin ? [plugin] : []),
    ]),
  ];
  // Only servers the harness project approved, and that its .mcp.json really defines.
  const approved = (source?.harness.mcpServers ?? []).filter((n) => copiedServers.includes(n));
  const mcpServers = [...new Set([...current.mcpServers, ...approved])];
  return {
    enabled:
      current.enabled ||
      !!source ||
      setup.plugins.length > 0 ||
      // A workflow's skills load with the harness (D177); the built-in kickoff needs none.
      (!!setup.workflow && setup.workflow !== BUILTIN_KICKOFF),
    plugins,
    mcpServers,
  };
}

/** Start a project from nothing (D162): a new repository on the Worklyn PC, set up. */
export async function startProject(
  repos: ServerRepos,
  scope: Scope,
  input: {
    name: string;
    description: string;
    parent: string;
    folder: string;
    remoteUrl: string | null;
    setup: ProjectSetup;
  },
): Promise<ProjectSetupResult> {
  const { setup } = input;
  checkSetup(setup);
  // Before any folder is made: a taken name would leave an orphan repository behind.
  await assertNameFree(scope, input.name);
  if (setup.references?.length) await checkReferences(scope, '', setup.references);
  const parent = input.parent.trim();
  if (!isAbsolute(parent) || !existsSync(parent) || !statSync(parent).isDirectory()) {
    throw new HttpError(400, 'validation_error', 'That folder does not exist on the Worklyn PC', [
      { path: 'parent', message: 'Folder not found on the PC that runs Worklyn' },
    ]);
  }
  const folder = join(parent, input.folder);
  if (existsSync(folder) && readdirSync(folder).length > 0) {
    throw new HttpError(409, 'validation_error', 'That folder already has files', [
      { path: 'folder', message: `${folder} is not empty: pick another name` },
    ]);
  }
  const source = await harnessSource(scope, setup, null);
  const harness = source
    ? await harnessOf(repos, source, setup.guide === 'copy')
    : { files: [], guide: null, mcpServers: [] };
  if (setup.guide === 'copy' && !harness.guide) {
    throw new HttpError(409, 'invalid_state', `"${source!.name}" has no CLAUDE.md to copy`);
  }
  const docs = docFiles(setup.docs);
  const guide =
    setup.guide === 'mine'
      ? Buffer.from(setup.guideText, 'utf8')
      : setup.guide === 'copy'
        ? harness.guide!
        : starterGuide(input.name, input.description, setup.firstTask, docs);
  const files: SetupFile[] = [
    { path: 'README.md', content: README(input.name, input.description) },
    { path: '.gitignore', content: GITIGNORE },
    { path: GUIDE, content: guide },
    ...docs,
    ...harness.files,
  ];
  await createRepository(folder, files, input.remoteUrl);

  const project = await createProject(scope, {
    name: input.name,
    description: input.description,
    repoUrl: folder,
    defaultBranch: 'main',
    pushPolicy: input.remoteUrl ? 'ask' : 'never',
    flowProjectId: null,
    harness: mergedHarness(
      { enabled: false, plugins: [], mcpServers: [] },
      setup,
      source,
      harness.mcpServers,
    ),
    ai: AUTO_AI,
    references: setup.references ?? [],
  });
  warmReferences(scope.db, repos, scope.orgId, project.references);
  const tasks: ProjectSetupResult['tasks'] = [];
  if (setup.workflow) {
    tasks.push(await startWorkflow(repos, scope, project, setup, []));
  } else if (setup.firstTask) {
    const task = await createTask(scope, {
      projectId: project.id,
      role: setup.firstRole,
      title: firstLine(setup.firstTask),
      description: `${setup.firstTask}\n\nThis is a new project: CLAUDE.md says what it is. As you add ways to build, test or run it, write them in CLAUDE.md under Commands.`,
      planFirst: true,
    });
    tasks.push({ id: task.id, title: task.title });
  }
  await audit(
    scope,
    'project.started',
    { type: 'project', id: project.id },
    { folder, files: files.length, harnessFrom: source?.name ?? null },
  );
  return { project, tasks, files: files.map((f) => f.path) };
}

/**
 * Set an existing project up for agents (D162). Plugins and approvals change its settings at
 * once; files go on a setup task's branch for an agent to fit to the repo and a person to
 * review; the first task is planned first.
 */
export async function setupProject(
  repos: ServerRepos,
  scope: Scope,
  projectId: string,
  setup: ProjectSetup,
): Promise<ProjectSetupResult> {
  checkSetup(setup);
  let project = await getProject(scope, projectId);
  const nothing =
    setup.guide === 'keep' &&
    !setup.docs.length &&
    !setup.harnessFrom &&
    !setup.plugins.length &&
    !setup.firstTask &&
    !setup.workflow &&
    (setup.references === null ||
      JSON.stringify(setup.references) === JSON.stringify(project.references));
  if (nothing) {
    throw new HttpError(400, 'validation_error', 'Choose something to set up');
  }
  const source = await harnessSource(scope, setup, project.id);
  const harness = source
    ? await harnessOf(repos, source, setup.guide === 'copy')
    : { files: [], guide: null, mcpServers: [] };
  if (setup.guide === 'copy' && !harness.guide) {
    throw new HttpError(409, 'invalid_state', `"${source!.name}" has no CLAUDE.md to copy`);
  }
  const docs = docFiles(setup.docs);
  const files: SetupFile[] = [
    ...(setup.guide === 'mine' ? [{ path: GUIDE, content: Buffer.from(setup.guideText) }] : []),
    ...(setup.guide === 'copy' ? [{ path: GUIDE, content: harness.guide! }] : []),
    ...docs,
    ...harness.files,
  ];

  const next = mergedHarness(project.harness, setup, source, harness.mcpServers);
  const references =
    setup.references !== null &&
    JSON.stringify(setup.references) !== JSON.stringify(project.references)
      ? setup.references
      : undefined;
  if (JSON.stringify(next) !== JSON.stringify(project.harness) || references) {
    project = await updateProject(scope, project.id, {
      harness: next,
      ...(references && { references }),
    });
    if (references) warmReferences(scope.db, repos, scope.orgId, references);
  }

  const tasks: ProjectSetupResult['tasks'] = [];
  if (files.length || setup.guide === 'write') {
    const id = newId();
    const branch = await newBranch(scope.db, 'task', id, scope.actor.id);
    if (files.length) {
      await commitToBranch(repos, project, branch, files, 'Project setup files from Worklyn');
    }
    const task = await createTask(
      scope,
      {
        projectId: project.id,
        role: 'architect',
        title: 'Set up the project for agents',
        description: setupInstructions({ files, guide: setup.guide, source, docs }),
      },
      { prepared: { id, branch } },
    );
    tasks.push({ id: task.id, title: task.title });
  }
  if (setup.workflow) {
    // A skill of the harness being copied in is only on the setup task's branch so far.
    const carry =
      setup.workflow !== BUILTIN_KICKOFF && !workflowPlugin(setup.workflow) ? harness.files : [];
    tasks.push(await startWorkflow(repos, scope, project, setup, carry));
  } else if (setup.firstTask) {
    const task = await createTask(scope, {
      projectId: project.id,
      role: setup.firstRole,
      title: firstLine(setup.firstTask),
      description: setup.firstTask,
      planFirst: true,
    });
    tasks.push({ id: task.id, title: task.title });
  }
  await audit(
    scope,
    'project.setup',
    { type: 'project', id: project.id },
    {
      guide: setup.guide,
      docs: docs.length,
      harnessFrom: source?.name ?? null,
      plugins: setup.plugins,
      workflow: setup.workflow,
      files: files.length,
      ...(references && { references }),
    },
  );
  return { project, tasks, files: files.map((f) => f.path) };
}
