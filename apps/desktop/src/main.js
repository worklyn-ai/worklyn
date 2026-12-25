// The Worklyn desktop app (D232): a window, an icon near the clock and Quick ask, around the
// screens the server delivers. Pages get no rights on this computer beyond preload.cjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeTheme,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import { boundsOn, isOwn, isPlace, outsideOf, parseAddress } from './logic.js';
import { entryOf, forPage, menuOf } from './menu.js';
import { TerminalPanel } from './terminal/panel.js';
import { hasDesk, healthOf, OwnServer, runningHere } from './server.js';

const here = dirname(fileURLToPath(import.meta.url));
const ICON = join(here, '..', 'assets', 'worklyn.ico');
const START = join(here, 'start', 'index.html');
const PRELOAD = join(here, 'preload.cjs');
const QUICK_KEYS = 'Control+Shift+Space';
const QUICK_REST_MS = 5 * 60_000;
const BAR = 44;
/** How long the logo needs to draw itself when the app opens. */
const DRAW_MS = 1_900;

if (process.env.WORKLYN_DESKTOP_DIR) app.setPath('userData', process.env.WORKLYN_DESKTOP_DIR);
app.setAppUserModelId('team.worklyn.desktop');
app.enableSandbox();
/** The installer asks an open Worklyn to quit; with none open there is nothing to do. */
const LEAVE = '--quit';
if (!app.requestSingleInstanceLock() || process.argv.includes(LEAVE)) app.exit(0);

const FILE = join(app.getPath('userData'), 'settings.json');
/** mode: 'here' | 'team' | null; address: the team's; team: teammates may open this one. */
let settings = { mode: null, address: null, team: false, bounds: null, max: false, dark: true };
try {
  settings = { ...settings, ...JSON.parse(readFileSync(FILE, 'utf8')) };
} catch {
  // The first start.
}
const save = (change) => {
  Object.assign(settings, change);
  try {
    writeFileSync(FILE, JSON.stringify(settings, null, 2));
  } catch {
    // Only means it asks again next time.
  }
};

let win = null;
let quick = null;
let tray = null;
let quitting = false;
/** Quit without asking: the person already said so in the installer. */
let agreed = false;
let quickRest = null;
let terminal = null;
/** When the person last clicked or pressed something in the window. */
let lastInput = 0;
let quickKeys = false;
/** The Worklyn this app shows now. */
let origin = null;
let desk = false;
let retry = null;
let setupHash = '';
/** The logo's first drawing is not cut short; after that nothing waits. */
let drawn = Promise.resolve();

const logFile = join(app.getPath('userData'), 'logs', 'server.log');
const own = new OwnServer({
  entry: join(here, '..', 'server', 'worklyn.js'),
  logFile,
  onReady: ({ url, setupUrl }) => {
    // The one-time link to make the owner's account, for the person at this computer.
    setupHash = setupUrl ? new URL(setupUrl).hash : '';
    void connect(new URL(url).origin);
  },
  onGone: ({ asked }) => {
    origin = null;
    showStart(asked ? 'stopped' : 'failed');
  },
});

const colours = (dark) => ({
  color: '#00000000',
  symbolColor: dark ? '#b4b4b4' : '#555555',
  height: BAR - 1,
});
/** Menus in the same colours. Someone who follows Windows must go on hearing from Windows. */
const menusLook = (dark, system) => {
  nativeTheme.themeSource = system ? 'system' : dark ? 'dark' : 'light';
};
const back = (dark) => (dark ? '#080808' : '#f0f0f0');

/* ---------------------------------- what it shows ---------------------------------- */

function showStart(state) {
  clearTimeout(retry);
  if (!win) return;
  setBuilds(false);
  void win.loadFile(START, {
    query: { state, address: settings.address ?? '', look: settings.dark ? 'dark' : 'light' },
  });
  // The team's computer may just be starting: look again by itself.
  if (state === 'offline') {
    retry = setTimeout(async () => {
      if (await healthOf(settings.address)) void begin();
      else if (win?.webContents.getURL().includes('state=offline')) showStart('offline');
    }, 6_000);
  }
}

async function begin() {
  clearTimeout(retry);
  buildTray();
  showStart(settings.mode ? 'starting' : 'choose');
  if (settings.mode === 'team' && settings.address) {
    if (await healthOf(settings.address)) return connect(settings.address);
    return showStart('offline');
  }
  if (settings.mode !== 'here') return;
  const running = await runningHere();
  if (running) return connect(running);
  await own.start({ team: settings.team });
}

