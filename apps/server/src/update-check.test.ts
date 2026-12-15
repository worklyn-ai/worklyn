import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORKLYN_VERSION } from '@worklyn/shared';
import {
  availableUpdate,
  latestRelease,
  resetUpdateCheck,
  updateCheckOff,
} from './services/update-check.js';

const npm = (version: string) =>
  vi.fn(async () => new Response(JSON.stringify({ name: 'worklyn', version })));

describe('the check for a newer Worklyn (D188)', () => {
  beforeEach(() => {
    resetUpdateCheck();
    // Tests never ask npm; these turn the check on with a fake npm.
    vi.stubEnv('VITEST', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('says which newer version is out, and nothing when this is the newest', async () => {
    expect(await availableUpdate(npm('99.0.0'))).toBe('99.0.0');
    resetUpdateCheck();
    expect(await availableUpdate(npm(WORKLYN_VERSION))).toBeNull();
  });

  it('asks npm at most every six hours', async () => {
    const fake = npm('99.0.0');
    await latestRelease(fake);
    await latestRelease(fake);
    expect(fake).toHaveBeenCalledTimes(1);
    vi.useFakeTimers({ now: Date.now() + 7 * 60 * 60_000, toFake: ['Date'] });
    await latestRelease(fake);
    vi.useRealTimers();
    expect(fake).toHaveBeenCalledTimes(2);
  });

  it('says nothing when offline or turned off', async () => {
    const offline = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await availableUpdate(offline as typeof fetch)).toBeNull();
    resetUpdateCheck();
    vi.stubEnv('WORKLYN_UPDATE_CHECK', 'off');
    expect(updateCheckOff()).toBe(true);
    const fake = npm('99.0.0');
    expect(await availableUpdate(fake)).toBeNull();
    expect(fake).not.toHaveBeenCalled();
  });
});
