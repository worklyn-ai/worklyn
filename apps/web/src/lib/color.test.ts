import { describe, expect, it } from 'vitest';
import { AGENT_COLORS } from '@worklyn/shared';
import { hexToHsv, hsvToHex, isDark, parseHex } from './color';

describe('colours for the picker (D212)', () => {
  it('goes to hue, saturation and brightness and back without a change', () => {
    for (const hex of [...AGENT_COLORS, '#000000', '#ffffff', '#ff0000', '#00ff00', '#123456']) {
      expect(hsvToHex(hexToHsv(hex))).toBe(hex);
    }
    expect(hexToHsv('#0000ff')).toEqual({ h: 240, s: 1, v: 1 });
    // The end of the hue bar is red again.
    expect(hsvToHex({ h: 360, s: 1, v: 1 })).toBe('#ff0000');
  });

  it('reads typed colours, long or short', () => {
    expect(parseHex(' #F80 ')).toBe('#ff8800');
    expect(parseHex('1A2b3C')).toBe('#1a2b3c');
    expect(parseHex('#12345')).toBeNull();
    expect(parseHex('red')).toBeNull();
  });

  it('asks for white eyes only on dark colours', () => {
    expect(isDark('#1e1b4b')).toBe(true);
    expect(isDark('#000000')).toBe(true);
    for (const hex of AGENT_COLORS) expect(isDark(hex)).toBe(false);
  });
});
