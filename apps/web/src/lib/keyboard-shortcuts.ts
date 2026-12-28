/** Global keyboard shortcuts, listed in the dialog opened with `?`. */
export interface KeyboardShortcut {
  /** Key label on macOS, for example `⌘ K`. */
  macKeys: string;
  /** Key label elsewhere, for example `Ctrl K`. */
  keys: string;
  description: string;
}

export const KEYBOARD_SHORTCUTS: KeyboardShortcut[] = [
  { macKeys: '⌘ K', keys: 'Ctrl K', description: 'Search or jump to…' },
  { macKeys: '⌘ B', keys: 'Ctrl B', description: 'Show or hide the sidebar' },
  { macKeys: '?', keys: '?', description: 'Show keyboard shortcuts' },
  { macKeys: 'Esc', keys: 'Esc', description: 'Close a dialog or menu' },
];

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Keys as this computer writes them. Those with a backtick or Space stay: macOS has its own there. */
export const keysHere = (keys: string, mac = isMac) =>
  mac && !/`|Space/.test(keys) ? keys.replace('Ctrl', '⌘') : keys;

export const shortcutKeys = (shortcut: KeyboardShortcut, isMac: boolean) =>
  isMac ? shortcut.macKeys : shortcut.keys;

interface TypingTarget {
  tagName?: string;
  isContentEditable?: boolean;
}

/** Typing in a field must not trigger shortcuts: `?` there is just a question mark. */
export const isTypingTarget = (target: EventTarget | TypingTarget | null) => {
  if (!target || typeof target !== 'object') return false;
  const { tagName, isContentEditable } = target as TypingTarget;
  return Boolean(
    isContentEditable || (tagName && ['INPUT', 'TEXTAREA', 'SELECT'].includes(tagName)),
  );
};

interface ShortcutKeyEvent {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  target?: EventTarget | TypingTarget | null;
}

/** Whether this keydown should open the shortcuts dialog. Shift is allowed: `?` needs it. */
export const shouldOpenShortcutsDialog = (event: ShortcutKeyEvent) =>
  event.key === '?' &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.altKey &&
  !isTypingTarget(event.target ?? null);
