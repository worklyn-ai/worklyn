import { expect, it } from 'vitest';
import { freshenPath } from './fresh-path.js';

const printed = (value: string) =>
  `\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_EXPAND_SZ    ${value}\r\n\r\n`;

it('adds the folders Windows got since Worklyn was started, at the end (D241)', async () => {
  const env: NodeJS.ProcessEnv = {
    PATH: 'C:\\Windows;C:\\Tools',
    USERPROFILE: 'C:\\Users\\dara',
  };
  const read = async (key: string) =>
    key.startsWith('HKCU')
      ? printed('c:\\tools\\;%UserProfile%\\agy\\bin;relative;%NOPE%\\x;C:\\Gone')
      : printed('C:\\Program Files\\GitHub CLI');
  const there = async (path: string) => path !== 'C:\\Gone';
  await freshenPath(env, 'win32', read, there);
  const wanted = 'C:\\Windows;C:\\Tools;C:\\Program Files\\GitHub CLI;C:\\Users\\dara\\agy\\bin';
  expect(env.PATH).toBe(wanted);
  // Again: nothing twice.
  await freshenPath(env, 'win32', read, there);
  expect(env.PATH).toBe(wanted);
  // No answer from Windows changes nothing.
  await freshenPath(env, 'win32', async () => '', there);
  expect(env.PATH).toBe(wanted);
});

it('adds the usual install folders that exist on Linux and macOS (D241)', async () => {
  const env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/usr/local/bin', HOME: '/home/dara' };
  await freshenPath(env, 'linux', undefined, async (path) => path === '/home/dara/.opencode/bin');
  expect(env.PATH).toBe('/usr/bin:/usr/local/bin:/home/dara/.opencode/bin');
});
