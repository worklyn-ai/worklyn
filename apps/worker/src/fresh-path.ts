/**
 * The PATH a program gets is the one from when it was started (D241): what is installed later is
 * not on it, so git, gh or a coding AI stayed missing until Worklyn was opened again. These are
 * the folders that were added since. They only ever go to the end, so nothing already found
 * changes.
 */
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, posix, win32 } from 'node:path';

const KEYS = [
  'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
  'HKCU\\Environment',
];

/** The value in what `reg query <key> /v Path` prints, with its %VARIABLES% filled in. */
export function registryPath(printed: string, env: NodeJS.ProcessEnv): string[] {
  const value = /^\s+Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(printed)?.[1] ?? '';
  const names = new Map(Object.entries(env).map(([k, v]) => [k.toLowerCase(), v]));
  return value
    .trim()
    .split(';')
    .map((dir) =>
      dir.trim().replace(/%([^%]+)%/g, (all, name: string) => names.get(name.toLowerCase()) ?? all),
    );
}

const query = (key: string) =>
  new Promise<string>((resolve) => {
    execFile(
      join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'),
      ['query', key, '/v', 'Path'],
      { timeout: 5_000, windowsHide: true },
      (_err, out) => resolve(String(out ?? '')),
    );
  });

/** Where installers put commands on Linux and macOS; a shell adds these, a menu may not. */
const usual = (home: string) => [
  posix.join(home, '.local', 'bin'),
  posix.join(home, '.opencode', 'bin'),
  posix.join(home, '.bun', 'bin'),
  posix.join(home, '.npm-global', 'bin'),
  posix.join(home, '.volta', 'bin'),
  posix.join(home, '.local', 'share', 'pnpm'),
  posix.join(home, 'Library', 'pnpm'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
];

const isFolder = (path: string) =>
  stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );

/** Add the folders this environment's PATH misses. */
export async function freshenPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  read: (key: string) => Promise<string> = query,
  there: (path: string) => Promise<boolean> = isFolder,
): Promise<void> {
  const windows = platform === 'win32';
  const { delimiter, isAbsolute } = windows ? win32 : posix;
  const wanted = windows
    ? (await Promise.all(KEYS.map(read))).flatMap((printed) => registryPath(printed, env))
    : usual(env.HOME ?? homedir());
  const key = 'PATH' in env ? 'PATH' : (Object.keys(env).find((k) => /^path$/i.test(k)) ?? 'PATH');
  const same = (dir: string) =>
    windows ? dir.replace(/[\\/]+$/, '').toLowerCase() : dir.replace(/(.)\/+$/, '$1');
  const has = new Set((env[key] ?? '').split(delimiter).map(same));
  const added: string[] = [];
  for (const dir of wanted) {
    if (!isAbsolute(dir) || has.has(same(dir)) || !(await there(dir))) continue;
    has.add(same(dir));
    added.push(dir);
  }
  if (added.length) env[key] = [env[key], ...added].filter(Boolean).join(delimiter);
}
