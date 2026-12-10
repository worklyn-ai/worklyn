import { describe, expect, it } from 'vitest';
import { composeReview, parsePatch } from './diff-review';

const PATCH = [
  'diff --git a/a.ts b/a.ts',
  '--- a/a.ts',
  '+++ b/a.ts',
  '@@ -1,3 +1,3 @@',
  ' keep',
  '-old',
  '+new',
  ' tail',
  '\\ No newline at end of file',
].join('\n');

describe('diff review (D145)', () => {
  it('numbers lines on both sides and drops file headers', () => {
    const lines = parsePatch(PATCH);
    expect(lines.map((l) => [l.kind, l.oldLine, l.newLine, l.text])).toEqual([
      ['hunk', null, null, '@@ -1,3 +1,3 @@'],
      ['ctx', 1, 1, 'keep'],
      ['del', 2, null, 'old'],
      ['add', null, 2, 'new'],
      ['ctx', 3, 3, 'tail'],
    ]);
  });

  it('sends line comments with where they are', () => {
    const text = composeReview(
      [{ path: 'a.ts', where: '2', code: 'new', text: 'Use a constant' }],
      'Mostly fine.',
    );
    expect(text).toBe(
      'Mostly fine.\n\nComments on specific lines:\n- a.ts:2 (`new`)\n  Use a constant',
    );
    expect(composeReview([], '  ')).toBe('');
  });
});
