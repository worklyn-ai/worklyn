import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';

/** Where npm puts each AI's script, when a launcher's text is unusual (D96). */
const PACKAGE_SCRIPTS: Record<string, string[]> = {
  claude: ['@anthropic-ai', 'claude-code', 'cli.js'],
  codex: ['@openai', 'codex', 'bin', 'codex.js'],
  gemini: ['@google', 'gemini-cli', 'dist', 'index.js'],
  copilot: ['@github', 'copilot', 'npm-loader.js'],
};

/**
 * Follow a Windows launcher (.cmd/.bat written by npm, pnpm, yarn, volta-style tools…) to
 * the program it starts, so it can run without a shell: a script runs with Node, an .exe
 * directly, and a launcher that calls another launcher is followed (a few levels deep).
 */
export function followLauncher(launcher: string, nodePath: string, depth = 0): string[] | null {
  if (depth > 3) return null;
  let text: string;
  try {
    text = readFileSync(launcher, 'utf8');
  } catch {
    return null;
  }
  const here = dirname(launcher);
  for (const m of text.matchAll(/"([^"]+?\.(?:c?js|mjs|exe|cmd|bat))"/gi)) {
    const raw = m[1]!;
    if (/%_prog%|^node(\.exe)?$/i.test(raw)) continue;
    const expanded = raw.replace(/%~?dp0%?\\?/gi, `${here}\\`);
    if (/%[^%]+%/.test(expanded)) continue; // other variables: can't resolve safely
    const target = isAbsolute(expanded) ? expanded : resolve(here, expanded);
    if (/^node\.exe$/i.test(basename(target)) || !existsSync(target)) continue;
    if (/\.(cmd|bat)$/i.test(target)) {
      const next = followLauncher(target, nodePath, depth + 1);
      if (next) return next;
      continue;
    }
    return /\.exe$/i.test(target) ? [target] : [nodePath, target];
  }
  return null;
}

/** Every folder an AI's command is looked for in, in order. */
export function commandFolders(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const onPath = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  if (platform !== 'win32') return onPath;
  const home = env.USERPROFILE ?? homedir();
  const appData = env.APPDATA ?? join(home, 'AppData', 'Roaming');
  const localAppData = env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
  return [
    // VS Code's copilot.exe only offers to install Copilot CLI: it would hide the real one.
    ...onPath.filter((dir) => !/[\\/]copilot-shim[\\/]?$/i.test(dir)),
    // Usual install folders, even when they aren't on PATH in this window.
    join(home, '.local', 'bin'),
    join(appData, 'npm'),
    join(localAppData, 'pnpm'),
    join(localAppData, 'Yarn', 'bin'),
    join(home, '.bun', 'bin'),
  ];
}

/**
 * How to start a coding AI's command (claude, codex, gemini) without a shell. On Windows a
 * bare `claude` only finds claude.exe, but many installs (npm, pnpm, yarn, custom folders)
 * provide a claude.cmd launcher instead, which can't be started without a shell: follow it to
 * the real program. Other platforms are used as given.
 */
export function resolveCommand(
  name: string,
  command: string[],
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  nodePath: string = process.execPath,
): string[] {
  if (platform !== 'win32' || command.length !== 1) return command;
  const only = command[0]!;

  // An explicit path (WORKLYN_CLAUDE_BIN and the like) to a launcher.
  if (only !== name) {
    return /\.(cmd|bat)$/i.test(only) ? (followLauncher(only, nodePath) ?? command) : command;
  }

  const dirs = commandFolders(env, platform);
  for (const dir of dirs) {
    const exe = join(dir, `${name}.exe`);
    if (existsSync(exe)) return [exe];
  }
  for (const dir of dirs) {
    for (const ext of ['cmd', 'bat']) {
      const launcher = join(dir, `${name}.${ext}`);
      if (!existsSync(launcher)) continue;
      const followed = followLauncher(launcher, nodePath);
      if (followed) return followed;
      // Standard npm layout, if the launcher's text was unusual.
      const parts = PACKAGE_SCRIPTS[name];
      const script = parts && join(dir, 'node_modules', ...parts);
      if (script && existsSync(script)) return [nodePath, script];
    }
  }
  return command;
}

/** Claude Code's command (kept for callers and tests from before D96). */
export const resolveClaudeCommand = (
  command: string[],
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  nodePath: string = process.execPath,
) => resolveCommand('claude', command, env, platform, nodePath);
