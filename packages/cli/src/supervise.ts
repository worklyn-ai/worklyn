import { spawn, type ChildProcess } from 'node:child_process';
import type { Logger } from '@worklyn/shared/log';

/** How a process ended, in words (Windows reports a forced stop as exit 4294967295). */
const how = (code: number | null, signal: NodeJS.Signals | null) =>
  signal
    ? `signal ${signal}`
    : code !== null && code >= 0 && code < 256
      ? `exit ${code}`
      : 'stopped from outside';

/** Crashes allowed in this window before giving up (something is broken for good). */
const MAX_CRASHES = 5;
const WINDOW_MS = 10 * 60_000;

/**
 * Runs the server in a child process and starts it again if it crashes after it was up
 * (D94). Tasks it was running carry on by themselves once it is back. A server that fails to
 * start (busy port, bad settings) is not restarted: the reason is already printed.
 */
export function superviseServer(args: string[], log: Logger): void {
  let child: ChildProcess | null = null;
  let stopping = false;
  const crashes: number[] = [];

  const start = (restart: boolean) => {
    let ready = false;
    child = spawn(
      process.execPath,
      [
        ...process.execArgv,
        process.argv[1]!,
        ...args,
        '--supervised',
        ...(restart ? ['--no-open'] : []),
      ],
      {
        stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
        env: { ...process.env, ...(restart && { WORKLYN_RESTARTED: '1' }) },
      },
    );
    child.on('message', (msg: unknown) => {
      if ((msg as { type?: string } | null)?.type === 'ready') ready = true;
    });
    child.on('exit', (code, signal) => {
      child = null;
      if (stopping || code === 0) return process.exit(code ?? 0);
      if (!ready) return process.exit(code ?? 1);
      const now = Date.now();
      crashes.push(now);
      while (crashes.length && crashes[0]! < now - WINDOW_MS) crashes.shift();
      if (crashes.length > MAX_CRASHES) {
        log.error(
          `Worklyn stopped unexpectedly ${crashes.length} times in 10 minutes: not restarting. Run "worklyn doctor", or start with WORKLYN_LOG_LEVEL=debug to see why.`,
        );
        return process.exit(1);
      }
      log.warn(
        `Worklyn stopped unexpectedly (${how(code, signal)}); starting it again… Running tasks carry on once it is back.`,
      );
      setTimeout(() => !stopping && start(true), 2_000);
    });
  };
  start(false);

  const stop = () => {
    stopping = true;
    if (!child) process.exit(0);
    // Letting go of the child makes it shut down cleanly (on Windows a kill would cut it
    // off mid-write); force it only if it hangs.
    if (child.connected) child.disconnect();
    setTimeout(() => child?.kill(), 15_000).unref();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

/** The desktop app asks before it quits (D241): how many tasks run here now? */
export function answerBusy(busy: () => number) {
  process.on('message', (msg: unknown) => {
    if ((msg as { type?: string } | null)?.type !== 'busy') return;
    process.send?.({ type: 'busy', count: busy() });
  });
}

/**
 * In the supervised server: tell the supervisor it is up, stop with it, and never die of a
 * stray rejected promise. An uncaught exception still ends the process (its state can't be
 * trusted), and the supervisor starts a fresh one.
 */
export function asSupervisedServer(
  log: Logger,
  shutdown: () => Promise<void>,
  where: { url: string; setupUrl: string | null },
) {
  // The desktop app opens it from here (D232).
  process.send?.({ type: 'ready', ...where });
  process.on('disconnect', () => void shutdown());
  process.on('unhandledRejection', (reason) => {
    log.error('Unexpected error (Worklyn keeps running)', reason);
  });
  process.on('uncaughtException', (err) => {
    log.error('Worklyn hit an unexpected error and will restart', err);
    process.exit(1);
  });
}
