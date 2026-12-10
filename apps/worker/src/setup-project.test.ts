import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SetupProjectRequest } from '@worklyn/shared';
import { runSetupProject } from './setup-project.js';

const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

/** A repo with one commit, standing in for the Worklyn server's copy of a project. */
function repo(text: string) {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-setup-'));
  run(dir, 'init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), text);
  run(dir, 'add', '-A');
  run(dir, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'first');
  return { dir, root: run(dir, 'rev-list', '--max-parents=0', 'HEAD') };
}

const request = (over: Partial<SetupProjectRequest>): SetupProjectRequest => ({
  requestId: 'r',
  projectId: 'p',
  action: 'check',
  folder: '',
  name: null,
  roots: [],
  upstream: null,
  branch: 'main',
  ...over,
});

describe('set a project up on this computer (D132)', () => {
  const server = repo('# Project\n');
  const deps = { repoUrlFor: () => server.dir };

  it('accepts a clone of this project, and finds its top folder', async () => {
    // The folder's full name: Windows may give the temp folder a short one (RUNNER~1).
    const mine = realpathSync.native(mkdtempSync(join(tmpdir(), 'worklyn-mine-')));
    run(mine, 'clone', '--quiet', server.dir, '.');
    mkdirSync(join(mine, 'src'));
    const r = await runSetupProject(
      request({ folder: join(mine, 'src'), roots: [server.root] }),
      deps,
    );
    expect(r).toMatchObject({ ok: true, error: null });
    expect(r.folder?.toLowerCase().replaceAll('\\', '/')).toBe(
      mine.toLowerCase().replaceAll('\\', '/'),
    );
  });

  it('refuses another project, or a folder that is not a clone', async () => {
    const other = repo('# Something else\n');
    const r = await runSetupProject(request({ folder: other.dir, roots: [server.root] }), deps);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("doesn't share this project's history");
    const plain = mkdtempSync(join(tmpdir(), 'worklyn-plain-'));
    expect((await runSetupProject(request({ folder: plain }), deps)).error).toContain(
      "isn't a git clone",
    );
  });

  it('gets a copy from the server and points origin at the real remote', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'worklyn-parent-'));
    const r = await runSetupProject(
      request({
        action: 'clone',
        folder: parent,
        name: 'my-app',
        upstream: 'https://example.com/team/my-app.git',
      }),
      deps,
    );
    expect(r).toMatchObject({ ok: true, folder: join(parent, 'my-app') });
    expect(existsSync(join(parent, 'my-app', 'README.md'))).toBe(true);
    expect(run(join(parent, 'my-app'), 'remote', 'get-url', 'origin')).toBe(
      'https://example.com/team/my-app.git',
    );
  });

  it('never writes into a folder that holds files, nor outside the chosen one', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'worklyn-parent-'));
    mkdirSync(join(parent, 'taken'));
    writeFileSync(join(parent, 'taken', 'mine.txt'), 'keep me');
    const taken = await runSetupProject(
      request({ action: 'clone', folder: parent, name: 'taken' }),
      deps,
    );
    expect(taken.error).toContain("isn't empty");
    const escape = await runSetupProject(
      request({ action: 'clone', folder: parent, name: '../outside' }),
      deps,
    );
    expect(escape.ok).toBe(false);
  });
});