async function connect(to, path = null) {
  origin = to;
  desk = await hasDesk(to);
  dropQuick();
  await drawn;
  if (!win || origin !== to) return;
  if (isStart(win.webContents.getURL())) {
    await win.webContents.executeJavaScript('window.leave()').catch(() => undefined);
  }
  const place = path ?? `${desk ? '/desktop' : '/'}${setupHash}`;
  setupHash = '';
  await win.loadURL(to + place).catch(() => undefined);
}

const isStart = (url) => url.split('?')[0] === pathToFileURL(START).href;

/** Show a place inside Worklyn, in the window that is there. */
function goTo(path) {
  reveal();
  if (!origin) return;
  if (desk && new URL(win.webContents.getURL()).pathname === '/desktop')
    win.webContents.send('open', path);
  else void win.loadURL(origin + path).catch(() => undefined);
}

/* ------------------------------------- windows ------------------------------------- */

const safe = { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false };

/** 0 is back to normal. */
const zoom = (contents, by) =>
  contents.setZoomLevel(by ? Math.max(-2, Math.min(3, contents.getZoomLevel() + by)) : 0);

/** Pages stay on their own server; everything else opens where it belongs, or nowhere. */
function guard(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (outsideOf(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  const leave = (event, url) => {
    if (isOwn(url, origin)) return;
    event.preventDefault();
    const where = outsideOf(url);
    if (where === 'program') void shell.openExternal(url);
    else if (where === 'web') signIn(url);
  };
  contents.on('will-navigate', leave);
  contents.on('will-redirect', (event, url, _inPlace, mainFrame) => mainFrame && leave(event, url));
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('context-menu', (_event, at) => {
    const items = at.isEditable
      ? [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }]
      : [
          ...(at.selectionText.trim() ? [{ role: 'copy' }] : []),
          ...(outsideOf(at.linkURL) === 'web'
            ? [{ label: 'Open in the browser', click: () => shell.openExternal(at.linkURL) }]
            : []),
        ];
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
  // Without a menu bar, these keys are ours to give.
  let altAlone = false;
  contents.on('blur', () => (altAlone = false));
  contents.on('before-input-event', (event, key) => {
    // Alt by itself, or F10, opens the menu, as in other Windows programs.
    if (key.type === 'keyUp') {
      if (key.key === 'Alt' && altAlone && contents === win?.webContents) openMenu();
      altAlone = false;
      return;
    }
    if (key.type !== 'keyDown') return;
    altAlone = key.key === 'Alt' && !key.control && !key.shift;
    const k = key.key.toLowerCase();
    if (key.control && key.code === 'Backquote' && contents === win?.webContents) {
      if (!builds) return;
      if (key.shift) terminal.start({});
      toggleTerminal();
    } else if (k === 'f10' && contents === win?.webContents) openMenu();
    else if (k === 'f11' && contents === win?.webContents) win.setFullScreen(!win.isFullScreen());
    else if (k === 'f5' || (key.control && key.shift && k === 'r')) contents.reload();
    else if (key.control && key.shift && k === 'i') contents.toggleDevTools();
    else if (key.control && !key.alt && (k === '=' || k === '+')) zoom(contents, 0.5);
    else if (key.control && !key.alt && k === '-') zoom(contents, -0.5);
    else if (key.control && k === '0') zoom(contents, 0);
    else return;
    event.preventDefault();
  });
}

/** Signing in to another service: its own window, without our bridge, showing whose page it is. */
function signIn(url) {
  const w = new BrowserWindow({
    parent: win,
    width: 560,
    height: 760,
    icon: ICON,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const title = () => w.setTitle(`Sign in: ${new URL(w.webContents.getURL() || url).host}`);
  w.on('page-title-updated', (event) => {
    event.preventDefault();
    title();
  });
  w.webContents.setWindowOpenHandler(({ url: u }) => {
    if (outsideOf(u) === 'web') void shell.openExternal(u);
    return { action: 'deny' };
  });
  // Its answer comes back to our server, which then shows a page of Worklyn: that is for us.
  w.webContents.on('did-navigate', (_event, u) => {
    title();
    if (!isOwn(u, origin)) return;
    void win.loadURL(u).catch(() => undefined);
    w.close();
  });
  void w.loadURL(url).catch(() => undefined);
}

/**
 * The window's own buttons are in its top line, so what opens over a page (panels, dialogs, full
 * screen views) starts below it. Said here and not in the screens: older servers need it too.
 */
const overCss = (below) => `
  body > #root { height: calc(100% - ${below}px); }
  :where(body, [data-slot='sheet-content']) > .fixed {
    margin-top: ${BAR}px; margin-bottom: ${below}px; }
  body > .fixed.h-full { height: calc(100% - ${BAR + below}px); }
  body > :is([data-slot='dialog-content'], [data-slot='alert-dialog-content']) {
    margin-top: ${(BAR - below) / 2}px;
    ${below ? `max-height: calc(100% - ${BAR + below + 16}px); overflow-y: auto;` : ''} }
  [data-sonner-toaster][data-y-position='bottom'] { bottom: ${below + 24}px !important; }`;
/** The web's own screens (business people, invites) have no such line: they get one. */
const WEB_CSS = `
  html::before { content: ''; position: fixed; inset: 0 0 auto; height: ${BAR}px;
    -webkit-app-region: drag; }
  #root { position: fixed; inset: ${BAR}px 0 0; overflow: auto; transform: translateZ(0); }
  #root .h-screen { height: calc(100vh - ${BAR}px); }
  #root .min-h-screen { min-height: calc(100vh - ${BAR}px); }`;

function openWindow(show) {
  const saved = boundsOn(
    settings.bounds,
    screen.getAllDisplays().map((d) => d.workArea),
  );
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    ...saved,
    minWidth: 720,
    minHeight: 520,
    show: false,
    icon: ICON,
    title: 'Worklyn',
    backgroundColor: back(settings.dark),
    titleBarStyle: 'hidden',
    titleBarOverlay: colours(settings.dark),
    webPreferences: safe,
  });
  if (settings.max) win.once('show', () => win.maximize());
  win.once('ready-to-show', () => show && win.show());
  guard(win.webContents);
  win.webContents.on('input-event', (_event, input) => {
    if (/^(mouseDown|mouseUp|rawKeyDown|keyDown|keyUp|gestureTap)$/.test(input.type))
      lastInput = Date.now();
  });
  win.webContents.on('did-fail-load', (_event, code, _text, url, mainFrame) => {
    // -3: another page was asked for meanwhile.
    if (mainFrame && code !== -3 && isOwn(url, origin))
      showStart(settings.mode === 'team' ? 'offline' : 'stopped');
  });
  win.webContents.on('dom-ready', () => {
    const url = win.webContents.getURL();
    if (!isOwn(url, origin)) return;
    overKey = null;
    void leaveRoom();
    if (new URL(url).pathname !== '/desktop') void win.webContents.insertCSS(WEB_CSS);
  });
  const keep = () => {
    if (!win || win.isMinimized()) return;
    save({ bounds: win.getNormalBounds(), max: win.isMaximized() });
  };
  win.on('close', (event) => {
    keep();
    if (quitting) return;
    // It stays near the clock: the agents and Quick ask go on.
    event.preventDefault();
    win.hide();
    if (settings.told) return;
    save({ told: true });
    tray?.displayBalloon({
      iconType: 'none',
      title: 'Worklyn is still here',
      content: 'Find it near the clock. Right-click it to quit.',
    });
  });
  win.on('closed', () => (win = null));
  terminal = new TerminalPanel({ win, settings: () => settings, save, onCover });
  // Windows shuts down: let the server finish its writes.
  win.on('session-end', () => void own.stop());
}

/** Under the page is the terminal: everything in the page ends above it. One change at a time. */
let below = 0;
let overKey = null;
let leaving = null;
async function leaveRoom() {
  if (leaving) return leaving.then(leaveRoom);
  const page = win.webContents;
  leaving = (async () => {
    const old = overKey;
    overKey = await page.insertCSS(overCss(below));
    if (old) await page.removeInsertedCSS(old);
  })().catch(() => undefined);
  await leaving;
  leaving = null;
}
function onCover(px) {
  if (px === below) return;
  below = px;
  if (!isOwn(win.webContents.getURL(), origin)) return;
  void leaveRoom();
  win.webContents.send('below', px);
}

/** People who build have a terminal, on the desktop's screens. The page says who is there. */
let builds = false;
let wasOpen = false;
function setBuilds(yes) {
  if (builds === yes) return;
  builds = yes;
  if (!yes) {
    wasOpen = terminal.shown;
    terminal.hide();
  } else if (wasOpen) terminal.show();
}
const toggleTerminal = () => builds && terminal.toggle();

/** The menu as it is now, for the window or for the screens that draw it themselves. */
function menuNow() {
  const url = win.webContents.getURL();
  const connected = isOwn(url, origin);
  return menuOf(
    {
      press: (key) => win.webContents.send('press', key),
      quick: toggleQuick,
      settings: () => goTo('/settings'),
      choose: () => showStart('choose'),
      quit: () => app.quit(),
      zoom: (by) => zoom(win.webContents, by),
      fullScreen: () => win.setFullScreen(!win.isFullScreen()),
      reload: () => win.webContents.reload(),
      terminal: toggleTerminal,
      site: (address) => void shell.openExternal(address),
      log: () => shell.showItemInFolder(logFile),
      about: () => void about(),
    },
    { connected, builds, desk: connected && new URL(url).pathname === '/desktop' },
  );
}
function openMenu() {
  const url = win.webContents.getURL();
  if (desk && isOwn(url, origin) && new URL(url).pathname === '/desktop')
    return win.webContents.send('menu');
  Menu.buildFromTemplate(menuNow()).popup({ window: win, x: 8, y: BAR - 2 });
}

async function about() {
  const health = origin ? await healthOf(origin) : null;
  await dialog.showMessageBox(win, {
    title: 'About Worklyn',
    message: 'Worklyn',
    detail: `App ${app.getVersion()}\nServer ${health ? `${health.version}, ${origin}` : 'not connected'}\nElectron ${process.versions.electron}, Chrome ${process.versions.chrome}`,
    buttons: ['OK'],
  });
}

function reveal() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** One line over whatever you do. Kept ready after the first time, so it opens at once. */
function toggleQuick() {
  if (!origin || !desk) return reveal();
  if (quick?.isVisible()) return quick.hide();
  if (!quick) {
    quick = new BrowserWindow({
      width: 640,
      height: 420,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      icon: ICON,
      title: 'Quick ask',
      webPreferences: safe,
    });
    guard(quick.webContents);
    quick.on('blur', () => quick?.hide());
    // Not used for a while: give its memory back. What was typed is kept.
    quick.on('hide', () => {
      quickRest = setTimeout(dropQuick, QUICK_REST_MS);
    });
    quick.on('show', () => clearTimeout(quickRest));
    quick.once('ready-to-show', place);
    quick.webContents.on('did-fail-load', (_e, code) => {
      if (code === -3) return;
      dropQuick();
      reveal();
    });
    void quick.loadURL(`${origin}/desktop?quick`).catch(() => undefined);
    return;
  }
  place();
}
function dropQuick() {
  clearTimeout(quickRest);
  quick?.destroy();
  quick = null;
}
function place() {
  if (!quick) return;
  const { workArea: a } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  quick.setPosition(Math.round(a.x + (a.width - 640) / 2), Math.round(a.y + a.height * 0.24));
  quick.show();
  quick.focus();
}

/* ---------------------------------- near the clock ---------------------------------- */

async function changeTeam() {
  const team = !settings.team;
  if (team) {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title: 'Worklyn',
      message: 'Let teammates open this Worklyn?',
      detail:
        'People on your network can reach it and sign in. Their tasks can run on this computer, with your files and AI accounts. Do this only with people you trust.\n\nWorklyn starts again now. Running agents carry on afterwards.',
      buttons: ['Let them open it', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return buildTray();
  }
  save({ team });
  if (own.running) {
    showStart('starting');
    await own.stop();
  }
  void begin();
}

function buildTray() {
  if (!tray) {
    tray = new Tray(ICON);
    tray.setToolTip('Worklyn');
    tray.on('click', reveal);
  }
  const login = app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Worklyn', click: reveal },
      {
        label: 'Quick ask',
        click: toggleQuick,
        ...(quickKeys && { accelerator: QUICK_KEYS, registerAccelerator: false }),
      },
      { type: 'separator' },
      {
        label: 'Start with the computer',
        type: 'checkbox',
        checked: login,
        click: (item) =>
          app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] }),
      },
      ...(settings.mode === 'here'
        ? [
            {
              label: 'Teammates can open it',
              type: 'checkbox',
              checked: settings.team,
              // Another program's server keeps its own settings.
              enabled: own.running || !origin,
              click: () => void changeTeam(),
            },
          ]
        : []),
      { label: 'Use another Worklyn…', click: () => (reveal(), showStart('choose')) },
      { type: 'separator' },
      { label: 'Quit Worklyn', click: () => app.quit() },
    ]),
  );
}

