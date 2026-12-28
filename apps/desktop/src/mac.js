// What a Mac does differently (D255). No Electron here, so it can be tested.

/** These stay as they are: Command with them belongs to macOS itself. */
const KEPT = new Set(['Ctrl+`', 'Ctrl+Shift+Space']);
const OWN = {
  'Alt+Left': 'Cmd+[',
  'Alt+Right': 'Cmd+]',
  F5: 'Cmd+R',
  F11: 'Ctrl+Cmd+F',
};
export const macKeys = (keys) =>
  !keys || KEPT.has(keys) ? keys : (OWN[keys] ?? keys.replace('Ctrl+', 'Cmd+'));

/**
 * The menu at the top of the screen, from the one every system has (menu.js). A Mac wants the
 * app's own entries first, and Copy and Paste only work anywhere when they are in it.
 */
export function macMenu(menu) {
  const all = menu.flatMap((m) => m.submenu);
  const own = (label, keys) => ({
    ...all.find((i) => i.label === label),
    ...(keys && { accelerator: keys }),
  });
  const moved = new Set(['Settings', 'Quit Worklyn', 'About Worklyn']);
  const line = { type: 'separator' };
  const [file, ...rest] = menu.map((m) => ({
    label: m.label,
    submenu: tidy(m.submenu.filter((i) => !moved.has(i.label))).map((i) => {
      if (!i.accelerator) return i;
      // On other screens than the desktop's there is no tab to close, so it is the window.
      if (i.label === 'Close tab' && i.enabled === false) return { role: 'close' };
      return { ...i, accelerator: macKeys(i.accelerator) };
    }),
  }));
  return [
    {
      label: 'Worklyn',
      submenu: [
        own('About Worklyn'),
        line,
        { ...own('Settings', 'Cmd+,'), label: 'Settings…' },
        line,
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        line,
        own('Quit Worklyn', 'Cmd+Q'),
      ],
    },
    file,
    ...rest.slice(0, -1),
    { role: 'windowMenu' },
    ...rest.slice(-1),
  ];
}

/** No lines at the ends, and never two together. */
const tidy = (items) =>
  items.filter(
    (i, n) =>
      i.type !== 'separator' ||
      (n > 0 &&
        items[n - 1].type !== 'separator' &&
        items.slice(n).some((x) => x.type !== 'separator')),
  );
