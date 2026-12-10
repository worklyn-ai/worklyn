import { describe, expect, it } from 'vitest';
import type { ExecutionEvent } from '@worklyn/shared';
import {
  FILE_REF,
  agentFolder,
  cleanFolder,
  commandDir,
  editorUrl,
  inDir,
  isAbsolutePath,
  relativeTo,
} from './editor';

describe('your project folder (D126)', () => {
  it('takes a pasted folder path as is, without quotes or a trailing slash', () => {
    expect(cleanFolder('  "C:\\projects\\my-app\\"  ')).toBe('C:\\projects\\my-app');
    expect(cleanFolder('/Users/me/my-app/')).toBe('/Users/me/my-app');
    expect(cleanFolder('D:\\')).toBe('D:');
  });

  it('refuses something that is not a full folder path', () => {
    expect(cleanFolder('my-app')).toBeNull();
    expect(cleanFolder('')).toBeNull();
  });
});

describe('paths in command output (D125)', () => {
  it('reads the folder a command ran in', () => {
    expect(commandDir('cd /Users/a/ck-1/backend/src/main/java && grep -rln x .')).toBe(
      '/Users/a/ck-1/backend/src/main/java',
    );
    expect(commandDir('cd "C:\\w\\my app" ; dir')).toBe('C:\\w\\my app');
    expect(commandDir('grep -rn x src')).toBeNull();
  });

  it('resolves output paths from that folder, then makes them project-relative', () => {
    const dir = commandDir('cd /Users/a/ck-1/backend/src/main/java && grep -rl x .');
    const full = inDir(dir, 'com/acme/domain/Update.java');
    expect(full).toBe('/Users/a/ck-1/backend/src/main/java/com/acme/domain/Update.java');
    expect(relativeTo('/Users/a/ck-1', full)).toBe(
      'backend/src/main/java/com/acme/domain/Update.java',
    );
    expect(inDir(dir, '/abs/x.ts')).toBe('/abs/x.ts');
    expect(inDir(null, 'src/a.ts')).toBe('src/a.ts');
  });
});

const refs = (text: string) =>
  [...text.matchAll(FILE_REF)].map((m) => [m[1], m[2] ?? m[3] ?? null]);

describe('opening files from the console (D125)', () => {
  it('builds editor links, with the line', () => {
    expect(editorUrl('vscode', 'C:\\work\\app\\src\\a.ts', 12)).toBe(
      'vscode://file/C:/work/app/src/a.ts:12',
    );
    expect(editorUrl('vscode', '/home/me/app/a.ts')).toBe('vscode://file/home/me/app/a.ts');
    expect(editorUrl('idea', 'C:/w/A.java', 40)).toBe('idea://open?file=C%3A%2Fw%2FA.java&line=40');
  });

  it('finds the agent folder in either log wording', () => {
    const log = (text: string) =>
      ({ seq: 1, event: { type: 'log', level: 'info', text } }) as unknown as ExecutionEvent;
    expect(
      agentFolder([log('Checkout ready: C:\\Users\\me\\.worklyn-worker\\checkouts\\ab-0')]),
    ).toBe('C:\\Users\\me\\.worklyn-worker\\checkouts\\ab-0');
    expect(agentFolder([log('Worktree ready on branch worklyn/t1: /tmp/wt')])).toBe('/tmp/wt');
    expect(agentFolder([log('Something else')])).toBeNull();
  });

  it('makes paths inside the agent folder relative', () => {
    expect(relativeTo('C:\\w\\app', 'C:\\w\\app\\src\\a.ts')).toBe('src/a.ts');
    expect(relativeTo('C:/w/app', 'src/a.ts')).toBe('src/a.ts');
    expect(relativeTo('C:/w/app', 'D:/other/x.ts')).toBe('D:/other/x.ts');
    expect(isAbsolutePath('D:/other/x.ts')).toBe(true);
    expect(isAbsolutePath('src/a.ts')).toBe(false);
  });

  it('finds file references in command output', () => {
    expect(refs('error in src/app.ts:12 while building')).toEqual([['src/app.ts', '12']]);
    expect(refs('at C:\\w\\app\\Foo.java:40')).toEqual([['C:\\w\\app\\Foo.java', '40']]);
    expect(refs('src/a.tsx(3,5): error TS2322')).toEqual([['src/a.tsx', '3']]);
    expect(refs('Tests run: 4, Failures: 0. version 1.2.3 done')).toEqual([]);
  });
});