/* ----------------------------------- who may ask ----------------------------------- */

const fromStart = (event) =>
  isStart(event.senderFrame?.url ?? '') && event.sender === win?.webContents;
const fromPage = (event) =>
  event.senderFrame === event.sender.mainFrame && isOwn(event.senderFrame.url, origin);

const onStart = (name, act) =>
  ipcMain.handle(`start:${name}`, (event, arg) => (fromStart(event) ? act(arg) : undefined));

onStart('here', () => {
  save({ mode: 'here' });
  void begin();
});
onStart('team', async (typed) => {
  const to = parseAddress(String(typed));
  if (!to) return 'This is not a web address.';
  if (!(await healthOf(to.origin))) return 'No Worklyn answers there. Check the address.';
  if (own.running) await own.stop();
  save({ mode: 'team', address: to.origin });
  buildTray();
  void connect(to.origin, to.path);
  return null;
});
onStart('again', () => void begin());
onStart('choose', () => showStart('choose'));
onStart('log', () => shell.showItemInFolder(logFile));

ipcMain.on('page:look', (event, dark, system) => {
  if (!fromPage(event) || event.sender !== win?.webContents) return;
  win.setTitleBarOverlay(colours(dark === true));
  win.setBackgroundColor(back(dark === true));
  menusLook(dark === true, system === true);
  if (settings.dark !== dark || settings.system !== system)
    save({ dark: dark === true, system: system === true });
});
ipcMain.handle('page:menu', (event) =>
  fromPage(event) && event.sender === win?.webContents ? forPage(menuNow()) : [],
);
ipcMain.on('page:choose', (event, id) => {
  // Only for a person: a page can't read what was copied, or quit, by itself.
  if (!byHand(event)) return;
  const entry = entryOf(menuNow(), id);
  if (entry?.role) win.webContents[entry.role]();
  else entry?.click();
});
ipcMain.on('page:open', (event, path) => {
  if (!fromPage(event) || !isPlace(path)) return;
  quick?.hide();
  goTo(path);
});
const byHand = (event) =>
  fromPage(event) &&
  event.sender === win?.webContents &&
  win.isFocused() &&
  Date.now() - lastInput < 1_500;
