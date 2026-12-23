import { describe, expect, it } from 'vitest';
import {
  checkGitBash,
  checkNodeVersion,
  checkOpencode,
  formatChecks,
  parseVersion,
} from './doctor.js';

describe('parseVersion', () => {
  it('extracts versions from typical CLI output', () => {
    expect(parseVersion('git version 2.55.0.windows.5')).toBe('2.55.0');
    expect(parseVersion('2.1.334 (Claude Code)')).toBe('2.1.334');
    expect(parseVersion('no version here')).toBeNull();
  });
});

describe('checkNodeVersion', () => {
  it('passes on supported Node versions', () => {
    expect(checkNodeVersion('v24.20.0').ok).toBe(true);
    expect(checkNodeVersion('v22.16.0').ok).toBe(true);
    expect(checkNodeVersion('v23.11.0').ok).toBe(true);
  });

  it('fails on old Node versions', () => {
    const result = checkNodeVersion('v20.11.0');
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('need >= 22.16');
    expect(checkNodeVersion('v22.15.1').ok).toBe(false);
    expect(checkNodeVersion('v23.1.0').ok).toBe(false);
  });
});

describe('formatChecks', () => {
  it('marks optional failures as warnings, not errors', () => {
    const text = formatChecks([
      { name: 'git', ok: true, detail: '2.55.0', required: true },
      { name: 'Claude Code', ok: false, detail: 'missing', required: false },
    ]);
    expect(text).toContain('✔ git');
    expect(text).toContain('! Claude Code');
  });
});

describe('checkGitBash', () => {
  it('reports where Git Bash was found on Windows', () => {
    const result = checkGitBash('win32', 'C:\\Program Files\\Git\\bin\\bash.exe');
    expect(result).toEqual({
      name: 'Git Bash',
      ok: true,
      detail: 'found at C:\\Program Files\\Git\\bin\\bash.exe',
      required: true,
    });
  });

  it('tells the user to install Git for Windows when Git Bash is missing', () => {
    const result = checkGitBash('win32', null);
    expect(result?.ok).toBe(false);
    expect(result?.detail).toBe(
      'not found — install Git for Windows so checks can run bash commands',
    );
  });

  it('skips the check off Windows', () => {
    expect(checkGitBash('linux', null)).toBeNull();
    expect(checkGitBash('darwin', null)).toBeNull();
  });
});

describe('checkOpencode (D195)', () => {
  it('accepts version 2 and says how to replace version 1', () => {
    expect(checkOpencode('2.6.7')).toMatchObject({ ok: true, detail: '2.6.7' });
    expect(checkOpencode('1.19.6')).toMatchObject({ ok: false, required: false });
    expect(checkOpencode('1.19.6').detail).toContain('@opencode/cli');
  });
});
