import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, migrateToLatest, type DbHandle } from '@worklyn/db';
import { buildApp } from './app.js';
import { OWNER, sessionCookie } from './test-utils.js';

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

describe('project logos (D249)', () => {
  let handle: DbHandle;
  let app: FastifyInstance;
  let cookie: string;
  let id: string;
  const dataDir = mkdtempSync(join(tmpdir(), 'worklyn-logo-'));

  const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: { cookie }, ...(payload && { payload }) });

  beforeEach(async () => {
    const repo = mkdtempSync(join(tmpdir(), 'worklyn-logo-src-'));
    mkdirSync(join(repo, 'public'));
    writeFileSync(join(repo, 'public', 'logo.svg'), SVG);
    writeFileSync(join(repo, 'secret.png'), 'not for you');
    writeFileSync(join(repo, 'public', 'index.html'), '<title>x</title>');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
    git('init', '--quiet', '-b', 'main');
    git('add', '-A');
    git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
    handle = connect({ type: 'sqlite', file: ':memory:' });
    await migrateToLatest(handle.db);
    app = await buildApp({ db: handle.db, dataDir });
    cookie = sessionCookie(await app.inject({ method: 'POST', url: '/api/setup', payload: OWNER }));
    const made = await send('POST', '/api/projects', {
      name: 'P',
      repoUrl: pathToFileURL(repo).href,
    });
    id = made.json().id;
  });
  afterEach(async () => {
    await app.close();
    await handle.destroy();
  });

  it('sets, changes and removes a logo, and takes it away with the project', async () => {
    expect((await send('GET', '/api/project-logos')).json()).toEqual({});
    expect((await send('PUT', `/api/projects/${id}/logo`, { image: PNG })).statusCode).toBe(204);
    const url = (await send('GET', '/api/project-logos')).json()[id] as string;
    const shown = await send('GET', url);
    expect(shown.headers['content-type']).toBe('image/png');
    expect(shown.headers['cache-control']).toContain('immutable');
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);

    await send('PUT', `/api/projects/${id}/logo`, { image: PNG });
    expect((await send('GET', url)).statusCode).toBe(404);
    const next = (await send('GET', '/api/project-logos')).json()[id] as string;
    const file = join(dataDir, 'avatars', next.split('/').pop()!);
    expect(existsSync(file)).toBe(true);
    await send('DELETE', `/api/projects/${id}`);
    expect(existsSync(file)).toBe(false);
  });

  it('refuses anything that is not a small picture', async () => {
    const image = `data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`;
    expect((await send('PUT', `/api/projects/${id}/logo`, { image })).statusCode).toBe(400);
  });

  it('offers the logos in the project, and no other file of it', async () => {
    expect((await send('GET', `/api/projects/${id}/found-logos`)).json()).toEqual([
      'public/logo.svg',
    ]);
    const found = (path: string) =>
      send('GET', `/api/projects/${id}/found-logo?path=${encodeURIComponent(path)}`);
    const shown = await found('public/logo.svg');
    expect(shown.statusCode).toBe(200);
    // Opened on its own, a script in it can't run.
    expect(shown.headers['content-security-policy']).toContain('sandbox');
    expect(shown.headers['content-security-policy']).toContain("default-src 'none'");
    for (const path of ['secret.png', '../../worklyn.db', 'public/index.html', '']) {
      expect((await found(path)).statusCode).toBe(404);
    }
  });
});
