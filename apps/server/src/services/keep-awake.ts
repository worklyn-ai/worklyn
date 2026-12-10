import { spawn, type ChildProcess } from 'node:child_process';
import type { Kysely } from 'kysely';
import type { Database } from '@worklyn/db';
import { silentLogger, type Logger } from '@worklyn/shared/log';

/**
 * Keeps this computer from going to sleep while agents are working (D94): the server is on
 * it, so if it sleeps every machine's tasks stop reaching home. The screen may still turn
 * off, and closing the lid or choosing Sleep still works: this only stops idle sleep.
 *
 * Uses what the system already has: SetThreadExecutionState through PowerShell on Windows,
 * caffeinate on macOS, systemd-inhibit on Linux. Each helper also exits by itself if this
 * process dies, so a crash never leaves the computer awake for good.
 */
export class KeepAwake {
  private timer: NodeJS.Timeout | undefined;
  private helper: ChildProcess | null = null;
  private unavailable = false;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly log: Logger = silentLogger,
    private readonly checkMs = 15_000,
  ) {}

  start() {
    this.timer = setInterval(() => void this.check(), this.checkMs);
    void this.check();
  }

  stop() {
    clearInterval(this.timer);
    this.release(false);
  }

  private async check() {
    try {
      const row = await this.db
        .selectFrom('executions')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .where('status', 'in', ['leased', 'running'])
        .executeTakeFirst();
      if (Number(row?.n ?? 0) > 0) this.hold();
      else this.release(true);
    } catch {
      /* the database is closing; try again next time */
    }
  }

  private hold() {
    if (this.helper || this.unavailable) return;
    const command = helperCommand(process.pid);
    if (!command) {
      this.unavailable = true;
      return;
    }
    const child = spawn(command[0]!, command.slice(1), { stdio: 'ignore', windowsHide: true });
    child.on('error', () => {
      // Not installed here (e.g. no systemd): stay quiet and don't try again.
      this.unavailable = true;
      if (this.helper === child) this.helper = null;
      this.log.debug('Could not keep this computer awake: no sleep helper found');
    });
    child.on('exit', () => {
      if (this.helper === child) this.helper = null;
    });
    this.helper = child;
    this.log.info('Agents are working: keeping this computer awake until they finish');
  }

  private release(announce: boolean) {
    if (!this.helper) return;
    this.helper.kill();
    this.helper = null;
    if (announce) this.log.info('Agents are done: this computer may sleep again');
  }
}

function helperCommand(pid: number): string[] | null {
  switch (process.platform) {
    case 'win32':
      return [
        'powershell.exe',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        // ES_CONTINUOUS | ES_SYSTEM_REQUIRED, held until this helper exits; it exits when
        // Worklyn does.
        `$s=Add-Type -Name P -Namespace W -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);';` +
          `[void]$s::SetThreadExecutionState([uint32]2147483649);` +
          `while (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 20 }`,
      ];
    case 'darwin':
      return ['caffeinate', '-i', '-w', String(pid)];
    case 'linux':
      return [
        'systemd-inhibit',
        '--what=idle:sleep',
        '--who=Worklyn',
        '--why=AI agents are working',
        '--mode=block',
        'tail',
        `--pid=${pid}`,
        '-f',
        '/dev/null',
      ];
    default:
      return null;
  }
}
