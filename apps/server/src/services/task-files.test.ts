import { describe, expect, it } from 'vitest';
import { changedLinesFrom, fileEndingWith, safeRepoPath } from './task-files.js';

describe('task files (D125)', () => {
  it('accepts project paths only', () => {
    expect(safeRepoPath('src/app.ts')).toBe('src/app.ts');
    expect(safeRepoPath('.\\src\\app.ts')).toBe('src/app.ts');
    const bad = ['', '../x', 'a/../../x', '/etc/passwd', 'C:/x', 'c:\\x', '.git/config', 'a//b'];
    for (const path of bad) expect(safeRepoPath(path)).toBeNull();
  });

  it('finds a file named from a subfolder or by its package path', () => {
    const files = [
      'backend/src/main/java/com/acme/admin/domain/PermissionGroupUpdate.java',
      'backend/src/test/java/com/acme/admin/domain/PermissionGroupUpdateTest.java',
      'docs/domain/PermissionGroupUpdate.java',
    ];
    expect(fileEndingWith(files, 'com/acme/admin/domain/PermissionGroupUpdate.java')).toBe(
      'backend/src/main/java/com/acme/admin/domain/PermissionGroupUpdate.java',
    );
    // Shortest match first when several end the same way.
    expect(fileEndingWith(files, 'domain/PermissionGroupUpdate.java')).toBe(
      'docs/domain/PermissionGroupUpdate.java',
    );
    // Whole path segments only: "Update.java" doesn't match "PermissionGroupUpdate.java".
    expect(fileEndingWith(files, 'Update.java')).toBeNull();
    expect(fileEndingWith(files, 'Nope.java')).toBeNull();
  });

  it('reads changed lines from a zero-context diff', () => {
    const diff = [
      '@@ -3 +3 @@',
      '-a',
      '+b',
      '@@ -10,0 +11,2 @@',
      '+c',
      '+d',
      '@@ -20,2 +22,0 @@',
    ].join('\n');
    expect(changedLinesFrom(diff)).toEqual([3, 11, 12]);
  });
});
