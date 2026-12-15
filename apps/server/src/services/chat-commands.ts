import { resolvePlugins, type ChatCommand, type PluginSkill } from '@worklyn/shared';
import { git } from '@worklyn/worker';
import type { ServerRepos } from '../live/server-repos.js';
import type { Scope } from './context.js';
import { parseAgentFile } from './harness-agents.js';
import { getProject } from './projects.js';

/*
 * The /commands a project's chat can run (D175), like Claude Code in a terminal: the project's
 * own skills and commands (its .claude/ folder, on the default branch) and the skills of the
 * plugins switched on for it, as the workspace's machines report them. Ones that can't run yet
 * are listed too, with what to do, so "/name doesn't work" always has an answer.
 */

/** Skill files read at most, so a huge .claude/ folder can't slow the chat down. */
const MAX_FILES = 80;

const HARNESS_OFF =
  'Turn on "Use this repo\'s agent harness" for this project (Edit project) to run it from chat.';

/** One text value from a Markdown file's front matter. */
function frontMatter(text: string, key: string): string | null {
  const value = parseAgentFile(text).meta[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export async function chatCommands(
  scope: Scope,
  repos: ServerRepos,
  plugins: { skills: PluginSkill[]; installed: Set<string> },
  projectId: string,
): Promise<ChatCommand[]> {
  const project = await getProject(scope, projectId);
  const harness = project.harness.enabled;
  const items = new Map<string, ChatCommand>();

  // The project's own skills and commands.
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
    for (const { file, name } of own) {
      const text = await git(dir, ['show', `${ref}:${file}`]).catch(() => '');
      const command = (frontMatter(text, 'name') ?? name).slice(0, 120);
      items.set(command, {
        command,
        description: (frontMatter(text, 'description') ?? '').slice(0, 600),
        source: 'project',
        plugin: null,
        available: harness,
        note: harness ? null : HARNESS_OFF,
      });
    }
  } catch {
    // The repository can't be read right now: plugin commands are still listed.
  }

  // Plugin skills, as plugin-name:skill-name.
  const on = harness
    ? new Set(resolvePlugins(project.harness.plugins, [...plugins.installed]).resolved)
    : new Set<string>();
  for (const s of plugins.skills) {
    const command = `${s.plugin.split('@')[0]}:${s.name}`;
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

  return [...items.values()].sort(
    (a, b) =>
      Number(b.available) - Number(a.available) ||
      Number(a.source === 'plugin') - Number(b.source === 'plugin') ||
      a.command.localeCompare(b.command),
  );
}
