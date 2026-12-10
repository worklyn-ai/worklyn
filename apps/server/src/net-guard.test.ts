import { describe, expect, it } from 'vitest';
import { guardedFetch, isForbiddenAddress } from './services/net-guard.js';

describe('outbound address guard', () => {
  it('refuses link-local and metadata addresses, allows the rest', () => {
    for (const ip of [
      '169.254.169.254',
      '0.0.0.0',
      '::ffff:169.254.1.1',
      'fe80::1',
      '100.100.100.200',
    ]) {
      expect(isForbiddenAddress(ip)).toBe(true);
    }
    for (const ip of ['192.168.1.20', '10.0.0.5', '127.0.0.1', '8.8.8.8', '::1', '2001:db8::1']) {
      expect(isForbiddenAddress(ip)).toBe(false);
    }
  });

  it('never calls a metadata address', async () => {
    await expect(guardedFetch('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(
      /doesn't call/,
    );
    await expect(guardedFetch('file:///etc/passwd')).rejects.toThrow(/http/);
  });
});
