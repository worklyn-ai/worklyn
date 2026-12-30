import { describe, expect, it } from 'vitest';
import { withoutVerdict } from '@worklyn/shared';
import { readVerdict } from './services/flow-runner.js';

describe('AI review verdicts (D116)', () => {
  it('reads the last verdict line, and counts none as changes needed', () => {
    expect(readVerdict('Looks right.\nVERDICT: APPROVE')).toBe('approve');
    expect(readVerdict('verdict: approve first\n…\nVERDICT: REJECT')).toBe('reject');
    expect(readVerdict('I am not sure.')).toBe('changes');
  });

  it('keeps the verdict line out of what people read', () => {
    expect(withoutVerdict('Add a test for the empty case.\nVERDICT: CHANGES')).toBe(
      'Add a test for the empty case.',
    );
  });
});
