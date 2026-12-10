import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project, RepoInspection } from '@worklyn/shared';
import { createTestApp, setupOwnerSession, type TestApp } from './test-utils.js';

/** A local clone: a folder with commits on "develop" and an origin on GitHub. */
function localClone(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-local-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '--quiet', '-b', 'develop');
  writeFileSync(join(dir, 'README.md'), '# Local\n');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
  git('remote', 'add', 'origin', 'https://github.com/acme/shop.git');
  return dir;
}

describe('local folder projects (D67)', () => {
  let t: TestApp;
  let cookie: string;
  const post = (url: string, payload: object) =>
    t.app.inject({ method: 'POST', url, headers: { cookie }, payload });

  beforeEach(async () => {
    t = await createTestApp();
    cookie = await setupOwnerSession(t.app);
  });
  afterEach(async () => t.close());

  it('detects the branch and GitHub origin of a folder, then adds it as a project', async () => {
    const folder = localClone();
    const seen = (
      await post('/api/projects/inspect', { repoUrl: folder })
    ).json() as RepoInspection;
    expect(seen).toMatchObject({
      local: true,
      defaultBranch: 'develop',
      upstreamUrl: 'https://github.com/acme/shop.git',
      branches: ['develop'],
    });
    expect(seen.repoUrl).toMatch(/^file:\/\//);

    const res = await post('/api/projects', {
      name: 'Shop',
      repoUrl: folder,
      defaultBranch: 'develop',
    });
    expect(res.statusCode).toBe(201);
    const project = res.json() as Project;
    expect(project).toMatchObject({ local: true, repoUrl: seen.repoUrl });
    expect(project.folder?.toLowerCase()).toBe(seen.folder?.toLowerCase());
  });

  it('explains missing folders and folders that are not git repositories', async () => {
    const missing = await post('/api/projects', { name: 'A', repoUrl: 'D:/no/such/folder/xyz' });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().issues?.[0]?.path).toBe('repoUrl');

    const plain = mkdtempSync(join(tmpdir(), 'worklyn-plain-'));
    const notGit = await post('/api/projects', { name: 'B', repoUrl: plain });
    expect(notGit.statusCode).toBe(400);
    expect(JSON.stringify(notGit.json())).toMatch(/not a git repository/i);
  });
});
