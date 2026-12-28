// The terminal under Worklyn (D233): the app's own page over the window's lower part. It is not
// part of the screens a server delivers, so no server can type in it or read it.
import { spawn } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, clipboard, dialog, ipcMain, shell, utilityProcess, WebContentsView } from 'electron';
import { envFor, heightFor, jetbrains, localFolder, shellsOf } from './parts.js';
import { newestPath } from './path.js';

const here = dirname(fileURLToPath(import.meta.url));
const PAGE = join(here, 'index.html');
const PAGE_URL = pathToFileURL(PAGE).href;
/** What stays of Worklyn above it, in pixels. */
const ABOVE = 220;

const WINDOWS = process.platform === 'win32';
const FOLDERS = { win32: 'File Explorer', darwin: 'Finder' };
const wt = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps', 'wt.exe');
/** Windows keeps it as a kind of link, which only counts as there when it isn't followed. */
const hasWt = () => {
  if (!WINDOWS) return false;
  try {
    return !!lstatSync(wt);
  } catch {
    return false;
  }
};
const list = (dir) => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};
const link = (scheme, folder) =>
  `${scheme}://file/${encodeURI(folder.replaceAll('\\', '/').replace(/^\//, '')).replace(/[?#]/g, encodeURIComponent)}`;
/** Starts a program on its own: it stays when Worklyn quits. */
const launch = (file, args, cwd) =>
  spawn(file, args, { cwd, env: envFor(process.env), detached: true, stdio: 'ignore' })
    .on('error', () => undefined)
    .unref();
/** Programs that can open the same folder, when this computer has them. */
const PLACES = [
  { id: 'wt', name: 'Windows Terminal', has: hasWt },
  { id: 'vscode', name: 'VS Code' },
  { id: 'cursor', name: 'Cursor' },
  { id: 'idea', name: 'IntelliJ IDEA', has: () => !!jetbrains('idea', process.env, list) },
  { id: 'webstorm', name: 'WebStorm', has: () => !!jetbrains('webstorm', process.env, list) },
  { id: 'folder', name: FOLDERS[process.platform] ?? 'Files', has: () => true },
];

export class TerminalPanel {
  #win;
  #settings;
  #save;
  #onCover;
  #view = null;
  #host = null;
  #ready = false;
  #queue = [];
  #next = 0;
  #shown = false;
  /** Every open terminal: what it runs, and the folder it started in. */
  #open = new Map();

