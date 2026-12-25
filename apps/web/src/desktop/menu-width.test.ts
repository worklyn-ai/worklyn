import { expect, it } from 'vitest';
import { NARROW, NORMAL, WIDE, widthAt, widthOf } from './menu-width';

it('follows the mouse between narrow and wide, and closes far left', () => {
  expect(widthAt(300, 900)).toBe(300);
  expect(widthAt(140, 900)).toBe(NARROW);
  expect(widthAt(2_000, 900)).toBe(WIDE);
  expect(widthAt(40, 900)).toBeNull();
});

it('leaves the open pages their place, and stays readable in a small window', () => {
  expect(widthAt(400, 260)).toBe(260);
  expect(widthAt(400, 50)).toBe(NARROW);
});

it('starts as last time, or normal', () => {
  expect(widthOf('300')).toBe(300);
  for (const bad of [null, '', 'x', '5', '9000']) expect(widthOf(bad)).toBe(NORMAL);
});
