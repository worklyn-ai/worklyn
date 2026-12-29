import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { askGit } from './services/local-repos.js';

const TOP = ['rev-parse', '--git-dir'];

describe('asking git about a folder (D256)', () => {
  it('tells a no from no answer', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'worklyn-ask-'));
    const repo = mkdtempSync(join(tmpdir(), 'worklyn-ask-'));
    execFileSync('git', ['init', '--quiet'], { cwd: repo });
    expect(await askGit(repo, TOP)).toBe('.git');
    // Git answers: not a repository, no commits yet.
    expect(await askGit(plain, TOP)).toBeNull();
    expect(await askGit(repo, ['rev-parse', '--verify', '--quiet', 'HEAD'])).toBeNull();
    // No answer: never "not a repository". It waits for input that never comes, on any computer.
    await expect(askGit(repo, ['hash-object', '--stdin'], [300, 300])).rejects.toMatchObject({
      code: 'git_slow',
    });
    // One slow answer is asked again.
    expect(await askGit(repo, TOP, [1, 15_000])).toBe('.git');
  });

  it('never takes a lost answer for an empty one', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'worklyn-ask-'));
    execFileSync('git', ['init', '--quiet'], { cwd: repo });
    // Time runs out before, while and after git answers.
    for (let ms = 1; ms <= 60; ms += 1) {
      const answer = await askGit(repo, TOP, [ms]).catch((e: { code?: string }) => e.code);
      expect(['.git', 'git_slow']).toContain(answer);
    }
  });
});
