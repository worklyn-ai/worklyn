import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openAtLogin, opensAtLogin, pathIn, shellPath } from './linux.js';

it("finds PATH in what a person's shell prints around it", () => {
  const mark = '__worklyn_path__';
  expect(pathIn(`Welcome!\n${mark}/home/a/.local/bin:/usr/bin\n${mark}bye`)).toBe(
    '/home/a/.local/bin:/usr/bin',
  );
  expect(pathIn(`${mark}/usr/bin\nsomething else\n${mark}`)).toBeNull();
  expect(pathIn('nothing')).toBeNull();
  expect(pathIn(`${mark}${mark}`)).toBeNull();
});

it('keeps PATH as it is without a shell to ask', async () => {
  expect(await shellPath({})).toBeNull();
  expect(await shellPath({ SHELL: 'bash' })).toBeNull();
  expect(await shellPath({ SHELL: join(tmpdir(), 'no-such-shell') })).toBeNull();
});

it('starts with the computer only while the person wants it', () => {
  const env = { XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'worklyn-autostart-')) };
  expect(opensAtLogin(env)).toBe(false);
  openAtLogin(true, '/home/a/My apps/Worklyn$1.AppImage', env);
  expect(opensAtLogin(env)).toBe(true);
  expect(readFileSync(join(env.XDG_CONFIG_HOME, 'autostart', 'worklyn.desktop'), 'utf8')).toContain(
    'Exec="/home/a/My apps/Worklyn\\\\$1.AppImage" --hidden\n',
  );
  openAtLogin(false, '', env);
  openAtLogin(false, '', env);
  expect(opensAtLogin(env)).toBe(false);
});
