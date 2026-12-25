import { afterEach, beforeEach, expect, it } from 'vitest';
import { createTestApp, setupOwnerSession, type TestApp } from './test-utils.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

it('stops at once while a page is open', async () => {
  const cookie = await setupOwnerSession(t.app);
  const base = await t.app.listen({ host: '127.0.0.1', port: 0 });
  const page = await fetch(`${base}/api/events`, { headers: { cookie } });
  expect(page.status).toBe(200);
  const reader = page.body!.getReader();
  await reader.read();

  const stopped = await Promise.race([
    t.app.close().then(() => true),
    new Promise<boolean>((r) => setTimeout(() => r(false), 4_000)),
  ]);
  await reader.cancel().catch(() => undefined);
  expect(stopped).toBe(true);
});
