import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

// Windows paths, whatever system runs this (the tests run everywhere).
const { delimiter, dirname, join } = win32;

/**
 * Git Bash on Windows (D171), so an automation's check runs the same POSIX shell commands
 * (`&&`, `$(…)`, `[ … ]`, `grep`) as on macOS and Linux. It comes with Git for Windows, which
 * Worklyn needs anyway. Found from an explicit path, next to git on PATH, or in the usual install
 * folders; never Windows' own System32\bash.exe, which is WSL. Null when there is none (and on
 * other systems, where the default shell already is POSIX).
 */
export function findGitBash(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): string | null {
  if (platform !== 'win32') return null;
  const explicit = [env.WORKLYN_BASH, env.CLAUDE_CODE_GIT_BASH_PATH].filter(
    (p): p is string => !!p,
  );
  for (const p of explicit) if (exists(p)) return p;

  // git.exe sits in <Git>\cmd, <Git>\bin or <Git>\mingw64\bin; bin\bash.exe sets up the
  // POSIX tools (grep, sed…) on PATH, unlike usr\bin\bash.exe.
  const roots: string[] = [];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    if (!exists(join(dir, 'git.exe'))) continue;
    const up = dirname(dir);
    roots.push(up, dirname(up));
  }
  for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432]) {
    if (base) roots.push(join(base, 'Git'));
  }
  if (env.LOCALAPPDATA) roots.push(join(env.LOCALAPPDATA, 'Programs', 'Git'));
  for (const root of roots) {
    const bash = join(root, 'bin', 'bash.exe');
    if (exists(bash)) return bash;
  }
  return null;
}
