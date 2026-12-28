// What Linux does differently (D239); a Mac needs the PATH of the shell too (D255). No Electron here, so it can be tested.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

const MARK = '__worklyn_path__';

/** The PATH between our marks: a person's shell may greet them around it. */
export function pathIn(output) {
  const found = output.split(MARK)[1]?.trim();
  return found && found.split(':').every((p) => !/[\0\r\n]/.test(p)) ? found : null;
}

/**
 * An app started from the menu doesn't get what the person's shell adds to PATH (nvm,
 * ~/.local/bin), where Node and the coding AIs often are. So ask that shell, once.
 */
export function shellPath(env = process.env) {
  const shell = env.SHELL;
  if (!shell || !isAbsolute(shell)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = execFile(
      shell,
      ['-ilc', `printf '%s' '${MARK}'; printenv PATH; printf '%s' '${MARK}'`],
      { env, timeout: 5_000, killSignal: 'SIGKILL' },
      (_err, out) => resolve(pathIn(String(out ?? ''))),
    );
    child.stdin?.end();
  });
}

/** Quoted for the Exec line of a desktop entry. */
const quoted = (file) =>
  `"${file
    .replace(/(["`$\\])/g, '\\$1')
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '%%')}"`;

const entryFile = (env) => {
  const config = env.XDG_CONFIG_HOME;
  const base = config && isAbsolute(config) ? config : join(env.HOME || homedir(), '.config');
  return join(base, 'autostart', 'worklyn.desktop');
};

export const opensAtLogin = (env = process.env) => existsSync(entryFile(env));

/** Start with the computer: an entry in the person's own autostart folder, or none. */
export function openAtLogin(on, program, env = process.env) {
  const file = entryFile(env);
  if (!on) return rmSync(file, { force: true });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    `[Desktop Entry]\nType=Application\nName=Worklyn\nExec=${quoted(program)} --hidden\nIcon=worklyn\nTerminal=false\n`,
  );
}
