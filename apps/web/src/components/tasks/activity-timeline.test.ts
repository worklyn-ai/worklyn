import { describe, expect, it } from 'vitest';
import { readableMessage } from './activity-timeline';

describe('agent messages in the activity (D176)', () => {
  it('shows a question as text, not as its JSON block', () => {
    const text = [
      'Planned three features.',
      '',
      '```worklyn-proposal',
      '{"kind":"choices","question":"Which first?","options":[{"label":"A"},{"label":"B"}]}',
      '```',
    ].join('\n');
    expect(readableMessage(text)).toBe(
      'Planned three features.\n\n**Question for you:** Which first? (answer it in the Chat tab)',
    );
    expect(readableMessage('```worklyn-proposal\n{"kind":"goal"}\n```')).toBe(
      '(A suggestion: see the Chat tab)',
    );
    expect(readableMessage('Plain text')).toBe('Plain text');
  });
});
