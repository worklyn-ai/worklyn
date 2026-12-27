// The Worklyn server on this computer (D232): the one already running, or our own.
import { execFile, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterCrash, goodNode } from './logic.js';

const DEFAULT_PORT = 5690;

/** The Worklyn at an address, or null. */
export async function healthOf(origin) {
  try {
    const res = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(4_000) });
    const body = res.ok ? await res.json() : null;
    return body?.status === 'ok' && typeof body.version === 'string' ? body : null;
  } catch {
    return null;
  }
}

/** Whether it has the desktop's screens; an older one shows its web ones. */
export async function hasDesk(origin) {
  try {
    const res = await fetch(`${origin}/desktop`, { signal: AbortSignal.timeout(4_000) });
    return res.ok && (await res.text()).includes('/assets/desktop-');
  } catch {
    return false;
  }
}

/** Two servers must never share a data folder, so look for one first: by its record, then its port. */
export async function runningHere() {
  const ports = new Set();
  const dataDir = process.env.WORKLYN_DATA_DIR || join(homedir(), '.worklyn');
  try {
    const { port } = JSON.parse(readFileSync(join(dataDir, 'server.json'), 'utf8'));
    if (Number.isInteger(port)) ports.add(port);
  } catch {
    // None, or stopped cleanly.
  }
  ports.add(Number(process.env.WORKLYN_PORT) || DEFAULT_PORT);
  for (const port of ports) {
    const origin = `http://localhost:${port}`;
    if (await healthOf(origin)) return origin;
  }
  return null;
}

/** The person's own Node when it can run the server; else the one inside the app. */
export function findNode() {
  return new Promise((resolve) => {
    execFile(
      'node',
      ['-p', 'process.version + "\\n" + process.execPath'],
      { timeout: 8_000, windowsHide: true },
      (err, out) => {
        const [version = '', path = ''] = err ? [] : out.trim().split(/\r?\n/);
        if (goodNode(version) && path) resolve({ path, env: {} });
        else resolve({ path: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } });
      },
    );
  });
}

/** A log to write to; started over when it is big. */
export function openLog(file) {
  mkdirSync(dirname(file), { recursive: true });
  let big = false;
  try {
    big = statSync(file).size > 5_000_000;
  } catch {
    // The first start.
  }
  return openSync(file, big ? 'w' : 'a');
}

/** Letting go makes it finish its writes and stop; forced only when it hangs. */
export function letGo(child) {
  return new Promise((resolve) => {
    const force = setTimeout(() => child.kill(), 15_000);
    child.once('exit', () => {
      clearTimeout(force);
      resolve();
    });
    if (child.connected) child.disconnect();
  });
}

/** How many tasks run in a program of ours right now; 0 when it can't say soon. */
export function busyIn(child, patience = 1_500) {
  if (!child?.connected) return Promise.resolve(0);
  return new Promise((resolve) => {
    const done = (count) => {
      clearTimeout(timer);
      child.off('message', hear);
      resolve(count);
    };
    const hear = (msg) => msg?.type === 'busy' && done(Number(msg.count) || 0);
    const timer = setTimeout(done, patience, 0);
    child.on('message', hear);
    child.send({ type: 'busy' }, (err) => err && done(0));
  });
}

/**
 * A one-time link to choose a new password (D250), made in this computer's own data. The answer
 * comes back between the two programs only: never printed, never in the log.
 */
export async function resetOn(entry, email) {
  const node = await findNode();
  return new Promise((resolve) => {
    const child = spawn(node.path, [entry, 'reset-password', ...(email ? ['--', email] : [])], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true,
      // Time for the person to type their password when the computer asks (D251).
      timeout: 5 * 60_000,
      env: { ...process.env, ...node.env, WORKLYN_DESKTOP: '1' },
    });
    child.once('message', resolve);
    child.once('error', () => resolve(null));
    child.once('exit', () => resolve(null));
  });
}

/** Our own server: started again after a crash, and stopped cleanly with the app. */
export class OwnServer {
  #child = null;
  #stopping = false;
  #crashes = [];

  constructor({ entry, logFile, onReady, onGone }) {
    Object.assign(this, { entry, logFile, onReady, onGone });
  }

  get running() {
    return this.#child !== null;
  }

  async start({ team }) {
    this.#stopping = false;
    const node = await findNode();
    if (this.#stopping || this.#child) return;
    const log = openLog(this.logFile);
    const child = spawn(
      node.path,
      [this.entry, 'start', '--no-open', '--supervised', '--host', team ? '0.0.0.0' : '127.0.0.1'],
      {
        stdio: ['ignore', log, log, 'ipc'],
        windowsHide: true,
        env: {
          ...process.env,
          ...node.env, // Also says how it is updated.
          WORKLYN_DESKTOP: process.windowsStore
            ? 'store'
            : process.platform === 'linux'
              ? 'linux'
              : '1',
          NO_COLOR: '1',
        },
      },
    );
    closeSync(log);
    this.#child = child;
    let ready = false;
    child.on('message', (msg) => {
      if (msg?.type !== 'ready') return;
      ready = true;
      this.onReady({ url: msg.url, setupUrl: msg.setupUrl ?? null });
    });
    child.on('error', () => {
      if (child.pid) return;
      this.#child = null;
      this.onGone({ asked: false });
    });
    // Not 'close': after letting go of the child that one never comes.
    child.on('exit', (code) => {
      this.#child = null;
      if (this.#stopping) return;
      const crashes = ready && code !== 0 ? afterCrash(this.#crashes, Date.now()) : null;
      if (!crashes) return this.onGone({ asked: ready && code === 0 });
      this.#crashes = crashes;
      setTimeout(() => !this.#stopping && void this.start({ team }), 2_000);
    });
  }

  busy() {
    return busyIn(this.#child);
  }

  stop() {
    this.#stopping = true;
    return this.#child ? letGo(this.#child) : Promise.resolve();
  }
}
