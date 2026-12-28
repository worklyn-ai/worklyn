import { describe, expect, it } from 'vitest';
import { studyParts, studyText } from './study';

const TEXT = 'Short.\n\n## What it is\nA shop.\n\n### More\nText\n\n## Words\n- Order: a sale';

describe('what is known about a project', () => {
  it('comes apart at its titles and together again', () => {
    const parts = studyParts(TEXT);
    expect(parts.map((p) => p.title)).toEqual(['', 'What it is', 'Words']);
    expect(parts[1]!.text).toBe('A shop.\n\n### More\nText');
    expect(studyText(parts)).toBe(TEXT);
  });

  it('works without titles, and leaves out what was emptied', () => {
    expect(studyParts('Just text')).toEqual([{ title: '', text: 'Just text' }]);
    expect(studyParts('')).toEqual([]);
    expect(
      studyText([
        { title: 'Words', text: ' ' },
        { title: 'Rules', text: 'One' },
      ]),
    ).toBe('## Rules\nOne');
  });
});
