import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveClaudeCommand } from './find-command.js';

const NODE = 'C:/node/node.exe';
const fresh = () => mkdtempSync(join(tmpdir(), 'worklyn-claude-bin-'));
const put = (path: string, text = '') => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};
/** An environment where nothing is installed except what the test adds. */
const env = (PATH: string) => ({
  PATH,
  USERPROFILE: fresh(),
  APPDATA: fresh(),
  LOCALAPPDATA: fresh(),
});

// Launchers as the package managers write them (abridged to the lines that matter).
const NPM_LAUNCHER = `@ECHO off
SETLOCAL
SET dp0=%~dp0
IF EXIST "%dp0%\\node.exe" (
  SET "_prog=%dp0%\\node.exe"
) ELSE (
  SET "_prog=node"
)
endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*
`;
const PNPM_LAUNCHER = `@SETLOCAL
@IF EXIST "%~dp0\\node.exe" (
  "%~dp0\\node.exe"  "%~dp0\\global\\5\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*
) ELSE (
  node  "%~dp0\\global\\5\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*
)
`;

// Launchers hold Windows paths (%~dp0\…), so following them is only checked on Windows.
const onWindows = it.skipIf(process.platform !== 'win32');

describe('finding Claude Code on Windows', () => {
  it('uses claude.exe from PATH (native installer)', () => {
    const dir = fresh();
    const exe = put(join(dir, 'claude.exe'));
    expect(resolveClaudeCommand(['claude'], env(dir), 'win32', NODE)).toEqual([exe]);
  });

  it('follows an npm launcher to its script and runs it with Node, without a shell', () => {
    const dir = fresh();
    put(join(dir, 'claude.cmd'), NPM_LAUNCHER);
    const script = put(join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'));
    expect(resolveClaudeCommand(['claude'], env(dir), 'win32', NODE)).toEqual([NODE, script]);
  });

  onWindows('follows a pnpm launcher whose script lives in another folder', () => {
    const dir = fresh();
    put(join(dir, 'claude.cmd'), PNPM_LAUNCHER);
    const script = put(
      join(dir, 'global', '5', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'),
    );
    expect(resolveClaudeCommand(['claude'], env(dir), 'win32', NODE)).toEqual([NODE, script]);
  });

  onWindows('follows a launcher that calls another launcher (yarn) or an .exe', () => {
    const outer = fresh();
    const inner = fresh();
    const script = put(join(inner, 'node_modules', 'claude', 'cli.js'));
    put(join(inner, 'claude.cmd'), `@"%~dp0\\node_modules\\claude\\cli.js" %*`);
    put(join(outer, 'claude.cmd'), `@"${join(inner, 'claude.cmd')}" %*`);
    expect(resolveClaudeCommand(['claude'], env(outer), 'win32', NODE)).toEqual([NODE, script]);

    const shimDir = fresh();
    const real = put(join(fresh(), 'claude-real.exe'));
    put(join(shimDir, 'claude.cmd'), `@"${real}" %*`);
    expect(resolveClaudeCommand(['claude'], env(shimDir), 'win32', NODE)).toEqual([real]);
  });

  it('looks in the usual install folders even when PATH misses them', () => {
    const e = env('');
    const exe = put(join(e.USERPROFILE, '.local', 'bin', 'claude.exe'));
    expect(resolveClaudeCommand(['claude'], e, 'win32', NODE)).toEqual([exe]);

    const e2 = env('');
    put(join(e2.APPDATA, 'npm', 'claude.cmd'), NPM_LAUNCHER);
    const script = put(
      join(e2.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'),
    );
    expect(resolveClaudeCommand(['claude'], e2, 'win32', NODE)).toEqual([NODE, script]);
  });

  onWindows('follows an explicit WORKLYN_CLAUDE_BIN launcher path', () => {
    const dir = fresh();
    const launcher = put(join(dir, 'claude.cmd'), NPM_LAUNCHER);
    const script = put(join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js'));
    expect(resolveClaudeCommand([launcher], {}, 'win32', NODE)).toEqual([NODE, script]);
  });

  it('leaves other platforms, explicit programs and missing installs unchanged', () => {
    expect(resolveClaudeCommand(['claude'], { PATH: fresh() }, 'linux', NODE)).toEqual(['claude']);
    expect(resolveClaudeCommand(['D:/tools/claude.exe'], {}, 'win32', NODE)).toEqual([
      'D:/tools/claude.exe',
    ]);
    expect(resolveClaudeCommand(['claude'], env(fresh()), 'win32', NODE)).toEqual(['claude']);
  });
});
