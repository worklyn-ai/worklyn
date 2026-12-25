import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { finishWelcome, queueWelcome, welcomePending, welcomeSeen } from './welcome';

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('comes once: on a new Worklyn, or after joining', () => {
  expect(welcomeSeen()).toBe(false);
  expect(welcomePending()).toBe(false);
  finishWelcome();
  expect(welcomeSeen()).toBe(true);
  queueWelcome();
  expect(welcomePending()).toBe(true);
  finishWelcome();
  expect(welcomePending()).toBe(false);
});

it('never stands in the way when the browser keeps nothing', () => {
  vi.stubGlobal('localStorage', undefined);
  expect(welcomeSeen()).toBe(true);
  expect(welcomePending()).toBe(false);
});
