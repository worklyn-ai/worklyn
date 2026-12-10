import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { Logger } from '@worklyn/shared/log';

/* ---------- Self-updating worker (D78) ---------- */

/** Exit code a supervised worker uses to say "restart me on the new build". */
export const UPDATE_EXIT_CODE = 75;
/** Exit code for "the server refused this worker": restarting won't help. */
export const FATAL_EXIT_CODE = 78;
const CHECK_MS = 60_000;

interface Build {
  version: string;
  build: string;
}

const short = (build: string) => build.slice(0, 16);

async function latestBuild(server: string): Promise<Build | null> {
  try {
    const res = await fetch(`${server}/download/worklyn.json`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<Build>;
    return typeof body.build === 'string' && /^[a-f0-9]{64}$/.test(body.build)
      ? { version: String(body.version ?? '?'), build: body.build }
      : null;
  } catch {
    return null;
  }
}

/**
 * Installs ./worklyn.tgz into `cwd`. A fixed command line (no user input); a shell is needed
 * to find npm on Windows.
 */
// --ignore-scripts: nothing in the package may run code while it is being installed.
const NPM_INSTALL =
  'npm install ./worklyn.tgz --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error';
function npmInstall(cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(NPM_INSTALL, { cwd, shell: true, stdio: 'ignore', windowsHide: true });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`npm install exited with ${code}`)),
    );
  });
}

/**
 * Installs a build next to the others (…/app/<build>), never over the running one, so there
 * is nothing to uninstall and no files in use. Returns the CLI entry to run.
 */
async function install(server: string, appRoot: string, build: string): Promise<string> {
  const dir = join(appRoot, short(build));
  const entry = join(dir, 'node_modules', 'worklyn', 'dist', 'worklyn.js');
  const ready = join(dir, '.ready');
  if (existsSync(ready) && existsSync(entry)) return entry;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const res = await fetch(`${server}/download/worklyn.tgz`, {
    signal: AbortSignal.timeout(5 * 60_000),
  });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
  await pipeline(
    Readable.fromWeb(res.body as WebReadableStream),
    createWriteStream(join(dir, 'worklyn.tgz')),
  );
  // Install only exactly the build the server announced.
  if ((await sha256File(join(dir, 'worklyn.tgz'))) !== build) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error("The downloaded package does not match the server's build hash");
  }
  writeFileSync(join(dir, 'package.json'), '{"private":true}\n');
  await npmInstall(dir);
  if (!existsSync(entry)) throw new Error('The downloaded package has no worker');
  writeFileSync(ready, `${build}\n`);
  return entry;
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/**
 * Whether it is safe to install code from this server. Over plain HTTP to another machine,
 * anyone on the network path could swap the package, so auto-update needs HTTPS, this
 * machine itself, or an explicit opt-in (WORKLYN_ALLOW_HTTP_UPDATES=1) for a trusted network.
 */
export function canAutoUpdateFrom(server: URL, env: NodeJS.ProcessEnv = process.env): boolean {
  if (server.protocol === 'https:') return true;
  if (['localhost', '127.0.0.1', '[::1]'].includes(server.hostname)) return true;
  return env.WORKLYN_ALLOW_HTTP_UPDATES === '1';
}

/** A folder name for a server address: "http://192.168.1.5:5690" → "192.168.1.5_5690". */
export const serverFolder = (server: string) => {
  try {
    const u = new URL(server);
    const port = u.port || (u.protocol === 'https:' ? '443' : '80');
    return `${u.hostname}_${port}`.replace(/[^\w.-]/g, '_');
  } catch {
    return 'server';
  }
};

/** Removes installed builds other than the ones to keep. */
function prune(appRoot: string, keep: string[]) {
  if (!existsSync(appRoot)) return;
  for (const name of readdirSync(appRoot)) {
    if (!keep.includes(name)) rmSync(join(appRoot, name), { recursive: true, force: true });
  }
}

