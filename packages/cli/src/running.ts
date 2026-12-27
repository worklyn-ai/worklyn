import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Which Worklyn server runs from a data folder, so `worklyn stop` can find it later (D178). A
 * Worklyn can outlive the terminal that started it: Ctrl+C in some terminals, or closing a
 * window, stops only the launcher, and the server keeps the port and the database.
 */
export interface RunningServer {
  /** The server process. */
  pid: number;
  /** The crash supervisor that restarts it (D94), stopped first so it doesn't. */
  supervisor: number | null;
  port: number;
  version: string;
  /** Started by the background service: `worklyn service uninstall server` stops it. */
  service: boolean;
}

const fileIn = (dataDir: string) => join(dataDir, 'server.json');
const stopFileIn = (dataDir: string) => join(dataDir, 'server.stop');

/**
 * Ask a running server to shut down cleanly. Windows has no signal another process can send
 * (a kill cuts it off mid-write), so the server checks for this file, holding its pid.
 */
export function requestStop(dataDir: string, pid: number): void {
  writeFileSync(stopFileIn(dataDir), String(pid));
}

export function stopRequested(dataDir: string, pid: number): boolean {
  try {
    return readFileSync(stopFileIn(dataDir), 'utf8').trim() === String(pid);
  } catch {
    return false;
  }
}

export function clearStopRequest(dataDir: string): void {
  rmSync(stopFileIn(dataDir), { force: true });
}

export function recordRunning(dataDir: string, server: RunningServer): void {
  try {
    writeFileSync(fileIn(dataDir), JSON.stringify(server, null, 2));
  } catch {
    /* only a help for `worklyn stop` */
  }
}

/** Forget it on a clean stop, unless another server wrote the file since. */
export function forgetRunning(dataDir: string, pid: number): void {
  if (readRecord(dataDir)?.pid === pid) rmSync(fileIn(dataDir), { force: true });
}

export function readRecord(dataDir: string): RunningServer | null {
  try {
    const value = JSON.parse(readFileSync(fileIn(dataDir), 'utf8')) as Partial<RunningServer>;
    if (typeof value.pid !== 'number' || typeof value.port !== 'number') return null;
    return {
      pid: value.pid,
      supervisor: typeof value.supervisor === 'number' ? value.supervisor : null,
      port: value.port,
      version: typeof value.version === 'string' ? value.version : '',
      service: value.service === true,
    };
  } catch {
    return null;
  }
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The Worklyn answering on this port of this PC, if it is one (any version). */
export async function worklynOnPort(port: number): Promise<{ version: string } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { status?: unknown; version?: unknown };
    return body.status === 'ok' && typeof body.version === 'string'
      ? { version: body.version }
      : null;
  } catch {
    return null;
  }
}

/** The other server that uses this data folder and answers now, if there is one (D242). */
export async function runningOn(dataDir: string): Promise<RunningServer | null> {
  const record = readRecord(dataDir);
  if (!record || record.pid === process.pid || !isAlive(record.pid)) return null;
  return (await worklynOnPort(record.port)) ? record : null;
}

/** The process listening on a TCP port, from `netstat -ano` (Windows). */
export function pidFromNetstat(output: string, port: number): number | null {
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols[0] !== 'TCP' || cols[3] !== 'LISTENING') continue;
    if (cols[1]?.endsWith(`:${port}`)) return Number(cols[4]) || null;
  }
  return null;
}

/** The process listening on a TCP port, from `lsof -t` (macOS, Linux). */
export function pidFromLsof(output: string): number | null {
  const first = output.split(/\s+/).find(Boolean);
  return first ? Number(first) || null : null;
}

function run(command: string, args: string[]): string {
  try {
    return execFileSync(command, args, { stdio: 'pipe', windowsHide: true }).toString();
  } catch (err) {
    // lsof exits 1 when nothing matches; its output still says so.
    return String((err as { stdout?: Buffer }).stdout ?? '');
  }
}

