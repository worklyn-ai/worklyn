import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitProblem } from './http/errors.js';
import { isSystemFolder } from './services/local-repos.js';

describe('when git says no (D256)', () => {
  const err = new Error(
    "git clone failed: repository 'https://sam:pw123@git.example/a.git' not found",
  );

  it('tells the people who build why, without the password in the address', () => {
    for (const role of ['owner', 'member']) {
      const said = gitProblem(err, role);
      expect(said).toContain('https://git.example/a.git');
      expect(said).not.toContain('pw123');
    }
  });

  it('keeps the address from Business, clients and people who are not signed in', () => {
    for (const role of ['business', 'client', undefined]) {
      expect(gitProblem(err, role)).not.toContain('git.example');
    }
  });

  it('says nothing about other errors', () => {
    expect(gitProblem(new Error('database is locked'), 'owner')).toBeNull();
  });

  it('knows the folders of the system', () => {
    expect(isSystemFolder(dirname(homedir()))).toBe(true);
    expect(isSystemFolder(join(homedir(), 'code', 'shop'))).toBe(false);
    if (process.platform === 'win32') {
      expect(isSystemFolder('C:\\Windows\\System32')).toBe(true);
      expect(isSystemFolder('C:\\Program Files')).toBe(true);
      expect(isSystemFolder('D:\\work\\shop')).toBe(false);
    } else {
      expect(isSystemFolder('/etc')).toBe(true);
      expect(isSystemFolder('/var/www/shop')).toBe(false);
    }
  });
});
