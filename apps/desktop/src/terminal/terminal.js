/* global window, document, matchMedia, ResizeObserver, requestAnimationFrame, cancelAnimationFrame */
import { FitAddon } from './vendor/addon-fit.mjs';
import { Terminal } from './vendor/xterm.mjs';

const $ = (id) => document.getElementById(id);
const { term } = window;
/** There Command copies and pastes, from the app's menu; Ctrl is for the programs. */
const MAC = /Mac/.test(navigator.platform);

const DARK = {
  background: '#111111',
  foreground: '#e6e6e6',
  cursor: '#f4f4f4',
  cursorAccent: '#111111',
  selectionBackground: '#ffffff33',
  black: '#2a2a2a',
  red: '#f87171',
  green: '#4ade80',
  yellow: '#facc15',
  blue: '#60a5fa',
  magenta: '#e879b9',
  cyan: '#38bdf8',
  white: '#d4d4d4',
  brightBlack: '#8a8a8a',
  brightRed: '#fca5a5',
  brightGreen: '#86efac',
  brightYellow: '#fde047',
  brightBlue: '#93c5fd',
  brightMagenta: '#f0abd4',
  brightCyan: '#7dd3fc',
  brightWhite: '#ffffff',
};
const LIGHT = {
  background: '#fcfcfc',
  foreground: '#1c1c1c',
  cursor: '#111111',
  cursorAccent: '#fcfcfc',
  selectionBackground: '#0000002b',
  black: '#1c1c1c',
  red: '#b91c1c',
  green: '#15803d',
  yellow: '#92610a',
  blue: '#1d4ed8',
  magenta: '#a21caf',
  cyan: '#0e7490',
  white: '#6b6b6b',
  brightBlack: '#737373',
  brightRed: '#dc2626',
  brightGreen: '#16803c',
  brightYellow: '#a16207',
  brightBlue: '#2563eb',
  brightMagenta: '#c026d3',
  brightCyan: '#0e7f9c',
  brightWhite: '#3f3f3f',
};
const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => (dark.matches ? DARK : LIGHT);

/** Every open terminal, in the order of the tabs. */
const all = new Map();
let front = null;
let info = { shells: [], places: [], build: 0 };

function show(id) {
  front = all.has(id) ? id : null;
  for (const [key, t] of all) {
    t.tab.classList.toggle('front', key === front);
    t.tab.querySelector('[role=tab]').setAttribute('aria-selected', String(key === front));
    t.screen.classList.toggle('front', key === front);
  }
  $('places').hidden = !all.get(front) || all.get(front).ended;
  fit();
  all.get(front)?.xterm.focus();
}

function fit() {
  const t = all.get(front);
  // Hidden, the panel has no size, and the shell must not hear of one.
  if (!t || t.screen.clientHeight < 20 || t.screen.clientWidth < 60) return;
  t.fit.fit();
}

async function paste(t) {
  const text = await term.paste(!t.xterm.modes.bracketedPasteMode);
  if (text) t.xterm.paste(text);
  t.xterm.focus();
}

function remove(id) {
  const t = all.get(id);
  if (!t) return;
  const order = [...all.keys()];
  const next = order[order.indexOf(id) + 1] ?? order[order.indexOf(id) - 1] ?? null;
  all.delete(id);
  t.xterm.dispose();
  t.tab.remove();
  t.screen.remove();
  if (front === id) show(next);
  if (!all.size) term.hide();
}

function close(id) {
  if (!all.get(id).ended) term.close(id);
  remove(id);
}

term.onOpened(({ id, name, folder }) => {
  const xterm = new Terminal({
    allowProposedApi: false,
    cursorBlink: true,
    cursorStyle: 'bar',
    fontFamily: "'Cascadia Mono', Consolas, 'Ubuntu Mono', 'DejaVu Sans Mono', monospace",
    fontSize: 13,
    lineHeight: 1.2,
    minimumContrastRatio: 4.5,
    scrollback: 10_000,
    theme: theme(),
    ...(info.build && { windowsPty: { backend: 'conpty', buildNumber: info.build } }),
    // A link a program shows: only web addresses open, in the browser.
    linkHandler: { activate: (_event, url) => term.link(url) },
  });
  const fitting = new FitAddon();
  xterm.loadAddon(fitting);

  const tab = $('tab').content.firstElementChild.cloneNode(true);
  tab.title = folder;
  tab.querySelector('span').textContent = name;
  tab.querySelector('[role=tab]').onclick = () => show(id);
  tab.querySelector('.close').onclick = () => close(id);
  tab.onauxclick = (event) => event.button === 1 && close(id);
  $('tabs').append(tab);

  const screen = document.createElement('div');
  screen.className = 'screen';
  $('screens').append(screen);
  const t = { xterm, fit: fitting, tab, screen, ended: false };
  all.set(id, t);
  xterm.open(screen);

  xterm.onData((text) => (t.ended ? text === '\r' && remove(id) : term.input(id, text)));
  xterm.onResize(({ cols, rows }) => term.size(id, cols, rows));
  xterm.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown' || !event.ctrlKey || event.altKey) return true;
    const key = event.key.toLowerCase();
    // Ctrl C copies what is selected; with nothing selected it stops the program, as always.
    if (key === 'c' && (event.shiftKey || xterm.hasSelection())) {
      if (xterm.hasSelection()) term.copy(xterm.getSelection());
      xterm.clearSelection();
    } else if (key === 'v' && !MAC) void paste(t);
    else return true;
    event.preventDefault();
    return false;
  });
  // As in Windows Terminal: the right button copies the selection, or pastes.
  screen.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (xterm.hasSelection()) {
      term.copy(xterm.getSelection());
      xterm.clearSelection();
    } else if (!t.ended) void paste(t);
  });
  show(id);
});

