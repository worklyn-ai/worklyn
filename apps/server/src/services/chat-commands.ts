import {
  BUILTIN_KICKOFF,
  resolvePlugins,
  type ChatCommand,
  type PluginSkill,
  type Project,
} from '@worklyn/shared';
import { git } from '@worklyn/worker';
import type { ServerRepos } from '../live/server-repos.js';
import type { Scope } from './context.js';
import { parseAgentFile } from './harness-agents.js';
import { getProject } from './projects.js';

/*
 * The /commands a project's chat can run (D175), like Claude Code in a terminal: the project's
 * own skills and commands (its .claude/ folder, on the default branch) and the skills of the
 * plugins switched on for it, as the workspace's machines report them. Ones that can't run yet
 * are listed too, with what to do, so "/name doesn't work" always has an answer. The same
 * skills are the workflows a project can start with (D177).
 */

/** Skill files read at most, so a huge .claude/ folder can't slow the chat down. */
const MAX_FILES = 80;

const HARNESS_OFF =
  'Turn on "Use this repo\'s agent harness" for this project (Edit project) to run it from chat.';

/** Worklyn's own guided kickoff (D177): always there, no plugin or harness needed. */
const KICKOFF: ChatCommand = {
  command: BUILTIN_KICKOFF,
  description:
    'Guided kickoff, built into Worklyn: an interview with options to click that writes a product brief and the project guide (CLAUDE.md).',
  source: 'builtin',
  plugin: null,
  available: true,
  note: null,
};

type Plugins = { skills: PluginSkill[]; installed: Set<string> };

/** One text value from a Markdown file's front matter. */
function frontMatter(text: string, key: string): string | null {
  const value = parseAgentFile(text).meta[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** A project's own skills and commands, from its default branch; none if it can't be read. */
async function repoSkills(
  repos: ServerRepos,
  project: Project,
): Promise<{ command: string; description: string }[]> {
  try {
    await repos.prepare(project, { maxAgeMs: 60_000 });
    const dir = repos.repoDir(project.id);
    const ref = `origin/${project.defaultBranch}`;
    const files = (await git(dir, ['ls-tree', '-r', '--name-only', ref])).split('\n');
    const own = files
      .map((f) => {
        const skill = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/i.exec(f)?.[1];
        if (skill) return { file: f, name: skill };
        const command = /^\.claude\/commands\/([^/]+)\.md$/i.exec(f)?.[1];
        return command ? { file: f, name: command } : null;
      })
      .filter((x): x is { file: string; name: string } => x !== null)
      .slice(0, MAX_FILES);
    const found = [];
    for (const { file, name } of own) {
      const text = await git(dir, ['show', `${ref}:${file}`]).catch(() => '');
      found.push({
        command: (frontMatter(text, 'name') ?? name).slice(0, 120),
        description: (frontMatter(text, 'description') ?? '').slice(0, 600),
      });
    }
    return found;
  } catch {
    return [];
  }
}

const pluginCommand = (s: PluginSkill) => `${s.plugin.split('@')[0]}:${s.name}`;

export async function chatCommands(
  scope: Scope,
  repos: ServerRepos,
  plugins: Plugins,
  projectId: string,
): Promise<ChatCommand[]> {
  const project = await getProject(scope, projectId);
  const harness = project.harness.enabled;
  const items = new Map<string, ChatCommand>();

  for (const s of await repoSkills(repos, project)) {
    items.set(s.command, {
      ...s,
      source: 'project',
      plugin: null,
      available: harness,
      note: harness ? null : HARNESS_OFF,
    });
  }

  // Plugin skills, as plugin-name:skill-name.
  const on = harness
    ? new Set(resolvePlugins(project.harness.plugins, [...plugins.installed]).resolved)
    : new Set<string>();
  for (const s of plugins.skills) {
    const command = pluginCommand(s);
    if (items.has(command)) continue;
    const available = on.has(s.plugin);
    items.set(command, {
      command,
      description: s.description,
      source: 'plugin',
      plugin: s.plugin,
      available,
      note: available
        ? null
        : !harness
          ? HARNESS_OFF
          : `Add ${s.plugin} to this project's plugins (project map → Plugins) to run it.`,
    });
  }

  return [
    ...[...items.values()].sort(
      (a, b) =>
        Number(b.available) - Number(a.available) ||
        Number(a.source === 'plugin') - Number(b.source === 'plugin') ||
        a.command.localeCompare(b.command),
    ),
    KICKOFF,
  ];
}

/**
 * What a project can start with (D177): Worklyn's guided kickoff, the skills of the project
 * and of the harness being copied in, and every plugin skill the workspace's machines have.
 * Picking one switches on what it needs (the harness, its plugin), so all are available.
 */
export async function workflowOptions(
  scope: Scope,
  repos: ServerRepos,
  plugins: Plugins,
  from: { projectId: string | null; harnessFrom: string | null },
): Promise<ChatCommand[]> {
  const items = new Map<string, ChatCommand>();
  for (const id of [from.harnessFrom, from.projectId]) {
    if (!id) continue;
    const project = await getProject(scope, id);
    for (const s of await repoSkills(repos, project)) {
      items.set(s.command, { ...s, source: 'project', plugin: null, available: true, note: null });
    }
  }
  const plugin = [...plugins.skills]
    .map((s): ChatCommand => ({
      command: pluginCommand(s),
      description: s.description,
      source: 'plugin',
      plugin: s.plugin,
      available: true,
      note: null,
    }))
    .filter((c) => !items.has(c.command))
    .sort((a, b) => a.command.localeCompare(b.command));
  const own = [...items.values()].sort((a, b) => a.command.localeCompare(b.command));
  return [KICKOFF, ...own, ...plugin];
}
