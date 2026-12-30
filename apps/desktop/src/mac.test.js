import { expect, it } from 'vitest';
import { macKeys, macMenu } from './mac.js';
import { menuOf } from './menu.js';

const does = Object.fromEntries(
  ['press', 'quick', 'settings', 'choose', 'quit', 'zoom', 'about'].map((n) => [n, () => n]),
);
const menu = (is) => macMenu(menuOf(does, is));
const labels = (m) => m.submenu.map((i) => i.label ?? i.role ?? '-');

it('has the menus a Mac app has, with the app’s own first', () => {
  const all = menu({ desk: true, connected: true, terminal: true });
  expect(all.map((m) => m.label ?? m.role)).toEqual([
    'Worklyn',
    'File',
    'Edit',
    'View',
    'windowMenu',
    'Help',
  ]);
  expect(labels(all[0])).toEqual([
    'About Worklyn',
    '-',
    'Settings…',
    '-',
    'hide',
    'hideOthers',
    'unhide',
    '-',
    'Quit Worklyn',
  ]);
  expect(all[0].submenu.at(-1)).toMatchObject({ accelerator: 'Cmd+Q', click: does.quit });
  expect(labels(all[2])).toContain('paste');
  for (const m of all.filter((x) => x.submenu)) {
    expect(labels(m).join(' ')).not.toMatch(/^-|- -|-$/);
    if (m.label !== 'Worklyn') expect(labels(m)).not.toContain('Quit Worklyn');
  }
});

it('uses Command, and leaves macOS its own keys', () => {
  expect(macKeys('Ctrl+T')).toBe('Cmd+T');
  expect(macKeys('Ctrl+`')).toBe('Ctrl+`');
  expect(macKeys('Alt+Left')).toBe('Cmd+[');
  expect(macKeys('F5')).toBe('Cmd+R');
  expect(macKeys(null)).toBeNull();
});

it('closes the window where there is no tab', () => {
  expect(labels(menu({ desk: true })[1])).toContain('Close tab');
  expect(labels(menu({ desk: false })[1])).toContain('close');
});
