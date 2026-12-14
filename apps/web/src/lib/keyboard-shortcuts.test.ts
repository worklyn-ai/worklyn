import { describe, expect, it } from 'vitest';
import { KEYBOARD_SHORTCUTS, shouldOpenShortcutsDialog, shortcutKeys } from './keyboard-shortcuts';

describe('shouldOpenShortcutsDialog', () => {
  it('opens on ? outside a field', () => {
    expect(shouldOpenShortcutsDialog({ key: '?', target: { tagName: 'BODY' } })).toBe(true);
    expect(shouldOpenShortcutsDialog({ key: '?' })).toBe(true);
  });

  it('does not open while typing in a field', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(shouldOpenShortcutsDialog({ key: '?', target: { tagName } })).toBe(false);
    }
    expect(
      shouldOpenShortcutsDialog({ key: '?', target: { tagName: 'DIV', isContentEditable: true } }),
    ).toBe(false);
  });

  it('does not open for other keys or with a modifier held', () => {
    expect(shouldOpenShortcutsDialog({ key: '/' })).toBe(false);
    expect(shouldOpenShortcutsDialog({ key: '?', metaKey: true })).toBe(false);
    expect(shouldOpenShortcutsDialog({ key: '?', ctrlKey: true })).toBe(false);
    expect(shouldOpenShortcutsDialog({ key: '?', altKey: true })).toBe(false);
  });
});

describe('KEYBOARD_SHORTCUTS', () => {
  it('lists the command menu, the sidebar and this dialog', () => {
    const labels = KEYBOARD_SHORTCUTS.map((shortcut) => shortcutKeys(shortcut, false));
    expect(labels).toContain('Ctrl K');
    expect(labels).toContain('Ctrl B');
    expect(labels).toContain('?');
    expect(labels).toContain('Esc');
  });

  it('uses ⌘ labels on macOS', () => {
    const shortcut = { macKeys: '⌘ K', keys: 'Ctrl K', description: 'Search' };
    expect(shortcutKeys(shortcut, true)).toBe('⌘ K');
    expect(shortcutKeys(shortcut, false)).toBe('Ctrl K');
  });
});
