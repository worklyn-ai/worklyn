import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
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

  it('says why a repository address does not work (D258)', async () => {
    const gone = `file-does-not-exist-${Date.now()}`;
    const res = await post('/api/projects/inspect', { repoUrl: `http://127.0.0.1:9/${gone}.git` });
    expect(res.statusCode).toBe(200);
    expect((res.json() as RepoInspection).problem).toMatch(/could not open the project/);
    const good = await post('/api/projects/inspect', { repoUrl: localClone() });
    expect((good.json() as RepoInspection).problem).toBeNull();
  });

  it('explains missing folders, and refuses a whole drive or home folder', async () => {
    const missing = await post('/api/projects', { name: 'A', repoUrl: 'D:/no/such/folder/xyz' });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().issues?.[0]?.path).toBe('repoUrl');

    const home = await post('/api/projects/inspect', { repoUrl: homedir() });
    expect(home.statusCode).toBe(400);
    expect(JSON.stringify(home.json())).toMatch(/home folder/);
  });

  it('puts a plain folder under git when it is added, without changing its files (D182)', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'worklyn-plain-'));
    writeFileSync(join(plain, 'index.html'), '<h1>Hi</h1>\n');
    const seen = (await post('/api/projects/inspect', { repoUrl: plain })).json() as RepoInspection;
    expect(seen).toMatchObject({ local: true, git: 'none', defaultBranch: 'main' });
    // Looking changes nothing.
    expect(existsSync(join(plain, '.git'))).toBe(false);

    const res = await post('/api/projects', {
      name: 'Plain',
      repoUrl: plain,
      defaultBranch: 'main',
    });
    expect(res.statusCode).toBe(201);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: plain }).toString().trim();
    expect(git('log', '--format=%an: %s')).toBe('Worklyn: Start tracking this folder with Worklyn');
    expect(git('ls-files').split('\n').sort()).toEqual(['.gitignore', 'index.html']);
    expect(git('branch', '--show-current')).toBe('main');
    expect(readFileSync(join(plain, 'index.html'), 'utf8')).toBe('<h1>Hi</h1>\n');
    expect(readFileSync(join(plain, '.gitignore'), 'utf8')).toMatch(/node_modules\//);
  });

  it('gives a repository with no commits its first one, and keeps its own .gitignore', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'worklyn-empty-'));
    execFileSync('git', ['init', '--quiet', '-b', 'trunk'], { cwd: empty });
    writeFileSync(join(empty, 'app.js'), '1\n');
    writeFileSync(join(empty, '.gitignore'), 'secret.txt\n');
    const seen = (await post('/api/projects/inspect', { repoUrl: empty })).json() as RepoInspection;
    expect(seen).toMatchObject({ git: 'no-commits', defaultBranch: 'trunk' });

    const res = await post('/api/projects', {
      name: 'Empty',
      repoUrl: empty,
      defaultBranch: 'trunk',
    });
    expect(res.statusCode).toBe(201);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: empty }).toString().trim();
    expect(git('log', '--format=%s')).toBe('First commit, made by Worklyn');
    expect(readFileSync(join(empty, '.gitignore'), 'utf8')).toBe('secret.txt\n');
  });

  it('says when a folder sits inside a bigger repository, and counts uncommitted files', async () => {
    const folder = localClone();
    mkdirSync(join(folder, 'web'));
    writeFileSync(join(folder, 'web', 'a.js'), 'a\n');
    writeFileSync(join(folder, 'README.md'), '# Changed\n');
    const seen = (
      await post('/api/projects/inspect', { repoUrl: join(folder, 'web') })
    ).json() as RepoInspection;
    expect(seen.git).toBe('ready');
    expect(realpathSync.native(seen.insideRepo!)).toBe(realpathSync.native(folder));
    expect(seen.uncommitted).toBe(2);
  });
});
