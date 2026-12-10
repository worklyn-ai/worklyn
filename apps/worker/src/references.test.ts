import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { RuntimeEvent } from '@worklyn/shared';
import { buildPrompt } from './claude.js';
import { claudeAbsolute, prepareReferences } from './references.js';

const ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

function legacyRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'worklyn-legacy-'));
  run(dir, 'init', '--quiet', '-b', 'main');
  writeFileSync(join(dir, 'rules.md'), 'Transfers over 1000 need a second approval.\n');
  run(dir, 'add', '-A');
  run(dir, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'v1');
  return dir;
}

describe('reference projects (D163)', () => {
  it('keeps one read-only copy per machine, fetched only when the reference moved', async () => {
    const legacy = legacyRepo();
    const dataDir = mkdtempSync(join(tmpdir(), 'worklyn-worker-'));
    const logs: string[] = [];
    const emit = (e: RuntimeEvent) => {
      if (e.type === 'log') logs.push(e.text);
    };
    let fetches = 0;
    const repoUrlFor = () => {
      fetches += 1;
      return pathToFileURL(legacy).href;
    };
    const ref = (head: string | null) => [
      { id: ID, name: 'Legacy bank', defaultBranch: 'main', head },
    ];
    const v1 = run(legacy, 'rev-parse', 'HEAD');

    const [ready] = await prepareReferences({ dataDir, references: ref(v1), repoUrlFor, emit });
    expect(ready).toMatchObject({ name: 'Legacy bank', branch: 'main' });
    expect(readFileSync(join(ready!.path, 'rules.md'), 'utf8')).toContain('second approval');
    expect(fetches).toBe(1);
    expect(logs.at(-1)).toMatch(/^Reference updated \(read only\): Legacy bank/);

    // Same commit: no fetch at all, and whatever an agent wrote there is undone.
    writeFileSync(join(ready!.path, 'rules.md'), 'changed by an agent\n');
    writeFileSync(join(ready!.path, 'stray.txt'), 'x');
    await prepareReferences({ dataDir, references: ref(v1), repoUrlFor, emit });
    expect(fetches).toBe(1);
    expect(readFileSync(join(ready!.path, 'rules.md'), 'utf8')).toContain('second approval');
    expect(existsSync(join(ready!.path, 'stray.txt'))).toBe(false);
    expect(logs.at(-1)).toMatch(/^Reference ready/);

    // The reference moved on: fetched once, and the copy follows.
    writeFileSync(join(legacy, 'rules.md'), 'Transfers over 500 need a second approval.\n');
    run(legacy, '-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '-am', 'v2');
    const v2 = run(legacy, 'rev-parse', 'HEAD');
    await prepareReferences({ dataDir, references: ref(v2), repoUrlFor, emit });
    expect(fetches).toBe(2);
    expect(readFileSync(join(ready!.path, 'rules.md'), 'utf8')).toContain('over 500');
  });

  it('carries on without a reference it cannot get', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'worklyn-worker-'));
    const logs: string[] = [];
    const ready = await prepareReferences({
      dataDir,
      references: [{ id: ID, name: 'Gone', defaultBranch: 'main', head: null }],
      repoUrlFor: () => pathToFileURL(join(dataDir, 'missing')).href,
      emit: (e) => e.type === 'log' && logs.push(e.text),
    });
    expect(ready).toEqual([]);
    expect(logs.join('\n')).toContain("Couldn't get the reference project Gone");
  });

  it('tells the agent where they are, read only', () => {
    const prompt = buildPrompt({
      instructions: 'Be careful.',
      title: 'Rebuild transfers',
      description: 'Like the old one.',
      branch: 'worklyn/task-1',
      references: [{ name: 'Legacy bank', path: String.raw`C:\w\references\abc`, branch: 'main' }],
    });
    expect(prompt).toContain('## Reference projects (read only)');
    expect(prompt).toContain(
      String.raw`- **Legacy bank** (` + '`main`): `' + String.raw`C:\w\references\abc` + '`',
    );
    expect(prompt).toContain('never edit files in them');
  });

  it('writes absolute paths the way Claude Code permission rules expect', () => {
    expect(claudeAbsolute(String.raw`C:\Users\me\refs\abc`)).toBe('//c/Users/me/refs/abc');
    expect(claudeAbsolute('/home/me/refs/abc')).toBe('//home/me/refs/abc');
  });
});
