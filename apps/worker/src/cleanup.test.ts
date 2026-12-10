import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanupWorkerData } from './cleanup.js';

const DAY = 86_400_000;

function repoAt(path: string) {
  mkdirSync(path, { recursive: true });
  const git = (...a: string[]) => execFileSync('git', a, { cwd: path, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(path, 'a.txt'), 'a\n');
  git('add', '-A');
  git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
}

const age = (path: string, days: number) => {
  const t = new Date(Date.now() - days * DAY);
  utimesSync(path, t, t);
};

describe('worker storage cleanup (D151)', () => {
  it('removes old run folders and unused clean checkouts, nothing else', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'worklyn-clean-'));
    for (const [name, days] of [
      ['oldrun', 10],
      ['newrun', 1],
      ['busyrun', 10],
    ] as const) {
      mkdirSync(join(dir, 'runs', name), { recursive: true });
      writeFileSync(join(dir, 'runs', name, 'prompt.md'), 'x'.repeat(100));
      age(join(dir, 'runs', name), days);
    }
    repoAt(join(dir, 'checkouts', 'p-0'));
    age(join(dir, 'checkouts', 'p-0'), 40);
    repoAt(join(dir, 'checkouts', 'p-1'));
    writeFileSync(join(dir, 'checkouts', 'p-1', 'unsaved.txt'), 'work\n');
    age(join(dir, 'checkouts', 'p-1'), 40);
    repoAt(join(dir, 'checkouts', 'p-2'));

    const r = await cleanupWorkerData(dir, { busy: new Set(['busyrun']) });
    expect(r).toMatchObject({ runs: 1, checkouts: 1 });
    expect(r.bytes).toBeGreaterThan(0);
    expect(existsSync(join(dir, 'runs', 'oldrun'))).toBe(false);
    expect(existsSync(join(dir, 'runs', 'newrun'))).toBe(true);
    expect(existsSync(join(dir, 'runs', 'busyrun'))).toBe(true);
    expect(existsSync(join(dir, 'checkouts', 'p-0'))).toBe(false);
    // Unsaved work, or used recently: kept.
    expect(existsSync(join(dir, 'checkouts', 'p-1'))).toBe(true);
    expect(existsSync(join(dir, 'checkouts', 'p-2'))).toBe(true);
  });
});
