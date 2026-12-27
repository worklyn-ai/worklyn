import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cliName,
  forgetRunning,
  isAlive,
  isSupervisorCommand,
  pidFromLsof,
  pidFromNetstat,
  readRecord,
  recordRunning,
  runningOn,
  stopRequested,
  stopWorklyn,
} from './running.js';

describe('finding a running Worklyn (D178)', () => {
  it('reads the listening process from netstat and lsof', () => {
    const netstat = [
      '  Proto  Local Address          Foreign Address        State           PID',
      '  TCP    127.0.0.1:15690        0.0.0.0:0              LISTENING       111',
      '  TCP    127.0.0.1:5690         127.0.0.1:50000        ESTABLISHED     222',
      '  TCP    0.0.0.0:5690           0.0.0.0:0              LISTENING       333',
    ].join('\r\n');
    expect(pidFromNetstat(netstat, 5690)).toBe(333);
    expect(pidFromNetstat(netstat, 5691)).toBeNull();
    expect(pidFromLsof('4242\n')).toBe(4242);
    expect(pidFromLsof('')).toBeNull();
  });

  it("tells a server's supervisor from the server and from a worker", () => {
    expect(isSupervisorCommand('node C:\\npx\\node_modules\\worklyn\\dist\\worklyn.js start')).toBe(
      true,
    );
    expect(isSupervisorCommand('node /repo/packages/cli/dist/index.js')).toBe(false);
    expect(isSupervisorCommand('node worklyn.js start --supervised')).toBe(false);
    expect(isSupervisorCommand('node worklyn.js worker --server http://x')).toBe(false);
  });

  it('names the command the way the person started it', () => {
    expect(cliName({ npm_command: 'exec' })).toBe('npx worklyn');
    expect(cliName({ npm_lifecycle_event: 'worklyn' })).toBe('pnpm worklyn');
    expect(cliName({})).toBe('worklyn');
  });
});

describe('worklyn stop (D178)', () => {
  let dir: string;
  let child: ChildProcess | null = null;
  afterEach(() => {
    if (child?.pid && isAlive(child.pid)) child.kill('SIGKILL');
    child = null;
    rmSync(dir, { recursive: true, force: true });
  });

  /** A stand-in server that answers like a Worklyn, as a separate process. */
  async function fakeWorklyn(honorsStop = false): Promise<{ pid: number; port: number }> {
    // Like a real server (D178), it can leave when asked through its data folder's stop file.
    const watch = honorsStop
      ? `setInterval(() => { try { if (require('fs').readFileSync(${JSON.stringify(join(dir, 'server.stop'))}, 'utf8').trim() === String(process.pid)) process.exit(0); } catch {} }, 100);`
      : '';
    child = spawn(
      process.execPath,
      [
        '-e',
        `${watch} require('http').createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ status: 'ok', version: '9.9.9', uptimeSeconds: 1 })); }).listen(0, '127.0.0.1', function () { console.log(this.address().port); });`,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    const port = await new Promise<number>((resolve) =>
      child!.stdout!.once('data', (d: Buffer) => resolve(Number(String(d).trim()))),
    );
    return { pid: child.pid!, port };
  }

  it('asks the server its data folder recorded to stop, and forgets it', async () => {
    dir = mkdtempSync(join(tmpdir(), 'worklyn-stop-'));
    const { pid, port } = await fakeWorklyn(true);
    recordRunning(dir, { pid, supervisor: null, port, version: '9.9.9', service: false });
    expect(readRecord(dir)?.pid).toBe(pid);

    const started = Date.now();
    const result = await stopWorklyn({ dataDir: dir, port: 1, waitMs: 10_000 });
    expect(result).toEqual({ kind: 'stopped', port, version: '9.9.9' });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(isAlive(pid)).toBe(false);
    expect(readRecord(dir)).toBeNull();
    expect(stopRequested(dir, pid)).toBe(false);
  });

  it('finds the server that already uses a data folder, also an older one (D242)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'worklyn-stop-'));
    expect(await runningOn(dir)).toBeNull();
    const { pid, port } = await fakeWorklyn();
    recordRunning(dir, { pid, supervisor: null, port, version: '9.9.9', service: false });
    expect(await runningOn(dir)).toMatchObject({ port, version: '9.9.9' });
    // Left by one that is gone.
    recordRunning(dir, { pid, supervisor: null, port: 1, version: '9.9.9', service: false });
    expect(await runningOn(dir)).toBeNull();
  });

  it('stops a server that does not answer the request in time', async () => {
    dir = mkdtempSync(join(tmpdir(), 'worklyn-stop-'));
    const { pid, port } = await fakeWorklyn();
    recordRunning(dir, { pid, supervisor: null, port, version: '9.9.9', service: false });

    const result = await stopWorklyn({ dataDir: dir, port: 1, waitMs: 1_000 });
    expect(result).toEqual({ kind: 'stopped', port, version: '9.9.9' });
    expect(isAlive(pid)).toBe(false);
    expect(readRecord(dir)).toBeNull();
  });

  it('leaves the background service to `service uninstall`', async () => {
    dir = mkdtempSync(join(tmpdir(), 'worklyn-stop-'));
    const { pid, port } = await fakeWorklyn();
    recordRunning(dir, { pid, supervisor: null, port, version: '9.9.9', service: true });
    expect(await stopWorklyn({ dataDir: dir, port })).toEqual({ kind: 'service', port });
    expect(isAlive(pid)).toBe(true);
  });

  it('never stops a process that does not answer as a Worklyn', async () => {
    dir = mkdtempSync(join(tmpdir(), 'worklyn-stop-'));
    // An old file whose pid is now another program (this test process).
    recordRunning(dir, {
      pid: process.pid,
      supervisor: null,
      port: 1,
      version: '',
      service: false,
    });
    expect(await stopWorklyn({ dataDir: dir, port: 1 })).toEqual({ kind: 'none' });
    forgetRunning(dir, process.pid);
    expect(readRecord(dir)).toBeNull();
  });
});
