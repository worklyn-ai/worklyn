import { describe, expect, it } from 'vitest';
import { checkNodeVersion, formatChecks, parseVersion } from './doctor.js';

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
