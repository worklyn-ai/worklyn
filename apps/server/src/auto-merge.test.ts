import { describe, expect, it } from 'vitest';
import { filesNeedingReview } from './services/auto-merge.js';

describe('auto-merge guard', () => {
  it('holds back changes to agent settings, instructions and CI', () => {
    expect(
      filesNeedingReview([
        'src/app.ts',
        '.claude/settings.json',
        'CLAUDE.md',
        'packages/api/CLAUDE.md',
        '.mcp.json',
        '.github/workflows/ci.yml',
        'docs/claude.md.txt',
        'README.md',
      ]),
    ).toEqual([
      '.claude/settings.json',
      'CLAUDE.md',
      'packages/api/CLAUDE.md',
      '.mcp.json',
      '.github/workflows/ci.yml',
    ]);
  });
});
