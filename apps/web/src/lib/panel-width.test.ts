import { describe, expect, it } from 'vitest';
import { readSize, sizeAt } from './panel-width';

const normal = { width: null, full: false };

describe('dragging a side panel (D207)', () => {
  it('follows the edge, but never gets too narrow', () => {
    expect(sizeAt(600, 1600, normal)).toEqual({ width: 1000, full: false });
    expect(sizeAt(1500, 1600, normal)).toEqual({ width: 480, full: false });
  });

  it('fills the window near the left side, and keeps the width to go back to', () => {
    expect(sizeAt(50, 1600, { width: 1000, full: false })).toEqual({ width: 1000, full: true });
    expect(sizeAt(300, 1600, { width: 1000, full: true })).toEqual({ width: 1300, full: false });
  });

  it('starts at the normal width when nothing usable is saved', () => {
    for (const raw of [null, 'x', 'null', '{"width":10}', '{"width":"900"}'])
      expect(readSize(raw)).toEqual(normal);
    expect(readSize('{"width":900,"full":true}')).toEqual({ width: 900, full: true });
  });
});
