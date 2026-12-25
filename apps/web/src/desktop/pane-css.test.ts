import { describe, expect, it } from 'vitest';
import { paneCss } from '../../pane-css';

describe('pages measured by their pane (D231)', () => {
  it('turns window sizes into pane sizes', () => {
    expect(paneCss('@media (width >= 48rem) {}')).toBe('@container (width >= 48rem) {}');
    expect(paneCss('@media (min-width: 48rem) {}')).toBe('@container (min-width: 48rem) {}');
    expect(paneCss('@media not all and (width >= 40rem) {}')).toBe(
      '@container not (width >= 40rem) {}',
    );
    expect(paneCss('.a{height: calc(100dvh - 3.8rem)}')).toBe('.a{height: 100cqh}');
    expect(paneCss('.a{height: calc(100dvh - 9rem)}')).toBe('.a{height: calc(100cqh - 9rem)}');
    expect(paneCss('.a{min-height: 100vh}')).toBe('.a{min-height: 100cqh}');
  });

  it('leaves what is really about the screen, and the names of classes', () => {
    for (const css of [
      '@media (prefers-reduced-motion: reduce) {}',
      '@media (hover: hover) {}',
      '.h-\\[calc\\(100dvh-9rem\\)\\]{}',
      '.a{max-height: min(28rem, 70dvh)}',
    ]) {
      expect(paneCss(css)).toBe(css);
    }
  });
});
