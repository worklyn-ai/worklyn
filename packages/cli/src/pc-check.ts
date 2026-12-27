/**
 * Before a password is reset on this computer, the computer itself asks who is there (D251), as
 * browsers do before they show saved passwords. It is for someone who sits down at an open
 * screen; it is no wall against programs of the same user, who can change the data anyway.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { userInfo } from 'node:os';
import { WINDOWS_CHECK } from './pc-check-windows.js';

/** yes: it is them. no: cancelled or wrong. none: nothing to ask for here. unable: it can't ask. */
export type PcCheck = 'yes' | 'no' | 'none' | 'unable';

export interface PcCheckOptions {
  platform: NodeJS.Platform;
  /** Started from a terminal; else by the desktop app. */
  terminal: boolean;
  user: { name: string; uid: number };
  /** Its files are only there inside a container. */
  exists: (file: string) => boolean;
  /** Said just before a program asks in the terminal: its own question is only "Password:". */
  onAsk: () => void;
  /** Run a program and give its exit code (null: it could not start) and what it printed. */
  run: (
    cmd: string,
    args: string[],
    io: { ask: boolean },
  ) => Promise<{ code: number | null; out: string }>;
}

const run: PcCheckOptions['run'] = (cmd, args, { ask }) =>
  new Promise((resolve) => {
    let out = '';
    // Asking in the terminal: the program talks to the person itself, we never see what is typed.
    const child = spawn(cmd, args, {
      stdio: ask ? 'inherit' : ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      // A window nobody answers goes away by itself, as a no.
      ...(!ask && { timeout: 4 * 60_000 }),
    });
    child.stdout?.on('data', (d: Buffer) => (out += d.toString()));
    child.once('error', () => resolve({ code: null, out }));
    child.once('close', (code) => resolve({ code, out }));
  });

export async function checkPerson(
  options: Partial<PcCheckOptions> & Pick<PcCheckOptions, 'terminal'>,
): Promise<PcCheck> {
  const me = userInfo();
  const on: PcCheckOptions = {
    platform: process.platform,
    user: { name: me.username, uid: me.uid },
    exists: existsSync,
    run,
    onAsk: () => undefined,
    ...options,
  };
  if (on.platform === 'win32') return onWindows(on);
  if (on.platform === 'linux' || on.platform === 'darwin') return onUnix(on);
  return 'unable';
}

async function onWindows({ run }: PcCheckOptions): Promise<PcCheck> {
  const { out } = await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_CHECK],
    { ask: false },
  );
  const said = /worklyn-check:(yes|no|none)\b/.exec(out)?.[1];
  return (said as PcCheck | undefined) ?? 'unable';
}

async function onUnix(on: PcCheckOptions): Promise<PcCheck> {
  const { platform, terminal, user, exists, run } = on;
  if (platform === 'linux') {
    // A container has no such password; who gets in here already controls Docker on the computer.
    if (exists('/.dockerenv') || exists('/run/.containerenv')) return 'none';
  }
  // Root needs nobody's password.
  if (user.uid === 0) return 'none';
  if (!terminal) {
    // The system's own window. It needs one, and a program on the desktop that draws it.
    const { code } = await run('pkexec', ['/bin/true'], { ask: false });
    return code === 0 ? 'yes' : code === 126 ? 'no' : 'unable';
  }
  if (platform === 'linux') {
    // Servers people reach with a key often have no password: L is locked, NP is none.
    const { out } = await run('passwd', ['-S', user.name], { ask: false });
    if (/^\S+ (L|LK|NP)\b/.test(out)) return 'none';
  }
  on.onAsk();
  const { code } = await run('su', [user.name, '-c', 'true'], { ask: true });
  return code === 0 ? 'yes' : code === null ? 'unable' : 'no';
}
