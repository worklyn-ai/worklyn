import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreatedInvite, FolderListing } from '@worklyn/shared';
import { createTestApp, sessionCookie, setupOwnerSession, type TestApp } from './test-utils.js';

describe('folder browser for local projects (D79)', () => {
  let t: TestApp;
  let owner: string;

  beforeEach(async () => {
    t = await createTestApp();
    owner = await setupOwnerSession(t.app);
  });
  afterEach(() => t.close());

  const list = (cookie: string, path?: string) =>
    t.app.inject({
      method: 'GET',
      url: `/api/local-folders${path ? `?path=${encodeURIComponent(path)}` : ''}`,
      headers: { cookie },
    });

  it('lists folders on the Worklyn PC and marks git repositories', async () => {
    const root = mkdtempSync(join(tmpdir(), 'worklyn-browse-'));
    const repo = join(root, 'my-app');
    mkdirSync(repo);
    execFileSync('git', ['init', '--quiet'], { cwd: repo });
    mkdirSync(join(root, 'notes'));
    mkdirSync(join(root, '.hidden'));
    writeFileSync(join(root, 'file.txt'), 'not a folder');

    const top = (await list(owner)).json() as FolderListing;
    expect(top.path).toBeNull();
    expect(top.folders.length).toBeGreaterThan(0);

    const res = await list(owner, root);
    expect(res.statusCode).toBe(200);
    const listing = res.json() as FolderListing;
    expect(listing.folders.map((f) => [f.name, f.isGitRepo])).toEqual([
      ['my-app', true],
      ['notes', false],
    ]);
    expect(listing.parent).toBeTruthy();
    expect(((await list(owner, repo)).json() as FolderListing).isGitRepo).toBe(true);
    expect((await list(owner, join(root, 'nope'))).statusCode).toBe(400);
  });

  it('starts in the projects folder of the volume in our Docker image (D238)', async () => {
    const data = mkdtempSync(join(tmpdir(), 'worklyn-docker-'));
    vi.stubEnv('WORKLYN_DOCKER', '1');
    vi.stubEnv('WORKLYN_DATA_DIR', data);
    try {
      const top = (await list(owner)).json() as FolderListing;
      expect(top.folders[0]?.path).toBe(join(data, 'projects'));
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('is for owners only', async () => {
    const invite = (
      await t.app.inject({
        method: 'POST',
        url: '/api/team/invites',
        headers: { cookie: owner },
        payload: { role: 'member' },
      })
    ).json() as CreatedInvite;
    const member = sessionCookie(
      await t.app.inject({
        method: 'POST',
        url: `/api/invites/${invite.token}/accept`,
        payload: { name: 'Dara', email: 'dara@example.com', password: 'correct horse battery' },
      }),
    );
    expect((await list(member)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/local-folders' })).statusCode).toBe(401);
  });
});