term.onData((id, text) => {
  const t = all.get(id);
  // Closed here already: still said to be read, so nothing waits for it.
  if (t) t.xterm.write(text, () => term.read(id, text.length));
  else term.read(id, text.length);
});

term.onExit((id, code, error) => {
  const t = all.get(id);
  if (!t) return;
  if (code === 0) return remove(id);
  t.ended = true;
  if (front === id) $('places').hidden = true;
  t.xterm.write(
    `\r\n\x1b[2m${error ? `${error} ` : `Ended with code ${code}. `}Press Enter to close.\x1b[0m\r\n`,
  );
});

term.onFocus(() => {
  fit();
  all.get(front)?.xterm.focus();
});
term.onNext((by) => {
  const order = [...all.keys()];
  show(order[(order.indexOf(front) + by + order.length) % order.length]);
});

/* ---- menus ---- */
let menuOf = null;
function hideMenu(refocus = true) {
  $('menu').hidden = true;
  menuOf?.setAttribute('aria-expanded', 'false');
  menuOf = null;
  if (refocus) all.get(front)?.xterm.focus();
}
function openMenu(button, entries, pick) {
  if (menuOf === button) return hideMenu();
  menuOf = button;
  button.setAttribute('aria-expanded', 'true');
  $('menu').replaceChildren(
    ...entries.map(({ id, name }) => {
      const it = document.createElement('button');
      it.type = 'button';
      it.role = 'menuitem';
      it.textContent = name;
      it.onclick = () => {
        hideMenu();
        pick(id);
      };
      return it;
    }),
  );
  $('menu').hidden = false;
  const { left, bottom } = button.getBoundingClientRect();
  $('menu').style.left = `${Math.min(left, window.innerWidth - $('menu').offsetWidth - 8)}px`;
  $('menu').style.top = `${bottom + 4}px`;
  $('menu').firstElementChild?.focus();
}
$('menu').onkeydown = (event) => {
  const items = [...$('menu').children];
  const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (by) items[(items.indexOf(document.activeElement) + by + items.length) % items.length].focus();
  else if (event.key === 'Escape') hideMenu();
  else return;
  event.preventDefault();
};
window.addEventListener('pointerdown', (event) => {
  if (menuOf && !$('menu').contains(event.target) && !menuOf.contains(event.target))
    hideMenu(false);
});
window.addEventListener('blur', () => menuOf && hideMenu(false));

$('new').onclick = () => term.open();
$('shells').onclick = (event) => openMenu(event.currentTarget, info.shells, (id) => term.open(id));
$('places').onclick = (event) =>
  openMenu(event.currentTarget, info.places, (id) => term.openIn(id, front));
$('hide').onclick = () => term.hide();

/* ---- height ---- */
$('edge').onpointerdown = (event) => {
  const from = event.screenY;
  const tall = window.innerHeight;
  let to = tall;
  let asked = false;
  $('edge').setPointerCapture(event.pointerId);
  $('edge').classList.add('moving');
  $('edge').onpointermove = (move) => {
    to = tall + from - move.screenY;
    if (asked) return;
    asked = true;
    requestAnimationFrame(() => {
      asked = false;
      term.height(to);
    });
  };
  $('edge').onpointerup = $('edge').onpointercancel = () => {
    $('edge').onpointermove = null;
    $('edge').classList.remove('moving');
    all.get(front)?.xterm.focus();
  };
};

let fitting = 0;
new ResizeObserver(() => {
  cancelAnimationFrame(fitting);
  fitting = requestAnimationFrame(fit);
}).observe($('screens'));
dark.addEventListener('change', () => all.forEach((t) => (t.xterm.options.theme = theme())));

info = await term.ready();
