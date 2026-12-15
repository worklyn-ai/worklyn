import { readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  resolvePlugins,
  type Assignment,
  type PluginSkill,
  type RuntimeEvent,
} from '@worklyn/shared';
import { git } from './git.js';

/** Claude Code tools that run the repo's own skills and sub-agents ("Task" on older CLIs). */
export const HARNESS_TOOLS = ['Skill', 'Agent', 'Task'];

/** Claude Code plugins installed on this machine (name@marketplace), per its plugin registry. */
export async function installedPlugins(): Promise<string[]> {
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  try {
    const raw = await readFile(join(configDir, 'plugins', 'installed_plugins.json'), 'utf8');
    const parsed = JSON.parse(raw) as { plugins?: Record<string, unknown> };
    return Object.keys(parsed.plugins ?? {}).sort();
  } catch {
    return [];
  }
}

/**
 * One text value from a Markdown file's front matter: on its line, quoted or not, or a folded
 * (>) or literal (|) block of indented lines below it.
 */
export function frontMatterValue(text: string, key: string): string | null {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  if (!block) return null;
  const lines = block.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (at < 0) return null;
  let value = lines[at]!.slice(key.length + 1).trim();
  if (/^[>|][+-]?$/.test(value)) {
    const below: string[] = [];
    for (const l of lines.slice(at + 1)) {
      if (!/^\s+\S/.test(l)) break;
      below.push(l.trim());
    }
    value = below.join(' ');
  }
  return value.replace(/^(['"])([\s\S]*)\1$/, '$2').trim() || null;
}

/**
 * The /commands this machine's installed plugins offer (D175): each plugin's skills
 * (skills/<name>/SKILL.md) and commands (commands/<name>.md), with their descriptions, so the
 * chat can list them. Read from the plugins' own folders; nothing is run.
 */
export async function installedSkills(): Promise<PluginSkill[]> {
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  let registry: { plugins?: Record<string, { installPath?: string }[]> };
  try {
    registry = JSON.parse(
      await readFile(join(configDir, 'plugins', 'installed_plugins.json'), 'utf8'),
    ) as typeof registry;
  } catch {
    return [];
  }
  const found: PluginSkill[] = [];
  for (const [plugin, installs] of Object.entries(registry.plugins ?? {})) {
    const dir = (Array.isArray(installs) ? installs : []).at(-1)?.installPath;
    if (!dir) continue;
    const skills = await readdir(join(dir, 'skills'), { withFileTypes: true }).catch(() => []);
    for (const s of skills) {
      if (!s.isDirectory()) continue;
      const text = await readFile(join(dir, 'skills', s.name, 'SKILL.md'), 'utf8').catch(
        () => null,
      );
      if (text === null) continue;
      found.push({
        plugin,
        name: (frontMatterValue(text, 'name') ?? s.name).slice(0, 120),
        description: (frontMatterValue(text, 'description') ?? '').slice(0, 600),
      });
    }
    const commands = await readdir(join(dir, 'commands'), { withFileTypes: true }).catch(() => []);
    for (const c of commands) {
      if (!c.isFile() || !c.name.endsWith('.md')) continue;
      const text = await readFile(join(dir, 'commands', c.name), 'utf8').catch(() => '');
      found.push({
        plugin,
        name: c.name.slice(0, -3).slice(0, 120),
        description: (frontMatterValue(text, 'description') ?? '').slice(0, 600),
      });
    }
  }
  return found.slice(0, 400);
}

export interface HarnessSetup {
  /** Tools added on top of the agent's own allow-list. */
  extraTools: string[];
  /** Generated MCP config with only the approved servers, or null for none. */
  mcpConfigPath: string | null;
  /** Plugins to switch on for this run (name@marketplace). */
  enabledPlugins: string[];
}

const NONE: HarnessSetup = { extraTools: [], mcpConfigPath: null, enabledPlugins: [] };

/**
 * Read a file from a ref in the repo cache. Missing file → null.
 * Used for .mcp.json so it always comes from the reviewed default branch: an agent editing
 * .mcp.json in its own task branch can't change what starts on the next attempt.
 */
async function readAtRef(repo: string, ref: string, path: string): Promise<string | null> {
  try {
    return await git(repo, ['show', `${ref}:${path}`], 30_000);
  } catch {
    return null;
  }
}

/** Prepare the per-project harness (D58) for one run. */
export async function prepareHarness(opts: {
  harness: Assignment['harness'];
  repo: string;
  defaultBranch: string;
  runDir: string;
  emit: (event: RuntimeEvent) => void;
  /**
   * The run's AI is not Claude Code (D96): repo skills, sub-agents and plugins don't apply, only
   * the approved MCP servers.
   */
  claudeOnly?: boolean;
}): Promise<HarnessSetup> {
  const { harness, emit } = opts;
  if (!harness.enabled) return NONE;

  const extraTools = [...HARNESS_TOOLS];
  let mcpConfigPath: string | null = null;

  // Required plugins (D60): the server only sends work here if they are installed, but the
  // machine may have changed since it connected, so check again.
  let enabledPlugins: string[] = [];
  if (harness.plugins.length) {
    const { resolved, missing } = resolvePlugins(harness.plugins, await installedPlugins());
    if (missing.length) {
      throw new Error(
        `This worker is missing Claude Code plugins: ${missing.join(', ')}. Install them (claude plugin install …) and restart the worker.`,
      );
    }
    enabledPlugins = resolved;
  }

  if (harness.mcpServers.length) {
    const raw = await readAtRef(opts.repo, `origin/${opts.defaultBranch}`, '.mcp.json');
    let servers: Record<string, unknown> = {};
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
        servers = parsed.mcpServers ?? {};
      } catch {
        emit({ type: 'log', level: 'warn', text: '.mcp.json is not valid JSON; no MCP servers' });
      }
    }
    const approved: Record<string, unknown> = {};
    const missing: string[] = [];
    for (const name of harness.mcpServers) {
      if (Object.hasOwn(servers, name)) approved[name] = servers[name];
      else missing.push(name);
    }
    if (missing.length) {
      emit({
        type: 'log',
        level: 'warn',
        text: `Not in .mcp.json on ${opts.defaultBranch}: ${missing.join(', ')}`,
      });
    }
    const names = Object.keys(approved);
    if (names.length) {
      mcpConfigPath = join(opts.runDir, 'mcp.json');
      await writeFile(mcpConfigPath, JSON.stringify({ mcpServers: approved }, null, 2));
      extraTools.push(...names.map((n) => `mcp__${n}`));
    }
  }

  const mcp = extraTools.filter((t) => t.startsWith('mcp__')).map((t) => t.slice(5));
  const parts = [
    ...(opts.claudeOnly ? [] : ['repo skills and sub-agents']),
    ...(enabledPlugins.length ? [`plugins: ${enabledPlugins.join(', ')}`] : []),
    ...(mcp.length ? [`MCP: ${mcp.join(', ')}`] : []),
  ];
  if (parts.length) {
    emit({ type: 'log', level: 'info', text: `Project harness on: ${parts.join('; ')}` });
  }
  if (opts.claudeOnly) {
    emit({
      type: 'log',
      level: 'info',
      text: "The repo's skills, sub-agents and plugins need Claude Code: this AI works without them",
    });
  }
  return { extraTools, mcpConfigPath, enabledPlugins };
}

/**
 * Add an MCP server that Worklyn's server serves to this run (Flow, D75; connectors, D92) to
 * the run's MCP config, and allow its tools. The token only works while the run is active.
 */
export async function addHttpMcp(
  setup: HarnessSetup,
  runDir: string,
  name: string,
  url: string,
  token: string,
): Promise<HarnessSetup> {
  const mcpConfigPath = setup.mcpConfigPath ?? join(runDir, 'mcp.json');
  let servers: Record<string, unknown> = {};
  if (setup.mcpConfigPath) {
    const parsed = JSON.parse(await readFile(setup.mcpConfigPath, 'utf8')) as {
      mcpServers?: Record<string, unknown>;
    };
    servers = parsed.mcpServers ?? {};
  }
  servers[name] = { type: 'http', url, headers: { Authorization: `Bearer ${token}` } };
  await writeFile(mcpConfigPath, JSON.stringify({ mcpServers: servers }, null, 2));
  return {
    ...setup,
    mcpConfigPath,
    extraTools: [...new Set([...setup.extraTools, `mcp__${name}`])],
  };
}

export const addFlowMcp = (setup: HarnessSetup, runDir: string, url: string, token: string) =>
  addHttpMcp(setup, runDir, 'flow', url, token);
