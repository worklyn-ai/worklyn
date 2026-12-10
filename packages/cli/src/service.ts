import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';

/*
 * Worklyn as a background service (D143): the server or a worker starts when you sign in to
 * your computer and keeps running without a terminal window. macOS uses a launchd agent, Linux a
 * systemd user unit, Windows a Task Scheduler task with a hidden launcher. Crashes and updates
 * are already handled inside Worklyn (it supervises itself); the service only keeps it started.
 */

export type ServiceKind = 'server' | 'worker';

export interface ServiceSpec {
  kind: ServiceKind;
  /** e.g. "dev.worklyn.server". */
  label: string;
  /** Node, and the Worklyn command line script it runs. */
  node: string;
  script: string;
  args: string[];
  /** Environment for the service (never the worker credential itself). */
  env: Record<string, string>;
  /** This service's own folder: launcher, credential file, log. */
  dir: string;
  logFile: string;
}

/** Where a service keeps its launcher, credential and log. */
export const serviceDir = (kind: ServiceKind, home = homedir()) =>
  join(home, '.worklyn-service', kind);

export const serviceLabel = (kind: ServiceKind) => `dev.worklyn.${kind}`;

/** The service for this kind: the same Node and Worklyn script that are running now. */
export function serviceSpec(
  kind: ServiceKind,
  args: string[],
  env: Record<string, string>,
  opts: { node?: string; script?: string; home?: string } = {},
): ServiceSpec {
  const dir = serviceDir(kind, opts.home);
  return {
    kind,
    label: serviceLabel(kind),
    node: opts.node ?? process.execPath,
    script: opts.script ?? realScript(),
    args,
    env,
    dir,
    logFile: join(dir, `${kind}.log`),
  };
}

function realScript(): string {
  const entry = process.argv[1]!;
  try {
    return realpathSync(entry);
  } catch {
    return entry;
  }
}

