import { describe, expect, it } from 'vitest';
import { pushWithRetry } from './runner.js';

const away = () => Promise.reject(new Error('git push failed: Failed to connect to 127.0.0.1'));

describe('saving finished work while the server is away', () => {
  it('ends at once when someone presses Stop (D256)', async () => {
    const stop = new AbortController();
    const from = Date.now();
    const saving = pushWithRetry(away, () => stop.abort(), [60_000], stop.signal);
    expect(await saving).toBe(false);
    expect(Date.now() - from).toBeLessThan(5_000);
  });

  it('still saves work that was stopped to go on elsewhere', async () => {
    const stop = new AbortController();
    stop.abort();
    let n = 0;
    const second = () => (n++ ? Promise.resolve() : away());
    expect(await pushWithRetry(second, () => undefined, [1], stop.signal)).toBe(true);
  });

  it('gives up with the reason after the last try', async () => {
    await expect(pushWithRetry(away, () => undefined, [1])).rejects.toThrow('Failed to connect');
  });
});
