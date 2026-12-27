import { describe, expect, it } from 'vitest';
import { brandFromLook, cornersOf } from './brand';

describe('a first brand guide from the project (D248)', () => {
  it('names the colours by what they are for', () => {
    const brand = brandFromLook({
      path: '',
      colors: [
        { name: 'on-brand', value: '#ffffff' },
        { name: 'brand', value: '#1f3bdb' },
        { name: 'page', value: '#eef1f6' },
        { name: 'ink', value: '#131a2e' },
        { name: 'espresso', value: '#3a2018' },
      ],
      dark: false,
      fonts: ['Inter'],
      corners: ['99px', '18px'],
      parts: [],
      frame: [],
      logos: [],
      screens: [],
      screenCount: 0,
      styleFiles: [],
    });
    expect(brand).toEqual({
      colors: [
        { name: 'Main colour', value: '#1f3bdb' },
        { name: 'Page', value: '#eef1f6' },
        { name: 'Text', value: '#131a2e' },
      ],
      font: 'Inter',
      corners: 'round',
      rules: '',
    });
  });
  it('leaves pills out when it tells how round things are', () => {
    expect(cornersOf(['rounded-full', 'rounded-lg'])).toBe('soft');
    expect(cornersOf(['0px'])).toBe('square');
    expect(cornersOf(['0.5rem'])).toBe('soft');
    expect(cornersOf(['rounded-full'])).toBeNull();
  });
});
