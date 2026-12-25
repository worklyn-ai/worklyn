import { expect, it, vi } from 'vitest';
import { entryOf, forPage, menuOf } from './menu.js';

const all = (menu) => menu.flatMap((m) => m.submenu).filter((i) => i.label);

it('has what every Windows program has', () => {
  expect(menuOf({}, {}).map((m) => m.label)).toEqual(['File', 'Edit', 'View', 'Help']);
});

it('presses the key the screens already know', () => {
  const press = vi.fn();
  const items = all(menuOf({ press }, { desk: true, connected: true }));
  items.find((i) => i.label === 'Search').click();
  expect(press).toHaveBeenCalledWith({ key: 'k', ctrlKey: true });
  // The keys are shown, never taken twice.
  expect(items.filter((i) => i.accelerator).every((i) => i.registerAccelerator === false)).toBe(
    true,
  );
});

it('offers only what works now', () => {
  const off = all(menuOf({}, { desk: false, connected: false })).filter((i) => i.enabled === false);
  expect(off.map((i) => i.label)).toContain('Close tab');
  expect(off.map((i) => i.label)).toContain('Settings');
  expect(off.map((i) => i.label)).not.toContain('Quit Worklyn');
});

it('gives the screens the same menu to draw, and takes only what may be chosen', () => {
  const menu = menuOf({ press: vi.fn() }, { desk: true, connected: true });
  const page = forPage(menu);
  // Handed to a page as plain data.
  expect(structuredClone(page)).toEqual(page);
  const entries = page.flatMap((m) => m.items).filter(Boolean);
  expect(entries.every((e) => e.label && entryOf(menu, e.id))).toBe(true);
  expect(entryOf(menu, page[1].items.find((e) => e?.label === 'Paste').id).role).toBe('paste');
  for (const bad of ['', 'File', 'File.99', 'File.3', 'constructor.0', null])
    expect(entryOf(menu, bad)).toBeNull();
  const off = menuOf({}, { desk: false, connected: false });
  expect(entryOf(off, 'File.0')).toBeNull();
});
