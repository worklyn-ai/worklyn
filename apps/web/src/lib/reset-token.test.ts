import { describe, expect, it, vi } from 'vitest';
import { takeResetToken } from './reset-token';

describe('the secret of a reset link (D250)', () => {
  it('leaves the address at once', () => {
    const replaceState = vi.fn();
    const at = { hash: '#reset=rst_ab-C_1', pathname: '/desktop', search: '?x=1' } as Location;
    expect(takeResetToken(at, { state: null, replaceState } as unknown as History)).toBe(
      'rst_ab-C_1',
    );
    expect(replaceState).toHaveBeenCalledWith(null, '', '/desktop?x=1');
  });

  it('leaves other addresses alone', () => {
    const replaceState = vi.fn();
    for (const hash of ['', '#setup=abc', '#reset=', '#reset=<b>'])
      expect(
        takeResetToken(
          { hash, pathname: '/', search: '' } as Location,
          { replaceState } as unknown as History,
        ),
      ).toBeNull();
    expect(replaceState).not.toHaveBeenCalled();
  });
});
