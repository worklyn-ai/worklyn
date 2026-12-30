// The Worklyn desktop app (D232): a window, an icon near the clock and Quick ask, around the
// screens the server delivers. Pages get no rights on this computer beyond preload.cjs.
import { readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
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
  Notification,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import {
  aboutServer,
  afterPageCrash,
  boundsOn,
  inStore,
  isOwn,
  isPlace,
  isWorkerToken,
  linkIn,
  outsideOf,
  parseAddress,
  quitQuestion,
  resetProblem,
} from './logic.js';
import { entryOf, forPage, menuOf } from './menu.js';
import { cleanName, hostOf, nameIn, placesFrom, placesMenu, withLend, withTeam } from './places.js';
import { TerminalPanel } from './terminal/panel.js';
import { hasDesk, healthOf, OwnServer, resetOn, runningHere } from './server.js';
import { LentWorker } from './worker.js';
import { openAtLogin, opensAtLogin, shellPath } from './linux.js';
import { macMenu } from './mac.js';

const here = dirname(fileURLToPath(import.meta.url));
const LINUX = process.platform === 'linux';
const MAC = process.platform === 'darwin';
const ICON = join(here, '..', 'assets', LINUX || MAC ? 'worklyn.png' : 'worklyn.ico');
/** A Mac draws it in the colour of its menu bar, and finds the sharper one beside it. */
const TRAY = MAC ? join(here, '..', 'assets', 'trayTemplate.png') : ICON;
const START = join(here, 'start', 'index.html');
const ABOUT = join(here, 'start', 'about.html');
const PRELOAD = join(here, 'preload.cjs');
const QUICK_KEYS = 'Control+Shift+Space';
const QUICK_REST_MS = 5 * 60_000;
const BAR = 44;
/** How long the logo needs to draw itself when the app opens. */
const DRAW_MS = 1_900;

if (process.env.WORKLYN_DESKTOP_DIR) app.setPath('userData', process.env.WORKLYN_DESKTOP_DIR);
/** Installed from the Microsoft Store (D237): Windows gives it its name, and updates it. */
const STORE = process.windowsStore === true;
if (!STORE) app.setAppUserModelId('team.worklyn.desktop');
app.enableSandbox();
/** The installer asks an open Worklyn to quit; with none open there is nothing to do. */
const LEAVE = '--quit';
if (!app.requestSingleInstanceLock() || process.argv.includes(LEAVE)) app.exit(0);

const FILE = join(app.getPath('userData'), 'settings.json');
/**
 * What it shows is mode ('here', 'team' or null) and address (the team's). own: this computer has
 * a Worklyn, which goes on while a team's is shown; team: teammates may open it. teams and lends:
 * see places.js; the credentials in lends are encrypted for this person by the system.
 */
let settings = { mode: null, address: null, team: false, bounds: null, max: false, dark: true };
try {
  settings = { ...settings, ...JSON.parse(readFileSync(FILE, 'utf8')) };
} catch {
  // The first start.
}
Object.assign(settings, placesFrom(settings));
const save = (change) => {
  Object.assign(settings, change);
  try {
    // Beside it first, on the disk for sure, then in its place: after a power cut it is the old
    // one or the new one, never an empty file that forgot every team (D256).
    writeFileSync(`${FILE}.new`, JSON.stringify(settings, null, 2), { flush: true });
    renameSync(`${FILE}.new`, FILE);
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
/** The one on this computer, once it answers. */
let ownOrigin = null;
/** Someone may choose again while the last choice still opens: only the newest counts. */
let turn = 0;
/** Shows the logo when opening takes a while. */
let slow = null;
/** The workers here, by the team's address. */
const workers = new Map();
let desk = false;
let retry = null;
let setupHash = '';
/** The logo's first drawing is not cut short; after that nothing waits. */
let drawn = Promise.resolve();

const logFile = join(app.getPath('userData'), 'logs', 'server.log');
/** From the Store, Windows keeps the app's files elsewhere: show where they really are. */
function showLog() {
  let file = logFile;
  try {
    file = realpathSync.native(logFile);
  } catch {
    // Nothing written yet.
  }
  shell.showItemInFolder(file);
}
const ENTRY = join(here, '..', 'server', 'worklyn.js');
const own = new OwnServer({
  entry: ENTRY,
  logFile,
  onReady: ({ url, setupUrl }) => {
    // The one-time link to make the owner's account, for the person at this computer.
    setupHash = setupUrl ? new URL(setupUrl).hash : '';
    ownOrigin = new URL(url).origin;
    if (settings.mode === 'here') void connect(ownOrigin);
  },
  onGone: ({ asked }) => {
    ownOrigin = null;
    if (settings.mode !== 'here') return;
    origin = null;
    showStart(asked ? 'stopped' : 'failed');
  },
});

const colours = (dark) => ({
  height: BAR - 1,
  // A Mac has its own colours for them.
  ...(!MAC && { color: '#00000000', symbolColor: dark ? '#b4b4b4' : '#555555' }),
});
/** Menus in the same colours. Someone who follows Windows must go on hearing from Windows. */
const menusLook = (dark, system) => {
  nativeTheme.themeSource = system ? 'system' : dark ? 'dark' : 'light';
};
const back = (dark) => (dark ? '#080808' : '#f0f0f0');

/* ---------------------------------- what it shows ---------------------------------- */

function showStart(state) {
  clearTimeout(retry);
  clearTimeout(slow);
  if (!win) return;
  setHasTerminal(false);
  void win.loadFile(START, {
    query: {
      state,
      address: settings.address ? nameIn(settings.teams, settings.address) : '',
      look: settings.dark ? 'dark' : 'light',
    },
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
  // Also when a team's is shown: its agents and its teammates go on.
  if (settings.own && settings.mode !== 'here') void startOwn();
  if (settings.mode) await show();
}

/** The Worklyn on this computer: where it is, or null while it still starts. */
async function startOwn() {
  if (own.running) return ownOrigin;
  const running = await runningHere();
  if (running) return (ownOrigin = running);
  await own.start({ team: settings.team });
  return null;
}

/** Open the Worklyn that was chosen. */
async function show(path = null) {
  const mine = ++turn;
  clearTimeout(retry);
  const { mode, address } = settings;
  const to = mode === 'here' ? await startOwn() : (await healthOf(address)) && address;
  if (mine !== turn) return;
  if (to) return connect(to, path);
  // Our own calls when it is ready.
  if (mode === 'here') return;
  origin = null;
  showStart('offline');
}

/** Change to another Worklyn: a team's address, or null for the one on this computer. */
async function switchTo(address, path = null) {
  await learnName();
  save(address ? { mode: 'team', address } : { mode: 'here', own: true });
  buildTray();
  reveal();
  // What is open stays until the next one is there; the logo only when that takes a while.
  clearTimeout(slow);
  slow = setTimeout(() => showStart('starting'), 500);
  await show(path);
}

/** What the Worklyn on screen is called, asked as the person signed in there. */
async function learnName() {
  const from = origin;
  if (!from) return;
  try {
    const res = await session.defaultSession.fetch(`${from}/api/auth/me`, {
      signal: AbortSignal.timeout(1_500),
    });
    const name = res.ok ? cleanName((await res.json())?.organization?.name) : null;
    if (!name) return;
    if (from === ownOrigin) {
      if (name !== settings.ownName) save({ ownName: name });
    } else if (settings.teams.some((t) => t.address === from && t.name !== name)) {
      save({ teams: withTeam(settings.teams, from, name) });
    }
  } catch {
    // It keeps the name it had.
  }
}

/** A team's Worklyn, new or known. The invite says what the team is called. */
async function joinTeam(to) {
  let name = null;
  if (to.path) {
    try {
      const res = await fetch(`${to.origin}/api/invites/${to.path.split('/')[2]}`, {
        signal: AbortSignal.timeout(4_000),
      });
      if (res.ok) name = (await res.json()).organizationName;
    } catch {
      // Then its address is its name.
    }
  }
  save({ teams: withTeam(settings.teams, to.origin, name) });
  await switchTo(to.origin, to.path);
}

/** Take a team off the list. Nothing changes on their side. */
async function removeTeam(address) {
  const name = nameIn(settings.teams, address);
  const lent = settings.lends.some((l) => l.address === address);
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    title: 'Worklyn',
    message: `Remove ${name} from this app?`,
    detail: `Your account there stays. To come back, join with the address again.${
      lent ? '\n\nThis computer also stops working for them.' : ''
    }`,
    buttons: ['Remove', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return;
  if (lent) void setLend(address, false);
  save({
    teams: settings.teams.filter((t) => t.address !== address),
    lends: settings.lends.filter((l) => l.address !== address),
  });
  if (settings.address !== address) return buildTray();
  save({ address: null, mode: null });
  if (settings.own) return switchTo(null);
  turn++;
  origin = null;
  buildTray();
  showStart('choose');
}

/* ------------------------- this computer works for a team ------------------------- */

function startWorker({ address, token }) {
  let plain;
  try {
    plain = safeStorage.decryptString(Buffer.from(token, 'base64'));
  } catch {
    return setLend(address, false);
  }
  const log = `worker-${hostOf(address).replace(/[^\w.-]/g, '_')}.log`;
  workers.set(
    address,
    new LentWorker({
      entry: ENTRY,
      logFile: join(dirname(logFile), log),
      address,
      token: plain,
      onRefused: (refused) => {
        setLend(address, false);
        const name = nameIn(settings.teams, address);
        new Notification({
          title: 'Worklyn',
          body: refused
            ? `${name} does not use this computer any more.`
            : `This computer stopped working for ${name}. The log says why.`,
        }).show();
      },
    }),
  );
}

function setLend(address, on) {
  const stopping = on ? null : workers.get(address)?.stop();
  if (!on) workers.delete(address);
  save({ lends: settings.lends.map((l) => (l.address === address ? { ...l, on } : l)) });
  const lend = settings.lends.find((l) => l.address === address);
  if (on && lend && !workers.has(address)) startWorker(lend);
  buildTray();
  return stopping;
}

/** A yes to a team's tasks on this computer; the person decides, never the page or the link. */
async function lend({ origin: address, worker: token }) {
  const name = nameIn(settings.teams, address);
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'Worklyn',
    message: `Let ${name} run work on this computer?`,
    detail: `Their agents run here while Worklyn is open, with your files and the AI accounts signed in on this computer. Say yes only to people you trust.\n\nAddress: ${address}\nYou can stop it any time from the icon near the clock.`,
    buttons: ['Let them', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return false;
  // Without a keyring, Linux would only scramble it, with a key everyone knows.
  if (
    !safeStorage.isEncryptionAvailable() ||
    (LINUX && safeStorage.getSelectedStorageBackend() === 'basic_text')
  ) {
    await dialog.showMessageBox(win, {
      type: 'info',
      title: 'Worklyn',
      message: 'This computer has no place to keep the link safe.',
      detail: LINUX
        ? 'Install a keyring (GNOME Keyring or KWallet), sign in to the computer again, and open the link once more.'
        : `${MAC ? 'macOS' : 'Windows'} could not encrypt it. Restart the computer and try again.`,
      buttons: ['OK'],
    });
    return false;
  }
  await workers.get(address)?.stop();
  workers.delete(address);
  const kept = safeStorage.encryptString(token).toString('base64');
  save({ lends: withLend(settings.lends, { address, token: kept, on: true }) });
  setLend(address, true);
  return true;
}

async function changeLend(address) {
  const lent = settings.lends.find((l) => l.address === address);
  if (!lent) return;
  if (!lent.on) return void setLend(address, true);
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: 'Worklyn',
    message: `Stop working for ${nameIn(settings.teams, address)}?`,
    detail:
      'A task that runs here now stops. Forget also deletes the link: to start again you need a new one.',
    buttons: ['Stop', 'Stop and forget', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (response === 2) return buildTray();
  void setLend(address, false);
  if (response === 1) save({ lends: settings.lends.filter((l) => l.address !== address) });
  buildTray();
}

/** "Open in the Worklyn app", from a browser. Any site can ask that, so the person says yes. */
async function openLink(to) {
  reveal();
  if (to.worker) {
    if (await lend(to)) showLent();
    return;
  }
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    title: 'Worklyn',
    message: `Open the Worklyn at ${hostOf(to.origin)}?`,
    detail: 'Open it only when you know who sent you the link.',
    buttons: ['Open', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) await joinTeam(to);
}

/** Someone with no Worklyn of their own sees what happens now; others stay where they are. */
const showLent = () => !settings.mode && showStart('lent');

const places = () =>
  placesMenu(settings, {
    go: (address) => void switchTo(address),
    join: () => (reveal(), showStart('team')),
    remove: (address) => (reveal(), void removeTeam(address)),
    lend: (address) => void changeLend(address),
  });

async function connect(to, path = null) {
  clearTimeout(slow);
  origin = to;
  setHasTerminal(false);
  desk = await hasDesk(to);
  dropQuick();
  await drawn;
  if (!win || origin !== to) return;
  if (isStart(win.webContents.getURL())) {
    await win.webContents.executeJavaScript('window.leave()').catch(() => undefined);
  }
  // The one-time link is only for our own: a team's page must never see it.
  const hash = to === ownOrigin ? setupHash : '';
  if (hash) setupHash = '';
  const place = path ?? `${desk ? '/desktop' : '/'}${hash}`;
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
    if (outsideOf(url)) void shell.openExternal(inStore(url, STORE));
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
      if (key.key === 'Alt' && altAlone && !MAC && contents === win?.webContents) openMenu();
      altAlone = false;
      return;
    }
    if (key.type !== 'keyDown') return;
    altAlone = key.key === 'Alt' && !key.control && !key.shift;
    const k = key.key.toLowerCase();
    const main = MAC ? key.meta : key.control;
    if (key.control && key.code === 'Backquote' && contents === win?.webContents) {
      if (!hasTerminal) return;
      if (key.shift) terminal.start({});
      toggleTerminal();
    } else if (k === 'f10' && !MAC && contents === win?.webContents) openMenu();
    else if (k === 'f11' && contents === win?.webContents) win.setFullScreen(!win.isFullScreen());
    else if (k === 'f5' || (main && key.shift && k === 'r')) contents.reload();
    else if (main && key.shift && k === 'i') contents.toggleDevTools();
    else if (main && !key.alt && (k === '=' || k === '+')) zoom(contents, 0.5);
    else if (main && !key.alt && k === '-') zoom(contents, -0.5);
    else if (main && k === '0') zoom(contents, 0);
    else return;
    event.preventDefault();
  });
}

/** Signing in to another service: its own window, without our bridge, showing whose page it is. */
function signIn(url) {
  const from = origin;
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
    if (!isOwn(u, from)) return;
    if (origin === from) void win.loadURL(u).catch(() => undefined);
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
    ...(MAC && { trafficLightPosition: { x: 14, y: (BAR - 14) / 2 } }),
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
  // The page broke or was closed for not answering (D252): the app itself goes on.
  win.webContents.on('render-process-gone', (_event, { reason }) => {
    if (reason === 'clean-exit' || quitting) return;
    const after = afterPageCrash(crashes, Date.now());
    crashes = after.crashes;
    if (!origin) return showStart('choose');
    if (after.next === 'stop') return showStart('broken');
    const fresh = after.next === 'fresh' && desk;
    void win
      .loadURL(`${origin}${desk ? '/desktop' : '/'}${fresh ? '?fresh' : ''}`)
      .catch(() => undefined);
  });
  win.on('unresponsive', () => void askReload());
  win.on('responsive', () => stuck?.abort());
  win.webContents.on('dom-ready', () => {
    const url = win.webContents.getURL();
    screenMenu();
    if (!isOwn(url, origin)) return;
    overKey = null;
    void learnName();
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
    if (MAC) return hideOnMac();
    win.hide();
    if (settings.told) return;
    save({ told: true });
    const title = 'Worklyn is still here';
    // Not every Linux desktop shows icons near the clock.
    if (LINUX)
      new Notification({
        title,
        body: 'Open it again from your apps. To quit it, choose File, Quit Worklyn.',
      }).show();
    else
      tray?.displayBalloon({
        iconType: 'none',
        title,
        content: 'Find it near the clock. Right-click it to quit.',
      });
  });
  win.on('closed', () => (win = null));
  terminal = new TerminalPanel({ win, settings: () => settings, save, onCover });
  // Windows shuts down: let the server finish its writes.
  win.on('session-end', () => {
    void own.stop();
    for (const w of workers.values()) void w.stop();
  });
}

/** As every Mac app does. One in full screen leaves that first, or its black screen stays. */
function hideOnMac() {
  if (!win.isFullScreen()) return win.hide();
  win.once('leave-full-screen', () => win?.hide());
  win.setFullScreen(false);
}

/** The page doesn't answer: wait for it, or open it again. The question goes when it answers. */
let crashes = [];
let stuck = null;
async function askReload() {
  if (stuck || !win?.isVisible()) return;
  stuck = new AbortController();
  const { response } = await dialog
    .showMessageBox(win, {
      type: 'warning',
      title: 'Worklyn',
      message: 'This page doesn’t answer.',
      detail: 'Your agents go on working. Reloading opens the page again.',
      buttons: ['Reload', 'Wait'],
      defaultId: 0,
      cancelId: 1,
      signal: stuck.signal,
    })
    .catch(() => ({ response: 1 }));
  const answered = stuck.signal.aborted;
  stuck = null;
  // A page this busy can't reload itself: it is closed, and opened again above.
  if (response === 0 && !answered) win?.webContents.forcefullyCrashRenderer();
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

/** Whoever is signed in has a terminal, on the desktop's screens. The page says so (D247). */
let hasTerminal = false;
let wasOpen = false;
function setHasTerminal(yes) {
  if (hasTerminal === yes) return;
  hasTerminal = yes;
  if (!yes) {
    wasOpen = terminal.shown;
    terminal.hide();
  } else if (wasOpen) terminal.show();
  screenMenu();
}
const toggleTerminal = () => hasTerminal && terminal.toggle();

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
      log: () => showLog(),
      about: () => void about(),
    },
    { connected, terminal: hasTerminal, desk: connected && new URL(url).pathname === '/desktop' },
  );
}
/** A Mac's menu is at the top of the screen, made again when what can be chosen changes. */
function screenMenu() {
  if (MAC && win) Menu.setApplicationMenu(Menu.buildFromTemplate(macMenu(menuNow())));
}
function openMenu() {
  const url = win.webContents.getURL();
  if (desk && isOwn(url, origin) && new URL(url).pathname === '/desktop')
    return win.webContents.send('menu');
  Menu.buildFromTemplate(menuNow()).popup({ window: win, x: 8, y: BAR - 2 });
}

/** A small window of its own (D245), without our bridge. */
let aboutWindow = null;
async function about() {
  if (aboutWindow) return aboutWindow.focus();
  const w = new BrowserWindow({
    parent: win,
    width: 440,
    height: 470,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    title: 'About Worklyn',
    icon: ICON,
    autoHideMenuBar: true,
    backgroundColor: back(settings.dark),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  aboutWindow = w;
  w.removeMenu();
  w.once('ready-to-show', () => w.show());
  w.on('closed', () => (aboutWindow = null));
  w.webContents.on('will-navigate', (event) => event.preventDefault());
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (outsideOf(url) === 'web') void shell.openExternal(url);
    return { action: 'deny' };
  });
  const at = origin;
  const health = at ? await healthOf(at) : null;
  if (w.isDestroyed()) return;
  await w
    .loadFile(ABOUT, {
      query: {
        look: settings.dark ? 'dark' : 'light',
        version: app.getVersion(),
        server: aboutServer(app.getVersion(), at, health, at === ownOrigin),
      },
    })
    .catch(() => undefined);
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
    quick.webContents.on('render-process-gone', () => dropQuick());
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
  if (!own.running) return buildTray();
  const shown = settings.mode === 'here';
  if (shown) showStart('starting');
  await own.stop();
  ownOrigin = null;
  if (shown) void begin();
  else void startOwn();
}

function buildTray() {
  if (!tray) {
    tray = new Tray(TRAY);
    tray.setToolTip('Worklyn');
    // On a Mac a click opens its menu.
    if (!MAC) tray.on('click', reveal);
  }
  const login = LINUX
    ? opensAtLogin()
    : !STORE && app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Worklyn', click: reveal },
      {
        label: 'Quick ask',
        click: toggleQuick,
        ...(quickKeys && { accelerator: QUICK_KEYS, registerAccelerator: false }),
      },
      { type: 'separator' },
      STORE
        ? {
            // An app from the Store is turned on in Windows' own list.
            label: 'Start with the computer…',
            click: () => void shell.openExternal('ms-settings:startupapps'),
          }
        : {
            label: 'Start with the computer',
            type: 'checkbox',
            checked: login,
            click: (item) =>
              LINUX
                ? openAtLogin(item.checked, process.env.APPIMAGE || process.execPath)
                : app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] }),
          },
      ...(settings.own
        ? [
            {
              label: 'Teammates can open it',
              type: 'checkbox',
              checked: settings.team,
              // Another program's server keeps its own settings.
              enabled: own.running || !ownOrigin,
              click: () => void changeTeam(),
            },
          ]
        : []),
      { label: 'Workspaces', submenu: places() },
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

onStart('here', () => void switchTo(null));
/** The start page is ours, so it may show the list. */
onStart('teams', () => ({
  own: settings.own ? (settings.ownName ?? '') : null,
  teams: settings.teams.map((t) => ({ ...t, host: hostOf(t.address) })),
}));
onStart('go', (address) => {
  if (settings.teams.some((t) => t.address === address)) void switchTo(address);
});
onStart('team', async (typed) => {
  const to = parseAddress(String(typed));
  if (!to) return 'This link or address is not complete.';
  if (!(await healthOf(to.origin))) return 'No Worklyn answers there. Check the address.';
  if (to.worker) {
    if (!(await lend(to))) return 'Nothing has changed.';
    if (settings.mode) void begin();
    else showLent();
    return null;
  }
  void joinTeam(to);
  return null;
});
onStart('again', () => void begin());
onStart('choose', () => showStart('choose'));
onStart('log', () => showLog());

ipcMain.on('page:look', (event, dark, system) => {
  if (!fromPage(event) || event.sender !== win?.webContents) return;
  if (!MAC) win.setTitleBarOverlay(colours(dark === true));
  win.setBackgroundColor(back(dark === true));
  menusLook(dark === true, system === true);
  if (settings.dark !== dark || settings.system !== system)
    save({ dark: dark === true, system: system === true });
});
ipcMain.handle('page:menu', (event) =>
  // A Mac has it at the top of the screen.
  !MAC && fromPage(event) && event.sender === win?.webContents ? forPage(menuNow()) : [],
);
ipcMain.on('page:choose', (event, id) => {
  // Only for a person: a page can't read what was copied, or quit, by itself.
  if (!byHand(event)) return;
  const entry = entryOf(menuNow(), id);
  if (entry?.role) win.webContents[entry.role]();
  else entry?.click();
});
ipcMain.on('page:workspaces', async (event, x, y) => {
  if (!byHand(event)) return;
  await learnName();
  const z = win.webContents.getZoomFactor();
  const at = [x, y].every(Number.isFinite) && { x: Math.round(x * z), y: Math.round(y * z) };
  Menu.buildFromTemplate(places()).popup({ window: win, ...at });
});
/** Only ever for the Worklyn on screen: a page can't name another one. */
ipcMain.handle('page:lend', (event, token) =>
  byHand(event) && isWorkerToken(token) ? lend({ origin, worker: token }) : false,
);
/** A forgotten password (D250): only for the Worklyn on this computer, and never a team's. */
const isHere = () => origin !== null && origin === ownOrigin;
ipcMain.handle(
  'page:can-reset',
  (event) => fromPage(event) && event.sender === win?.webContents && isHere(),
);
ipcMain.handle('page:reset', async (event, asked) => {
  if (!byHand(event) || !isHere()) return null;
  const email = String(asked).trim().slice(0, 200);
  const at = origin;
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'Worklyn',
    message: email ? `Choose a new password for ${email}?` : 'Choose a new password for the owner?',
    detail:
      'This computer first asks for your password or PIN. The account is then signed out everywhere, and AI tools connected with a token stop. Projects and data stay as they are.',
    buttons: ['Choose a new password', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return null;
  const result = await resetOn(ENTRY, email);
  const problem = resetProblem(result);
  // Another workspace may be on screen by now: it must never see the link.
  if (problem || origin !== at || !isHere()) return problem;
  void win
    .loadURL(`${at}${desk ? '/desktop' : '/'}#reset=${result.reset.token}`)
    .catch(() => undefined);
  return null;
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
  setHasTerminal(yes === true);
});
ipcMain.on('page:terminal', (event, project) => {
  if (!hasTerminal || !byHand(event)) return;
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
  const link = linkIn(argv);
  if (link) return void openLink(link);
  if (!argv.includes(LEAVE)) return reveal();
  agreed = true;
  app.quit();
});
app.on('window-all-closed', () => undefined);
// A Mac says these to the app that runs, and doesn't start it with them.
app.on('activate', reveal);
let early = null;
let ready = false;
app.on('open-url', (event, url) => {
  event.preventDefault();
  const link = linkIn([url]);
  if (!link) return;
  if (ready) void openLink(link);
  else early = link;
});
/** One question at a time, also when Quit is chosen again. */
let asking = false;
app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  if (asking && !agreed) return;
  void (async () => {
    if (!agreed) {
      asking = true;
      try {
        // Like any program, it just quits, unless that would stop something (D241).
        const [tasks, terminals] = await Promise.all([
          Promise.all([own, ...workers.values()].map((w) => w.busy())),
          terminal?.busy() ?? 0,
        ]);
        const detail = quitQuestion(
          tasks.reduce((sum, n) => sum + n, 0),
          terminals,
        );
        if (detail && !agreed) {
          const { response } = await dialog.showMessageBox({
            type: 'question',
            title: 'Worklyn',
            message: 'Quit Worklyn?',
            detail,
            buttons: ['Quit', 'Cancel'],
            defaultId: 0,
            cancelId: 1,
          });
          if (response !== 0) return;
        }
      } finally {
        asking = false;
      }
    }
    if (quitting) return;
    quitting = true;
    win?.hide();
    dropQuick();
    terminal?.end();
    tray?.destroy();
    await Promise.all([own.stop(), ...[...workers.values()].map((w) => w.stop())]);
    app.quit();
  })();
});
app.on('will-quit', () => globalShortcut.unregisterAll());

void app.whenReady().then(async () => {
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
  const seen =
    !process.argv.includes('--hidden') && !(MAC && app.getLoginItemSettings().wasOpenedAtLogin);
  openWindow(seen);
  if (seen && settings.mode) {
    drawn = new Promise((r) => win.once('show', () => setTimeout(r, DRAW_MS)));
  }
  screenMenu();
  if (LINUX || MAC) {
    // Shutting down: finish without a question.
    powerMonitor.on('shutdown', () => {
      agreed = true;
      app.quit();
    });
    // Before anything looks for Node, git or a coding AI.
    process.env.PATH = (await shellPath()) ?? process.env.PATH;
  }
  void begin();
  for (const l of settings.lends) if (l.on) startWorker(l);
  ready = true;
  const link = linkIn(process.argv) ?? early;
  if (link) void drawn.then(() => openLink(link));
});
