// What the terminal may start, and where (D233). No Electron here, so it can be tested.
import { existsSync, statSync } from 'node:fs';
import { basename, posix, win32 } from 'node:path';

/**
 * A folder on this computer, or null. A page of Worklyn may name one, so network addresses are
 * refused: only looking at one could hand this person's Windows sign-in to another computer.
 */
export function localFolder(path, stat = statSync, platform = process.platform) {
  if (typeof path !== 'string' || path.length > 400) return null;
  if (platform !== 'win32') {
    // eslint-disable-next-line no-control-regex
    if (!/^\/(?!\/)/.test(path) || /[\0-\x1f]/.test(path)) return null;
    return existing(posix.normalize(path), stat);
  }
  // eslint-disable-next-line no-control-regex
  if (!/^[a-z]:([\\/]|$)/i.test(path) || /[\0-\x1f"<>|?*]/.test(path)) return null;
  return existing(win32.normalize(path.length === 2 ? `${path}\\` : path), stat);
}

function existing(folder, stat) {
  try {
    return stat(folder).isDirectory() ? folder : null;
  } catch {
    return null;
  }
}

/** The shells this computer has, best first. */
export function shellsOf(env, there = existsSync, platform = process.platform) {
  if (platform !== 'win32') {
    const mac = platform === 'darwin';
    const usual = ['/bin/bash', '/bin/zsh'];
    const files = [env.SHELL, ...(mac ? usual.reverse() : usual), '/usr/bin/fish', '/bin/sh'];
    const found = new Map();
    for (const file of files) {
      if (!file || !posix.isAbsolute(file) || !there(file)) continue;
      const id = basename(file);
      // sh is only for a computer with nothing better.
      if (!found.has(id) && (id !== 'sh' || !found.size))
        found.set(id, {
          id,
          name: id[0].toUpperCase() + id.slice(1),
          file,
          args: mac ? ['-l'] : [],
        });
    }
    return [...found.values()];
  }
  const at = (base, ...rest) => (base ? win32.join(base, ...rest) : null);
  const system = at(env.SystemRoot ?? 'C:\\Windows', 'System32');
  const bash = [
    at(env.ProgramFiles, 'Git', 'bin', 'bash.exe'),
    at(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'),
  ];
  return [
    ['pwsh', 'PowerShell 7', [at(env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe')], ['-NoLogo']],
    [
      'powershell',
      'PowerShell',
      [at(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe')],
      ['-NoLogo'],
    ],
    ['cmd', 'Command Prompt', [at(system, 'cmd.exe')], []],
    ['bash', 'Git Bash', bash, ['--login', '-i']],
  ].flatMap(([id, name, files, args]) => {
    const file = files.find((f) => f && there(f));
    return file ? [{ id, name, file, args }] : [];
  });
}

/** IntelliJ or WebStorm where their installers put them: the newest one, or null. */
export function jetbrains(tool, env, list) {
  const name = { idea: /^(IntelliJ|IDEA)/i, webstorm: /^WebStorm/i }[tool];
  for (const base of [
    env.ProgramFiles && win32.join(env.ProgramFiles, 'JetBrains'),
    env.LOCALAPPDATA && win32.join(env.LOCALAPPDATA, 'Programs'),
  ]) {
    if (!base) continue;
    const found = list(base)
      .filter((d) => name.test(d) && list(win32.join(base, d, 'bin')).includes(`${tool}64.exe`))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
    if (found) return win32.join(base, found, 'bin', `${tool}64.exe`);
  }
  return null;
}

/**
 * Whether a shell runs something now, or only waits for a command (D241). `now` is every program
 * in its console on Windows, and the name of the one in front elsewhere.
 */
export function atWork(file, now) {
  // Git Bash starts through a small program of its own, so it is two.
  if (Array.isArray(now)) return now.length > (/[\\/]bash\.exe$/i.test(file) ? 2 : 1);
  return !!now && basename(now).replace(/^-/, '') !== basename(file);
}

/** This person's own settings, without what is only for the app itself. */
export function envFor(env) {
  const own =
    /^(WORKLYN_DESKTOP|ELECTRON_|CHROME_CRASHPAD|CHROME_DESKTOP$|APPIMAGE$|APPDIR$|ARGV0$)/i;
  return {
    ...Object.fromEntries(Object.entries(env).filter(([k, v]) => v !== undefined && !own.test(k))),
    TERM_PROGRAM: 'Worklyn',
    COLORTERM: 'truecolor',
  };
}

/** The panel's height: never the whole window, never too low to read. */
export const heightFor = (wanted, room) =>
  Math.round(Math.max(120, Math.min(Number(wanted) || 280, Math.max(120, room))));
