import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  installSteps,
  launchdPlist,
  runSteps,
  serviceSpec,
  systemdUnit,
  uninstallSteps,
  windowsLauncher,
  winArg,
} from './service.js';

const TOKEN = 'wkr_secret_value';
const worker = (home = '/home/me') =>
  serviceSpec(
    'worker',
    ['worker', '--server', 'http://192.168.1.20:5690', '--service'],
    {
      PATH: '/usr/bin',
      WORKLYN_TOKEN_FILE_NOT: 'x',
      WORKLYN_WORKER_TOKEN_FILE: `${home}/.worklyn-service/worker/token`,
    },
    { node: '/usr/bin/node', script: '/opt/worklyn/dist/worklyn.js', home },
  );

describe('background service (D143)', () => {
  it('starts the same Worklyn at sign-in on every platform', () => {
    const spec = worker();
    expect(launchdPlist(spec)).toContain('<string>http://192.168.1.20:5690</string>');
    expect(launchdPlist(spec)).toContain('<key>KeepAlive</key>');
    expect(systemdUnit(spec)).toContain(
      'ExecStart="/usr/bin/node" "/opt/worklyn/dist/worklyn.js" "worker" "--server" "http://192.168.1.20:5690" "--service"',
    );
    expect(systemdUnit(spec)).toContain('Restart=always');
    expect(windowsLauncher(spec)).toContain('shell.Run');
  });

  it('keeps the credential in a private file, never in the service definition', () => {
    const steps = installSteps(worker(), 'linux', { home: '/home/me', token: TOKEN });
    const tokenFile = steps.find((s) => s.kind === 'file' && s.path.endsWith('token'));
    expect(tokenFile).toMatchObject({ content: TOKEN, private: true });
    for (const s of steps) {
      if (s.kind === 'file' && s !== tokenFile) expect(s.content).not.toContain(TOKEN);
      if (s.kind === 'run') expect(s.args.join(' ')).not.toContain(TOKEN);
    }
  });

  it('uses each platform’s own service manager', () => {
    const cmds = (p: NodeJS.Platform) =>
      installSteps(worker(), p, { home: '/home/me', uid: 501, user: 'PC\\me' })
        .filter((s) => s.kind === 'run')
        .map((s) => (s.kind === 'run' ? s.command : ''));
    expect(cmds('darwin')).toEqual(['launchctl', 'launchctl']);
    expect(cmds('linux')).toEqual(['systemctl', 'systemctl']);
    expect(cmds('win32')).toEqual(['schtasks', 'schtasks']);
    expect(uninstallSteps(worker(), 'linux', { home: '/home/me' }).at(-1)).toMatchObject({
      kind: 'remove',
    });
  });

  it('quotes Windows arguments with spaces and quotes', () => {
    expect(winArg('C:\\Program Files\\nodejs\\node.exe')).toBe(
      '"C:\\Program Files\\nodejs\\node.exe"',
    );
    expect(winArg('plain')).toBe('plain');
    expect(winArg('say "hi"')).toBe('"say \\"hi\\""');
    expect(winArg('C:\\dir with space\\')).toBe('"C:\\dir with space\\\\"');
  });

  it('only describes what it would do with --dry-run', () => {
    const home = mkdtempSync(join(tmpdir(), 'worklyn-svc-'));
    const spec = worker(home);
    const done = runSteps(installSteps(spec, 'linux', { home, token: TOKEN }), true);
    expect(done[0]).toContain('only you can read it');
    expect(existsSync(join(home, '.worklyn-service'))).toBe(false);
  });
});
