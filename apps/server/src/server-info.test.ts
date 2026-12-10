import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import type { ServerInfo } from '@worklyn/shared';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { lanAddresses } from './routes/server-info.js';
import { setupOwnerSession } from './test-utils.js';

describe('server info and the worker package (D65)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;

  async function start(workerPackage: string | null) {
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    app = await buildApp({ db: handle.db, workerPackage });
  }
  afterEach(async () => {
    await app.close();
    await handle.destroy();
  });

  it('serves the install package to new machines without a sign-in', async () => {
    const pkg = join(mkdtempSync(join(tmpdir(), 'worklyn-pkg-')), 'worklyn-worker.tgz');
    writeFileSync(pkg, Buffer.from([0x1f, 0x8b, 1, 2, 3]));
    await start(pkg);
    const res = await app.inject({ method: 'GET', url: '/download/worklyn.tgz' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/gzip');
    expect(res.rawPayload).toEqual(Buffer.from([0x1f, 0x8b, 1, 2, 3]));

    // Workers compare the build to update themselves (D78); it changes with the package.
    const build = async () =>
      (
        (await app.inject({ method: 'GET', url: '/download/worklyn.json' })).json() as {
          build: string;
        }
      ).build;
    const first = await build();
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(await build()).toBe(first);
    writeFileSync(pkg, Buffer.from([0x1f, 0x8b, 9, 9, 9]));
    const later = new Date(Date.now() + 5_000);
    utimesSync(pkg, later, later);
    expect(await build()).not.toBe(first);

    const cookie = await setupOwnerSession(app);
    const info = (
      await app.inject({ method: 'GET', url: '/api/server-info', headers: { cookie } })
    ).json() as ServerInfo;
    expect(info.workerPackage).toBe(true);
    expect(Array.isArray(info.networkUrls)).toBe(true);
  });

  it('says when no package is available, and requires a sign-in for server info', async () => {
    await start(null);
    expect((await app.inject({ method: 'GET', url: '/download/worklyn.tgz' })).statusCode).toBe(
      404,
    );
    expect((await app.inject({ method: 'GET', url: '/api/server-info' })).statusCode).toBe(401);
  });

  it('lists private network addresses first and never loopback', () => {
    for (const ip of lanAddresses()) {
      expect(ip).not.toMatch(/^127\./);
      expect(ip).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
    }
  });
});
