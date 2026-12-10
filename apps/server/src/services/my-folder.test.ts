import { describe, expect, it } from 'vitest';
import { folderNameFor, safeUpstream } from './my-folder.js';

describe('setting a project up on your computer (D132)', () => {
  it('never shows a password or token in the remote', () => {
    expect(safeUpstream('https://user:ghp_secret@github.com/team/app.git')).toBe(
      'https://github.com/team/app.git',
    );
    expect(safeUpstream('https://oauth2:glpat-x@gitlab.example.com/g/app.git')).toBe(
      'https://gitlab.example.com/g/app.git',
    );
    expect(safeUpstream('git@github.com:team/app.git')).toBe('git@github.com:team/app.git');
  });

  it('has no remote for a folder on the Worklyn PC, which nobody else can reach', () => {
    expect(safeUpstream('file:///D:/work/app')).toBeNull();
    expect(safeUpstream('C:\\projects\\my-app')).toBeNull();
    expect(safeUpstream('')).toBeNull();
  });

  it('suggests a folder name from the project name', () => {
    expect(folderNameFor('my app')).toBe('my-app');
    expect(folderNameFor('a/b:c')).toBe('a-b-c');
    expect(folderNameFor('  ')).toBe('project');
  });
});