const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** macOS: a launchd agent that starts at sign-in and is started again if it stops. */
export function launchdPlist(spec: ServiceSpec): string {
  const args = [spec.node, spec.script, ...spec.args]
    .map((a) => `    <string>${xml(a)}</string>`)
    .join('\n');
  const env = Object.entries(spec.env)
    .map(([k, v]) => `    <key>${xml(k)}</key>\n    <string>${xml(v)}</string>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(spec.label)}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${env}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${xml(spec.logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(spec.logFile)}</string>
</dict>
</plist>
`;
}

/** Quote one argument for a systemd ExecStart line. */
const sd = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`;

/** Linux: a systemd user unit, started at sign-in and restarted if it stops. */
export function systemdUnit(spec: ServiceSpec): string {
  const env = Object.entries(spec.env)
    .map(([k, v]) => `Environment=${sd(`${k}=${v}`)}`)
    .join('\n');
  return `[Unit]
Description=Worklyn ${spec.kind}
After=network-online.target

[Service]
ExecStart=${[spec.node, spec.script, ...spec.args].map(sd).join(' ')}
${env}
Restart=always
RestartSec=10
StandardOutput=append:${spec.logFile}
StandardError=append:${spec.logFile}

[Install]
WantedBy=default.target
`;
}

/** Quote one argument for a Windows command line (CommandLineToArgvW rules). */
export function winArg(s: string): string {
  if (s && !/[\s"]/.test(s)) return s;
  return `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/**
 * Windows: a VBScript launcher that sets the environment and starts Worklyn with no window,
 * writing its output to the log. It waits for Worklyn, so the task sees it running.
 */
export function windowsLauncher(spec: ServiceSpec): string {
  const vb = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const env = Object.entries(spec.env)
    .map(([k, v]) => `env(${vb(k)}) = ${vb(v)}`)
    .join('\r\n');
  const command = `cmd.exe /d /s /c "${[spec.node, spec.script, ...spec.args].map(winArg).join(' ')} >> ${winArg(spec.logFile)} 2>&1"`;
  return [
    "' Worklyn background service (D143): starts Worklyn without a window.",
    'Set shell = CreateObject("WScript.Shell")',
    'Set env = shell.Environment("PROCESS")',
    env,
    `shell.Run ${vb(command)}, 0, True`,
    '',
  ].join('\r\n');
}

/** Windows: a Task Scheduler task that runs the launcher at sign-in and again if it ends. */
export function windowsTaskXml(spec: ServiceSpec, launcher: string, user: string): string {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Worklyn ${xml(spec.kind)} (starts at sign-in, no window)</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${xml(user)}</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${xml(user)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>999</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>wscript.exe</Command>
      <Arguments>//B //NoLogo ${xml(winArg(launcher))}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

/** A step of installing or removing a service: a file to write, or a command to run. */
export type Step =
  | { kind: 'file'; path: string; content: string; private?: boolean; utf16?: boolean }
  | { kind: 'run'; command: string; args: string[]; ignoreFailure?: boolean }
  | { kind: 'remove'; path: string };

const launchdPath = (spec: ServiceSpec, home = homedir()) =>
  join(home, 'Library', 'LaunchAgents', `${spec.label}.plist`);
const systemdPath = (spec: ServiceSpec, home = homedir()) =>
  join(home, '.config', 'systemd', 'user', `worklyn-${spec.kind}.service`);
const taskName = (spec: ServiceSpec) => `Worklyn ${spec.kind}`;

/** What installing a service does on this platform, in order. */
export function installSteps(
  spec: ServiceSpec,
  platform: NodeJS.Platform = process.platform,
  opts: { home?: string; uid?: number; user?: string; token?: string | null } = {},
): Step[] {
  const steps: Step[] = [];
  if (opts.token) {
    steps.push({ kind: 'file', path: join(spec.dir, 'token'), content: opts.token, private: true });
  }
  if (platform === 'darwin') {
    const path = launchdPath(spec, opts.home);
    const domain = `gui/${opts.uid ?? process.getuid?.() ?? 501}`;
    steps.push(
      { kind: 'file', path, content: launchdPlist(spec) },
      {
        kind: 'run',
        command: 'launchctl',
        args: ['bootout', `${domain}/${spec.label}`],
        ignoreFailure: true,
      },
      { kind: 'run', command: 'launchctl', args: ['bootstrap', domain, path] },
    );
  } else if (platform === 'win32') {
    const launcher = join(spec.dir, 'start.vbs');
    const taskXml = join(spec.dir, 'task.xml');
    const user = opts.user ?? `${process.env.USERDOMAIN ?? '.'}\\${userInfo().username}`;
    steps.push(
      { kind: 'file', path: launcher, content: windowsLauncher(spec) },
      { kind: 'file', path: taskXml, content: windowsTaskXml(spec, launcher, user), utf16: true },
      {
        kind: 'run',
        command: 'schtasks',
        args: ['/Create', '/TN', taskName(spec), '/XML', taskXml, '/F'],
      },
      { kind: 'run', command: 'schtasks', args: ['/Run', '/TN', taskName(spec)] },
    );
  } else {
    const path = systemdPath(spec, opts.home);
    steps.push(
      { kind: 'file', path, content: systemdUnit(spec) },
      { kind: 'run', command: 'systemctl', args: ['--user', 'daemon-reload'] },
      {
        kind: 'run',
        command: 'systemctl',
        args: ['--user', 'enable', '--now', `worklyn-${spec.kind}.service`],
      },
    );
  }
  return steps;
}

/** What removing a service does on this platform, in order. */
export function uninstallSteps(
  spec: ServiceSpec,
  platform: NodeJS.Platform = process.platform,
  opts: { home?: string; uid?: number } = {},
): Step[] {
  if (platform === 'darwin') {
    const domain = `gui/${opts.uid ?? process.getuid?.() ?? 501}`;
    return [
      {
        kind: 'run',
        command: 'launchctl',
        args: ['bootout', `${domain}/${spec.label}`],
        ignoreFailure: true,
      },
      { kind: 'remove', path: launchdPath(spec, opts.home) },
      { kind: 'remove', path: spec.dir },
    ];
  }
  if (platform === 'win32') {
    return [
      {
        kind: 'run',
        command: 'schtasks',
        args: ['/End', '/TN', taskName(spec)],
        ignoreFailure: true,
      },
      {
        kind: 'run',
        command: 'schtasks',
        args: ['/Delete', '/TN', taskName(spec), '/F'],
        ignoreFailure: true,
      },
      // The hidden Worklyn process keeps running after its task ends: stop it by its command line.
      {
        kind: 'run',
        command: 'powershell.exe',
        args: [
          '-NoProfile',
          '-Command',
          `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${spec.dir.replace(/'/g, "''")}*' -or $_.CommandLine -like '*worklyn* ${spec.kind === 'worker' ? 'worker' : 'start'}*--service*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`,
        ],
        ignoreFailure: true,
      },
      { kind: 'remove', path: spec.dir },
    ];
  }
  return [
    {
      kind: 'run',
      command: 'systemctl',
      args: ['--user', 'disable', '--now', `worklyn-${spec.kind}.service`],
      ignoreFailure: true,
    },
    { kind: 'remove', path: systemdPath(spec, opts.home) },
    { kind: 'run', command: 'systemctl', args: ['--user', 'daemon-reload'], ignoreFailure: true },
    { kind: 'remove', path: spec.dir },
  ];
}

/** How to ask the platform whether the service is running. */
export function statusCommand(
  spec: ServiceSpec,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } {
  if (platform === 'darwin') {
    return {
      command: 'launchctl',
      args: ['print', `gui/${process.getuid?.() ?? 501}/${spec.label}`],
    };
  }
  if (platform === 'win32') {
    return { command: 'schtasks', args: ['/Query', '/TN', taskName(spec), '/FO', 'LIST'] };
  }
  return { command: 'systemctl', args: ['--user', 'is-active', `worklyn-${spec.kind}.service`] };
}

/** Carry out steps (or only describe them with dryRun). Returns what was done, for the log. */
export function runSteps(steps: Step[], dryRun: boolean): string[] {
  const done: string[] = [];
  for (const step of steps) {
    if (step.kind === 'file') {
      done.push(`write ${step.path}${step.private ? ' (only you can read it)' : ''}`);
      if (dryRun) continue;
      mkdirSync(join(step.path, '..'), { recursive: true });
      writeFileSync(
        step.path,
        step.utf16 ? `\ufeff${step.content}` : step.content,
        step.utf16 ? 'utf16le' : 'utf8',
      );
      if (step.private && process.platform !== 'win32') chmodSync(step.path, 0o600);
    } else if (step.kind === 'remove') {
      done.push(`remove ${step.path}`);
      if (!dryRun && existsSync(step.path)) rmSync(step.path, { recursive: true, force: true });
    } else {
      done.push(`run ${step.command} ${step.args.join(' ')}`);
      if (dryRun) continue;
      try {
        execFileSync(step.command, step.args, { stdio: 'pipe', windowsHide: true });
      } catch (err) {
        if (!step.ignoreFailure) {
          const out = (err as { stderr?: Buffer }).stderr?.toString().trim();
          throw new Error(`${step.command} failed${out ? `: ${out}` : ''}`, { cause: err });
        }
      }
    }
  }
  return done;
}
