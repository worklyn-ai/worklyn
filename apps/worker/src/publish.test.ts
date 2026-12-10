import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runPublish } from './publish.js';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

describe("publishing with this computer's git (D80)", () => {
  it('pushes a branch from the mirror to the real remote', async () => {
    // The project's real remote (where pull requests go) and the server's mirror.
    const upstream = mkdtempSync(join(tmpdir(), 'worklyn-upstream-'));
    git(upstream, 'init', '--quiet', '--bare', '-b', 'main');
    const mirror = mkdtempSync(join(tmpdir(), 'worklyn-mirror-'));
    git(mirror, 'init', '--quiet', '-b', 'main');
    writeFileSync(join(mirror, 'README.md'), '# App\n');
    git(mirror, 'add', '-A');
    git(mirror, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'init');
    git(mirror, 'checkout', '--quiet', '-b', 'worklyn/task-1');
    writeFileSync(join(mirror, 'hello.txt'), 'hi\n');
    git(mirror, 'add', '-A');
    git(mirror, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'hello');
    const head = git(mirror, 'rev-parse', 'HEAD');
    git(mirror, 'checkout', '--quiet', 'main');

    const result = await runPublish(
      {
        requestId: 'r1',
        projectId: 'p1',
        branch: 'worklyn/task-1',
        upstreamUrl: upstream,
        // A host with no CLI installed for it: the server makes the link.
        remote: { origin: 'https://gitlab.invalid', path: 'team/app' },
        base: 'main',
        title: 'Hello',
        body: 'Adds hello.txt',
      },
      {
        dataDir: mkdtempSync(join(tmpdir(), 'worklyn-pub-')),
        repoUrlFor: () => pathToFileURL(mirror).href,
      },
    );
    expect(result).toMatchObject({ ok: true, error: null, headSha: head });
    expect(git(upstream, 'rev-parse', 'refs/heads/worklyn/task-1')).toBe(head);

    const missing = await runPublish(
      {
        requestId: 'r2',
        projectId: 'p1',
        branch: 'worklyn/nope',
        upstreamUrl: upstream,
        remote: { origin: 'https://gitlab.invalid', path: 'team/app' },
        base: 'main',
        title: 'x',
        body: 'y',
      },
      {
        dataDir: mkdtempSync(join(tmpdir(), 'worklyn-pub-')),
        repoUrlFor: () => pathToFileURL(mirror).href,
      },
    );
    expect(missing.ok).toBe(false);
  }, 120_000);
});