function pidOnPort(port: number): number | null {
  return process.platform === 'win32'
    ? pidFromNetstat(run('netstat', ['-ano', '-p', 'TCP']), port)
    : pidFromLsof(run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']));
}

/** A process's parent and its command line. */
function parentOf(pid: number): { pid: number; command: string } | null {
  if (process.platform === 'win32') {
    const out = run('powershell', [
      '-NoProfile',
      '-Command',
      `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { $q = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)"; if ($q) { "$($q.ProcessId)"; $q.CommandLine } }`,
    ]).split(/\r?\n/);
    const parent = Number(out[0]);
    return parent ? { pid: parent, command: out.slice(1).join(' ') } : null;
  }
  const parent = Number(run('ps', ['-o', 'ppid=', '-p', String(pid)]).trim());
  if (!parent) return null;
  return { pid: parent, command: run('ps', ['-o', 'command=', '-p', String(parent)]).trim() };
}

/** Is this the supervisor of a Worklyn server (`worklyn start`, without `--supervised`)? */
export function isSupervisorCommand(command: string): boolean {
  return /worklyn/i.test(command) && !/--supervised/.test(command) && !/\bworker\b/.test(command);
}

export type StopResult =
  | { kind: 'none' }
  | { kind: 'service'; port: number }
  | { kind: 'stopped'; port: number; version: string }
  | { kind: 'failed'; port: number; pid: number };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Stop the Worklyn server of this data folder, or the one on this port. Only ever a process
 * that answers as a Worklyn: a pid in an old file may belong to something else by now.
 */
export async function stopWorklyn(opts: {
  dataDir: string;
  port: number;
  waitMs?: number;
}): Promise<StopResult> {
  const record = readRecord(opts.dataDir);
  const port = record && isAlive(record.pid) ? record.port : opts.port;
  const running = await worklynOnPort(port);
  if (!running) return { kind: 'none' };
  if (record?.port === port && record.service) return { kind: 'service', port };

  const waitMs = opts.waitMs ?? 20_000;
  let pid: number | null;
  let supervisor: number | null = null;
  if (record?.port === port && isAlive(record.pid)) {
    pid = record.pid;
    supervisor =
      record.supervisor !== null && isAlive(record.supervisor) ? record.supervisor : null;
    // A server that recorded itself shuts down cleanly when asked; its supervisor follows.
    requestStop(opts.dataDir, pid);
    const asked = Date.now() + waitMs;
    while (isAlive(pid) && Date.now() < asked) await sleep(250);
    clearStopRequest(opts.dataDir);
    if (!isAlive(pid)) {
      forgetRunning(opts.dataDir, pid);
      return { kind: 'stopped', port, version: running.version };
    }
  } else {
    // Started by a Worklyn that kept no file (an older version): find it by its port.
    pid = pidOnPort(port);
    const parent = pid ? parentOf(pid) : null;
    if (parent && isSupervisorCommand(parent.command)) supervisor = parent.pid;
  }
  if (!pid) return { kind: 'failed', port, pid: 0 };

  // The supervisor first, or it starts the server again. On macOS and Linux this lets it stop
  // the server cleanly; on Windows the server goes with it.
  const ask = supervisor ?? pid;
  try {
    process.kill(ask, 'SIGTERM');
  } catch {
    /* already gone */
  }
  const deadline = Date.now() + waitMs;
  while (isAlive(pid) && Date.now() < deadline) await sleep(250);
  if (isAlive(pid)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* gone meanwhile */
    }
    await sleep(500);
  }
  if (isAlive(pid)) return { kind: 'failed', port, pid };
  forgetRunning(opts.dataDir, pid);
  return { kind: 'stopped', port, version: running.version };
}

/** How the person started this CLI, to repeat it in hints: npx, pnpm (source) or installed. */
export function cliName(env: NodeJS.ProcessEnv = process.env): string {
  if (env.npm_command === 'exec') return 'npx worklyn';
  if (env.npm_lifecycle_event === 'worklyn') return 'pnpm worklyn';
  return 'worklyn';
}
