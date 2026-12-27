import { expect, it } from 'vitest';
import { newestPath } from './path.js';

it('gives a new terminal the folders Windows got since the app was started (D241)', () => {
  const env = { Path: 'C:\\Windows;C:\\Tools', USERPROFILE: 'C:\\Users\\dara' };
  const read = (key) =>
    `\r\n${key}\r\n    Path    REG_EXPAND_SZ    c:\\tools\\;%USERPROFILE%\\agy\\bin;relative;%NOPE%\\x\r\n\r\n`;
  expect(newestPath(env, 'win32', read)).toEqual({
    Path: 'C:\\Windows;C:\\Tools;C:\\Users\\dara\\agy\\bin',
  });
  expect(newestPath(env, 'win32', () => '')).toEqual({ Path: env.Path });
  expect(newestPath({ PATH: '/usr/bin' }, 'linux', read)).toEqual({ PATH: '/usr/bin' });
});