/**
 * Keeps a worker running on the server's current build. The worker runs as a child process;
 * every minute the supervisor checks the server's build, installs a new one beside the
 * current one, and asks the worker to switch when it has no task running.
 */
export async function superviseWorker(opts: {
  server: string;
  dataDir: string;
  /** This installed CLI, used when the server has no package to offer. */
  selfEntry: string;
  /** Arguments for the worker command (without --supervised). */
  args: string[];
  log: Logger;
}): Promise<void> {
  // One folder per server (D140): a person working with two Worklyn servers runs two workers,
  // and each one's clean-up must never remove the other's build.
  const appRoot = join(opts.dataDir, 'app', serverFolder(opts.server));
  let entry = opts.selfEntry;
  let current: string | null = null;
  let pending: { build: string; entry: string } | null = null;
  let child: ChildProcess | null = null;
  let stopping = false;

  const first = await latestBuild(opts.server);
  if (first) {
    try {
      opts.log.info(`Getting the server's worker (${short(first.build)})…`);
      entry = await install(opts.server, appRoot, first.build);
      current = first.build;
      prune(appRoot, [short(first.build)]);
    } catch (err) {
      opts.log.warn("Could not get the server's worker, using this one", {
        reason: (err as Error).message,
      });
    }
  }

  const start = () => {
    // This copy may run through a loader (development); installed builds are plain JS.
    const execArgs = entry === opts.selfEntry ? process.execArgv : [];
    child = spawn(process.execPath, [...execArgs, entry, 'worker', ...opts.args, '--supervised'], {
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
      env: process.env,
    });
    child.on('exit', (code) => {
      child = null;
      if (stopping) return process.exit(0);
      if (code === UPDATE_EXIT_CODE && pending) {
        entry = pending.entry;
        current = pending.build;
        pending = null;
        prune(appRoot, [short(current)]);
        opts.log.success(`Updated to the server's latest worker (${short(current)})`);
        start();
        return;
      }
      if (code === FATAL_EXIT_CODE) process.exit(1);
      opts.log.warn(`Worker stopped (exit ${code ?? 'signal'}); restarting in 5 s…`);
      setTimeout(() => !stopping && start(), 5_000);
    });
    // A build that arrived while the worker was (re)starting.
    if (pending) child.send({ type: 'update' });
  };
  start();

  let checking = false;
  const timer = setInterval(() => {
    if (checking || pending) return;
    checking = true;
    void (async () => {
      try {
        const latest = await latestBuild(opts.server);
        if (!latest || latest.build === current) return;
        opts.log.info(`New worker on the server (${short(latest.build)}); downloading…`);
        const next = await install(opts.server, appRoot, latest.build);
        pending = { build: latest.build, entry: next };
        opts.log.info('Update ready: switching as soon as no task is running.');
        child?.send({ type: 'update' });
      } catch (err) {
        opts.log.warn('Update check failed', { reason: (err as Error).message });
      } finally {
        checking = false;
      }
    })();
  }, CHECK_MS);

  const stop = () => {
    stopping = true;
    clearInterval(timer);
    if (!child) process.exit(0);
    // Ctrl+C reaches the child too on most terminals; make sure it stops either way.
    setTimeout(() => child?.kill(), 10_000).unref();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

/**
 * In a supervised worker: on "update", stop taking work and exit with UPDATE_EXIT_CODE once
 * no task is running.
 */
export function listenForUpdates(handle: {
  busy: () => number;
  drain: () => void;
  stop: () => Promise<void>;
}) {
  process.on('message', (msg: unknown) => {
    if ((msg as { type?: string } | null)?.type !== 'update') return;
    handle.drain();
    const check = setInterval(() => {
      if (handle.busy() > 0) return;
      clearInterval(check);
      void handle.stop().finally(() => process.exit(UPDATE_EXIT_CODE));
    }, 2_000);
  });
  // The supervisor is gone: stop too.
  process.on('disconnect', () => void handle.stop().finally(() => process.exit(0)));
}
