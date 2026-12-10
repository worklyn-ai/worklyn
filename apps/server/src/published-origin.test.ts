import { afterEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { FastifyInstance } from 'fastify';
import { buildApp, publishedOrigins } from './app.js';

describe('published behind a proxy (D154)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  afterEach(async () => {
    await app.close();
    await handle.destroy();
  });

  it('accepts posts from the public origin only, not other local sites', async () => {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    app = await buildApp({
      db: handle.db,
      publicUrl: 'https://pc.tailnet.ts.net',
      trustProxy: true,
      proxyHosts: ['worklyn.example.com'],
    });
    const login = (origin: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        // The proxy talks to Worklyn on loopback.
        headers: { host: '127.0.0.1:5690', origin },
        payload: { email: 'x@example.com', password: 'nope-nope-nope' },
      });
    expect((await login('https://pc.tailnet.ts.net')).statusCode).not.toBe(403);
    expect((await login('https://worklyn.example.com')).statusCode).not.toBe(403);
    expect((await login('http://localhost:3000')).statusCode).toBe(403);
    expect((await login('https://evil.example')).statusCode).toBe(403);
  });

  it('lists exact origins', () => {
    expect([...publishedOrigins('https://PC.ts.net/', ['a.example'])]).toEqual([
      'https://pc.ts.net',
      'https://a.example',
    ]);
    expect(publishedOrigins(undefined).size).toBe(0);
  });
});
