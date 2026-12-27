// The app's menu (D232): what every Windows program has, with Worklyn's own keys beside it.

/** A Worklyn key, pressed for the person: the screens already know what each one does. */
const KEYS = {
  newTab: { key: 't', ctrlKey: true },
  search: { key: 'k', ctrlKey: true },
  closeTab: { key: 'w', ctrlKey: true },
  sidebar: { key: 'b', ctrlKey: true },
  today: { key: 'j', ctrlKey: true },
  back: { key: 'ArrowLeft', altKey: true },
  forward: { key: 'ArrowRight', altKey: true },
};

/**
 * @param on what to do: press(key), and one function per other entry
 * @param is what is there now: desk (the desktop's screens), connected (any Worklyn at all),
 *   terminal (someone is signed in, so the terminal can open)
 */
export function menuOf(on, is) {
  // Shown only: the screens or the window itself listen for the keys.
  const item = (label, accelerator, click, enabled = true) => ({
    label,
    click,
    enabled,
    ...(accelerator && { accelerator, registerAccelerator: false }),
  });
  const press = (label, accelerator, name) =>
    item(label, accelerator, () => on.press(KEYS[name]), is.desk);
  const line = { type: 'separator' };
  return [
    {
      label: 'File',
      submenu: [
        press('New tab', 'Ctrl+T', 'newTab'),
        item('Quick ask', 'Ctrl+Shift+Space', on.quick, is.desk),
        press('Search', 'Ctrl+K', 'search'),
        line,
        press('Close tab', 'Ctrl+W', 'closeTab'),
        line,
        item('Settings', null, on.settings, is.connected),
        item('Switch workspace…', null, on.choose),
        line,
        item('Quit Worklyn', null, on.quit),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        line,
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        press('Side menu', 'Ctrl+B', 'sidebar'),
        press('Bottom bar', 'Ctrl+J', 'today'),
        item('Terminal', 'Ctrl+`', on.terminal, is.terminal),
        line,
        press('Back', 'Alt+Left', 'back'),
        press('Forward', 'Alt+Right', 'forward'),
        line,
        item('Bigger', 'Ctrl+=', () => on.zoom(0.5)),
        item('Smaller', 'Ctrl+-', () => on.zoom(-0.5)),
        item('Normal size', 'Ctrl+0', () => on.zoom(0)),
        line,
        item('Full screen', 'F11', on.fullScreen),
        item('Reload', 'F5', on.reload),
      ],
    },
    {
      label: 'Help',
      submenu: [
        item('Guide', null, () => on.site('https://www.worklyn.team/docs')),
        item('What is new', null, () => on.site('https://www.worklyn.team/changelog')),
        item('Report a problem', null, () =>
          on.site('https://github.com/worklyn-ai/worklyn/issues'),
        ),
        line,
        item('Show the log', null, on.log),
        item('About Worklyn', null, on.about),
      ],
    },
  ];
}

const ROLES = {
  undo: ['Undo', 'Ctrl+Z'],
  redo: ['Redo', 'Ctrl+Y'],
  cut: ['Cut', 'Ctrl+X'],
  copy: ['Copy', 'Ctrl+C'],
  paste: ['Paste', 'Ctrl+V'],
  selectAll: ['Select all', 'Ctrl+A'],
};

/** The same menu for the screens to draw in their own style; null is a line. */
export const forPage = (menu) =>
  menu.map((m) => ({
    label: m.label,
    items: m.submenu.map((i, n) => {
      if (i.type === 'separator') return null;
      const [label, keys] = i.role ? ROLES[i.role] : [i.label, i.accelerator ?? null];
      return { id: `${m.label}.${n}`, label, keys, enabled: i.enabled !== false };
    }),
  }));

/** The entry with this id, when it may be chosen now. */
export function entryOf(menu, id) {
  const [label, n] = String(id).split('.');
  const entry = menu.find((m) => m.label === label)?.submenu[Number(n)];
  return entry && entry.type !== 'separator' && entry.enabled !== false ? entry : null;
}