  constructor({ win, settings, save, onCover }) {
    this.#win = win;
    this.#settings = settings;
    this.#save = save;
    this.#onCover = onCover;
    for (const event of ['resize', 'enter-full-screen', 'leave-full-screen'])
      win.on(event, () => this.#place());
    this.#listen();
  }

  get count() {
    return this.#open.size;
  }
  /** How many of them run something now, not just wait for a command (D241). */
  busy(patience = 1_500) {
    const host = this.#host;
    if (!host || !this.#open.size) return Promise.resolve(0);
    return new Promise((resolve) => {
      const done = (count) => {
        clearTimeout(timer);
        host.off('message', hear);
        resolve(count);
      };
      const hear = (m) => m?.type === 'busy' && done(m.count);
      const timer = setTimeout(done, patience, 0);
      host.on('message', hear);
      host.postMessage({ type: 'busy' });
    });
  }
  get shown() {
    return this.#shown;
  }
  get view() {
    return this.#view;
  }

  toggle() {
    if (this.#shown) this.hide();
    else this.show();
  }

  show() {
    this.#build();
    if (!this.#open.size) this.start({});
    this.#shown = true;
    this.#view.setVisible(true);
    this.#place();
    this.#view.webContents.focus();
    this.#tell('focus');
  }

  /** The shells go on; showing it again brings them back as they were. */
  hide() {
    if (!this.#shown) return;
    this.#shown = false;
    this.#view?.setVisible(false);
    this.#place();
    this.#win.webContents.focus();
  }

  /** A new terminal, with the shell used last. */
  start({ shell: wanted, folder, name }) {
    this.#build();
    const shells = shellsOf(process.env);
    const shell =
      shells.find((s) => s.id === wanted) ??
      shells.find((s) => s.id === this.#settings().shell) ??
      shells[0];
    if (!shell) return;
    if (wanted) this.#save({ shell: shell.id });
    const id = (this.#next += 1);
    const cwd = localFolder(folder) ?? homedir();
    this.#open.set(id, { folder: cwd });
    this.#tell('opened', { id, name: name || (folder ? basename(cwd) : shell.name), folder: cwd });
    this.#run().postMessage({
      type: 'open',
      id,
      file: shell.file,
      args: shell.args,
      cwd,
      env: { ...envFor(process.env), ...newestPath() },
      cols: 100,
      rows: 20,
    });
  }

  /** In a project's folder: one that is known, or the one the person picks, once. */
  async startIn({ key, name, folder }) {
    const known = localFolder(this.#settings().folders?.[key]) ?? localFolder(folder);
    let to = known;
    if (!to) {
      const picked = await dialog.showOpenDialog(this.#win, {
        title: `Where is ${name} on this computer?`,
        buttonLabel: 'Open the terminal here',
        properties: ['openDirectory'],
      });
      to = localFolder(picked.filePaths[0]);
      if (!to) return;
      this.#save({ folders: { ...this.#settings().folders, [key]: to } });
    }
    this.start({ folder: to, name });
    this.show();
  }

  end() {
    this.#host?.kill();
    this.#host = null;
    this.#open.clear();
  }

  #place() {
    const { width, height } = this.#win.getContentBounds();
    const tall = heightFor(this.#settings().terminal, height - ABOVE);
    if (this.#shown) this.#view.setBounds({ x: 0, y: height - tall, width, height: tall });
    this.#onCover(this.#shown ? tall : 0);
  }

  #tell(name, ...it) {
    if (this.#ready) this.#view.webContents.send(`term:${name}`, ...it);
    else this.#queue.push([name, ...it]);
  }

  #run() {
    if (this.#host) return this.#host;
    const host = utilityProcess.fork(join(here, 'host.js'), [], {
      serviceName: 'Worklyn terminal',
    });
    host.on('message', (m) => {
      if (m.type === 'data') this.#tell('data', m.id, m.text);
      else if (m.type === 'exit' && this.#open.delete(m.id))
        this.#tell('exit', m.id, m.code, m.error);
    });
    host.on('exit', () => {
      if (this.#host !== host) return;
      this.#host = null;
      for (const id of this.#open.keys()) this.#tell('exit', id, -1, 'The terminal stopped.');
      this.#open.clear();
    });
    return (this.#host = host);
  }

  #build() {
    if (this.#view) return;
    const view = new WebContentsView({
      webPreferences: {
        preload: join(here, 'bridge.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    this.#view = view;
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    this.#win.contentView.addChildView(view);
    const page = view.webContents;
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.on('will-navigate', (event) => event.preventDefault());
    page.on('before-input-event', (event, key) => {
      if (key.type !== 'keyDown' || !key.control || key.alt) return;
      if (key.code === 'Backquote') {
        if (key.shift) this.start({});
        else this.hide();
      } else if (key.key === 'Tab') this.#tell('next', key.shift ? -1 : 1);
      else return;
      event.preventDefault();
    });
    page.on('render-process-gone', () => {
      this.end();
      this.hide();
      this.#win.contentView.removeChildView(view);
      this.#view = null;
      this.#ready = false;
      this.#queue = [];
    });
    void page.loadFile(PAGE);
  }

  #listen() {
    const mine = (event) =>
      event.sender === this.#view?.webContents &&
      event.senderFrame === event.sender.mainFrame &&
      event.senderFrame.url === PAGE_URL;
    const on = (name, act) =>
      ipcMain.on(`term:${name}`, (event, ...it) => mine(event) && act(...it));
    const post = (m) => this.#open.has(m.id) && this.#host?.postMessage(m);
    const whole = (n) => Number.isInteger(n) && n > 1 && n < 2_000;

    ipcMain.handle('term:ready', (event) => {
      if (!mine(event)) return null;
      this.#ready = true;
      // After this answer, so the page is listening.
      setImmediate(() => this.#queue.splice(0).forEach((it) => this.#tell(...it)));
      return {
        shells: shellsOf(process.env).map(({ id, name }) => ({ id, name })),
        places: PLACES.filter((p) =>
          p.has ? p.has() : app.getApplicationNameForProtocol(`${p.id}://`) !== '',
        ).map(({ id, name }) => ({ id, name })),
        // Windows only: how its terminal behaves depends on this.
        build: WINDOWS ? Number(release().split('.')[2]) || 0 : 0,
      };
    });
    on('open', (shell) => this.start({ shell }));
    on('input', (id, text) => post({ type: 'input', id, text }));
    on('size', (id, cols, rows) => {
      if (whole(cols) && whole(rows)) post({ type: 'size', id, cols, rows });
    });
    on('read', (id, count) => post({ type: 'read', id, count: Number(count) || 0 }));
    on('close', (id) => post({ type: 'close', id }));
    on('height', (px) => {
      this.#save({ terminal: heightFor(px, this.#win.getContentBounds().height - ABOVE) });
      this.#place();
    });
    on('hide', () => this.hide());
    on('copy', (text) => clipboard.writeText(text));
    on('link', (url) => /^https?:\/\//i.test(url) && void shell.openExternal(url));
    on('open-in', (where, id) => {
      const folder = localFolder(this.#open.get(id)?.folder);
      if (!folder || !PLACES.some((p) => p.id === where)) return;
      if (where === 'folder') void shell.openPath(folder);
      else if (where === 'wt') launch(wt, ['-d', '.'], folder);
      else if (where === 'idea' || where === 'webstorm')
        launch(jetbrains(where, process.env, list), [folder], folder);
      else void shell.openExternal(link(where, folder)).catch(() => undefined);
    });
    /** Several lines run one by one in some shells, so the person sees them first. */
    ipcMain.handle('term:paste', async (event, oneByOne) => {
      if (!mine(event)) return '';
      const text = clipboard.readText();
      const lines = text.trimEnd().split(/\r?\n/);
      if (!oneByOne || lines.length < 2) return text;
      const { response } = await dialog.showMessageBox(this.#win, {
        type: 'warning',
        title: 'Worklyn',
        message: `Paste ${lines.length} lines? Each one runs at once.`,
        detail: `${lines
          .slice(0, 8)
          .map((l) => l.slice(0, 120))
          .join('\n')}${lines.length > 8 ? '\n…' : ''}`,
        buttons: ['Paste', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
      });
      return response === 0 ? text : '';
    });
  }
}
