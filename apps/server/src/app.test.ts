import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { healthResponseSchema } from '@worklyn/shared';
import { loadConfig } from './config.js';
import { createTestApp, type TestApp } from './test-utils.js';

let t: TestApp;
afterEach(async () => t?.close());

describe('GET /api/health', () => {
  it('returns a valid health payload without auth', async () => {
    t = await createTestApp();
    const res = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(healthResponseSchema.parse(res.json()).status).toBe('ok');
  });
});

describe('web UI serving', () => {
  const webDir = mkdtempSync(join(tmpdir(), 'worklyn-web-'));
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>Worklyn</title>');
  writeFileSync(join(webDir, 'desktop.html'), '<!doctype html><title>Desktop</title>');
  afterAll(() => rmSync(webDir, { recursive: true, force: true }));

  it('falls back to index.html for client-side routes', async () => {
    t = await createTestApp(webDir);
    const res = await t.app.inject({ method: 'GET', url: '/projects/123' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>Worklyn</title>');
  });

  it('serves the desktop app its own screens (D231)', async () => {
    t = await createTestApp(webDir);
    const res = await t.app.inject({ method: 'GET', url: '/desktop?from=app' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>Desktop</title>');
    const other = await t.app.inject({ method: 'GET', url: '/desktops' });
    expect(other.body).toContain('<title>Worklyn</title>');
  });

  it('returns 404 (not index.html) for missing asset files', async () => {
    t = await createTestApp(webDir);
    const res = await t.app.inject({ method: 'GET', url: '/assets/index-old.js' });
    expect(res.statusCode).toBe(404);
  });

  it('returns JSON 404 for unknown API routes', async () => {
    t = await createTestApp(webDir);
    const res = await t.app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'not_found' });
  });
});

describe('loadConfig', () => {
  it('uses zero-setup defaults (SQLite in the data dir)', () => {
    const config = loadConfig({});
    expect(config.port).toBe(5690);
    expect(config.host).toBe('127.0.0.1');
    expect(config.dataDir).toMatch(/\.worklyn$/);
    expect(config.db).toMatchObject({ type: 'sqlite' });
    expect(config.db.type === 'sqlite' && config.db.file).toMatch(/worklyn\.db$/);
  });

  it('requires a URL for PostgreSQL', () => {
    expect(() => loadConfig({ WORKLYN_DB_TYPE: 'postgres' })).toThrow(/WORKLYN_DB_URL/);
    expect(loadConfig({ WORKLYN_DB_TYPE: 'postgres', WORKLYN_DB_URL: 'postgres://x' }).db).toEqual({
      type: 'postgres',
      url: 'postgres://x',
    });
  });

  it('rejects invalid values', () => {
    expect(() => loadConfig({ WORKLYN_PORT: 'abc' })).toThrow(/WORKLYN_PORT/);
    expect(() => loadConfig({ WORKLYN_DB_TYPE: 'mysql' })).toThrow(/WORKLYN_DB_TYPE/);
  });
});
