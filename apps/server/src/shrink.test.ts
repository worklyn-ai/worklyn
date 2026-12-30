import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, setupOwnerSession, type TestApp } from './test-utils.js';

describe('long answers travel small (D258)', () => {
  let t: TestApp;
  beforeEach(async () => (t = await createTestApp()));
  afterEach(async () => t.close());

  it('zips them for who can read that, and leaves the rest alone', async () => {
    const cookie = await setupOwnerSession(t.app);
    const get = (url: string, encoding?: string) =>
      t.app.inject({
        url,
        headers: { cookie, ...(encoding && { 'accept-encoding': encoding }) },
      });
    const made = await t.app.inject({
      method: 'POST',
      url: '/api/agents',
      headers: { cookie },
      payload: { name: 'Long', role: 'backend', instructions: 'Read the code first. '.repeat(700) },
    });
    expect(made.statusCode).toBe(201);
    const plain = await get('/api/agents');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.body.length).toBeGreaterThan(8 * 1024);
    const zipped = await get('/api/agents', 'gzip, deflate, br');
    expect(zipped.headers['content-encoding']).toBe('gzip');
    expect(zipped.rawPayload.length).toBeLessThan(plain.rawPayload.length / 2);
    expect(gunzipSync(zipped.rawPayload).toString()).toBe(plain.body);
    expect((await get('/api/auth/me', 'gzip')).headers['content-encoding']).toBeUndefined();
  });
});
