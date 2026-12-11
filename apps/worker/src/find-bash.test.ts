import { win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findGitBash } from './find-bash.js';

const { join } = win32;

/** Only the listed files exist. */
const files = (...paths: string[]) => {
  const set = new Set(paths);
  return (p: string) => set.has(p);
};

describe('finding Git Bash for checks on Windows (D171)', () => {
  it('uses the bash next to git on PATH, from <Git>\\cmd', () => {
    const git = join('D:', 'tools', 'Git');
    const exists = files(join(git, 'cmd', 'git.exe'), join(git, 'bin', 'bash.exe'));
    expect(findGitBash({ PATH: join(git, 'cmd') }, 'win32', exists)).toBe(
      join(git, 'bin', 'bash.exe'),
    );
  });

  it('also finds it from <Git>\\mingw64\\bin, and in Program Files', () => {
    const git = join('E:', 'Git');
    const fromMingw = files(join(git, 'mingw64', 'bin', 'git.exe'), join(git, 'bin', 'bash.exe'));
    expect(findGitBash({ PATH: join(git, 'mingw64', 'bin') }, 'win32', fromMingw)).toBe(
      join(git, 'bin', 'bash.exe'),
    );
    const pf = join('C:', 'Program Files');
    const installed = files(join(pf, 'Git', 'bin', 'bash.exe'));
    expect(findGitBash({ ProgramFiles: pf, PATH: '' }, 'win32', installed)).toBe(
      join(pf, 'Git', 'bin', 'bash.exe'),
    );
  });

  it('prefers an explicit path, and never picks WSL from System32', () => {
    const mine = join('D:', 'bash.exe');
    expect(findGitBash({ WORKLYN_BASH: mine }, 'win32', files(mine))).toBe(mine);
    const system32 = join('C:', 'Windows', 'System32');
    const wsl = files(join(system32, 'bash.exe'));
    expect(findGitBash({ PATH: system32 }, 'win32', wsl)).toBeNull();
  });

  it('is not needed on macOS or Linux', () => {
    expect(findGitBash({ PATH: '/usr/bin' }, 'linux', () => true)).toBeNull();
  });
});
