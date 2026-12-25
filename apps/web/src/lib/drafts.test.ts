import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearDrafts, readDraft, writeDraft } from './drafts';

beforeEach(() => {
  const kept: Record<string, string> = {};
  const hidden = (name: string, value: unknown) =>
    Object.defineProperty(kept, name, { value, enumerable: false });
  hidden('getItem', (k: string) => kept[k] ?? null);
  hidden('setItem', (k: string, v: string) => void (kept[k] = v));
  hidden('removeItem', (k: string) => void delete kept[k]);
  vi.stubGlobal('localStorage', kept);
});
afterEach(() => vi.unstubAllGlobals());

it('forgets every unsent text at sign-out, and nothing else', () => {
  localStorage.setItem('theme', 'dark');
  writeDraft('a', 'Hello');
  writeDraft('request-form:cam', 'An invoice');
  expect(readDraft('a')).toBe('Hello');
  clearDrafts();
  expect([readDraft('a'), readDraft('request-form:cam')]).toEqual(['', '']);
  expect(localStorage.getItem('theme')).toBe('dark');
});
