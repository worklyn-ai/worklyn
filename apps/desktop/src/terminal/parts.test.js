import { expect, it } from 'vitest';
import { atWork, envFor, heightFor, jetbrains, localFolder, shellsOf } from './parts.js';

const folder = () => ({ isDirectory: () => true });

it('opens folders of this computer only, never a network address', () => {
  expect(localFolder('C:/work/app', folder, 'win32')).toBe('C:\\work\\app');
  expect(localFolder('C:', folder, 'win32')).toBe('C:\\');
  const asked = [];
  const stat = (p) => (asked.push(p), folder());
  for (const bad of [
    '\\\\evil\\share',
    '//evil/share',
    '\\\\?\\UNC\\evil\\share',
    '\\\\.\\pipe\\x',
    '/etc',
    'work',
    'C:work',
    'C:\\a"b',
    'C:\\a\nb',
    '',
    null,
    {},
  ])
    expect(localFolder(bad, stat, 'win32')).toBeNull();
  // Not even looked at: that alone would send this person's sign-in.
  expect(asked).toEqual([]);
});

it('is no folder when it is a file or is gone', () => {
  expect(localFolder('C:\\a.txt', () => ({ isDirectory: () => false }), 'win32')).toBeNull();
  expect(
    localFolder(
      'C:\\gone',
      () => {
        throw new Error('ENOENT');
      },
      'win32',
    ),
  ).toBeNull();
});

it('offers the shells that are there', () => {
  const env = { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' };
  expect(shellsOf(env, (f) => !f.includes('pwsh'), 'win32').map((s) => s.id)).toEqual([
    'powershell',
    'cmd',
    'bash',
  ]);
  expect(shellsOf(env, () => false, 'win32')).toEqual([]);
});

it("keeps the person's settings, not the app's own", () => {
  const env = envFor({ PATH: 'x', ELECTRON_RUN_AS_NODE: '1', WORKLYN_DESKTOP_DIR: 'y' });
  expect(env).toMatchObject({ PATH: 'x', TERM_PROGRAM: 'Worklyn' });
  expect(env).not.toHaveProperty('ELECTRON_RUN_AS_NODE');
  expect(env).not.toHaveProperty('WORKLYN_DESKTOP_DIR');
});

it('leaves room for Worklyn above', () => {
  expect(heightFor(undefined, 600)).toBe(280);
  expect(heightFor(5_000, 600)).toBe(600);
  expect(heightFor(10, 600)).toBe(120);
  expect(heightFor(300, 40)).toBe(120);
});

it('finds the newest IntelliJ, and none when there is none', () => {
  const disk = {
    'C:\\PF\\JetBrains': ['IntelliJ IDEA 2025.3', 'IntelliJ IDEA 2026.1', 'WebStorm 2026.1'],
    'C:\\PF\\JetBrains\\IntelliJ IDEA 2025.3\\bin': ['idea64.exe'],
    'C:\\PF\\JetBrains\\IntelliJ IDEA 2026.1\\bin': ['idea64.exe'],
  };
  const list = (dir) => disk[dir] ?? [];
  const env = { ProgramFiles: 'C:\\PF' };
  expect(jetbrains('idea', env, list)).toBe(
    'C:\\PF\\JetBrains\\IntelliJ IDEA 2026.1\\bin\\idea64.exe',
  );
  expect(jetbrains('webstorm', env, list)).toBeNull();
});

it('knows folders and shells on Linux', () => {
  expect(localFolder('/home/a/../b/app', folder, 'linux')).toBe('/home/b/app');
  for (const bad of ['//server/share', 'work', '~/work', 'C:\\work', '/a\nb', ''])
    expect(localFolder(bad, folder, 'linux')).toBeNull();
  const ids = (env, there) => shellsOf(env, there, 'linux').map((s) => s.id);
  expect(ids({ SHELL: '/usr/bin/zsh' }, () => true)).toEqual(['zsh', 'bash', 'fish']);
  // On a Mac they are login shells, as in its own Terminal: that is where PATH is made.
  expect(shellsOf({}, (f) => f !== '/usr/bin/fish', 'darwin')).toMatchObject([
    { id: 'zsh', args: ['-l'] },
    { id: 'bash', args: ['-l'] },
  ]);
  expect(ids({ SHELL: 'evil' }, (f) => f === '/bin/sh')).toEqual(['sh']);
});

it('tells a shell that runs something from one that waits (D241)', () => {
  expect(atWork('C:\\Windows\\System32\\cmd.exe', [1])).toBe(false);
  expect(atWork('C:\\Windows\\System32\\cmd.exe', [1, 2])).toBe(true);
  expect(atWork('C:\\Program Files\\Git\\bin\\bash.exe', [1, 2])).toBe(false);
  expect(atWork('C:\\Program Files\\Git\\bin\\bash.exe', [1, 2, 3])).toBe(true);
  expect(atWork('C:\\Windows\\System32\\cmd.exe', [])).toBe(false);
  if (process.platform === 'win32') return;
  expect(atWork('/bin/bash', 'bash')).toBe(false);
  expect(atWork('/bin/zsh', '-zsh')).toBe(false);
  expect(atWork('/bin/bash', 'node')).toBe(true);
});