ipcMain.on('page:builds', (event, yes) => {
  if (!fromPage(event) || event.sender !== win?.webContents) return;
  win.webContents.send('below', below);
  setBuilds(yes === true);
});
ipcMain.on('page:terminal', (event, project) => {
  if (!builds || !byHand(event)) return;
  if (!project) return toggleTerminal();
  void terminal.startIn({
    key: `${origin} ${String(project.id).slice(0, 80)}`,
    name: String(project.name).slice(0, 80),
    folder: project.folder,
  });
});
ipcMain.on('page:hide-quick', (event) => fromPage(event) && quick?.hide());

/* -------------------------------------- life -------------------------------------- */

app.on('second-instance', (_event, argv) => {
  if (!argv.includes(LEAVE)) return reveal();
  agreed = true;
  app.quit();
});
app.on('window-all-closed', () => undefined);
app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  void (async () => {
    if (!agreed && (own.running || terminal?.count)) {
      const { response } = await dialog.showMessageBox({
        type: 'question',
        title: 'Worklyn',
        message: 'Quit Worklyn?',
        detail: [
          own.running && 'Agents on this computer stop. They carry on when you open it again.',
          terminal?.count && 'Your terminals close, with what runs in them.',
        ]
          .filter(Boolean)
          .join('\n'),
        buttons: ['Quit', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
      });
      if (response !== 0) return;
    }
    quitting = true;
    win?.hide();
    dropQuick();
    terminal?.end();
    tray?.destroy();
    await own.stop();
    app.quit();
  })();
});
app.on('will-quit', () => globalShortcut.unregisterAll());

void app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  menusLook(settings.dark, settings.system);
  const allowed = new Set(['notifications', 'clipboard-sanitized-write', 'fullscreen']);
  const { defaultSession } = session;
  defaultSession.setPermissionRequestHandler((_contents, what, answer, details) =>
    answer(allowed.has(what) && isOwn(details.requestingUrl, origin)),
  );
  defaultSession.setPermissionCheckHandler(
    (_contents, what, from) => allowed.has(what) && isOwn(from, origin),
  );
  quickKeys = globalShortcut.register(QUICK_KEYS, toggleQuick);
  const seen = !process.argv.includes('--hidden');
  openWindow(seen);
  if (seen && settings.mode) {
    drawn = new Promise((r) => win.once('show', () => setTimeout(r, DRAW_MS)));
  }
  void begin();
});
