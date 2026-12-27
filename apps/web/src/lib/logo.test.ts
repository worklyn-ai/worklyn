import { expect, it } from 'vitest';
import { backdropFor } from './logo';

const pixels = (...rgba: number[][]) => new Uint8ClampedArray(rgba.flat());
const NONE = [0, 0, 0, 0];

it('puts white behind a dark see-through logo and dark behind a white one', () => {
  expect(backdropFor(pixels([10, 10, 10, 255], NONE))).toBe('#ffffff');
  expect(backdropFor(pixels([255, 255, 255, 255], NONE))).toBe('#18181b');
});

it('leaves a picture that fills its square alone', () => {
  const full = Array.from({ length: 9 }, () => [200, 30, 30, 255]);
  expect(backdropFor(pixels(...full, NONE))).toBeNull();
});
