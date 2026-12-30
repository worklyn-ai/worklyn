import { describe, expect, it } from 'vitest';
import { changesMessage } from './draft-changes';

const place = (label: string, text: string, screen = 'Calendar') => ({
  path: '0',
  label,
  screen,
  text,
});

describe('changesMessage', () => {
  it('says one change in one line', () => {
    expect(changesMessage([place('Water', ' Bigger ')], { version: 2 })).toBe(
      'Draft (version 2), “Water” on the screen “Calendar”: Bigger',
    );
    expect(changesMessage([place('Water', '')], { files: [[1]] })).toBe(
      'Draft, “Water” on the screen “Calendar”: Make it like the picture.',
    );
    expect(changesMessage([place('', 'Remove it', '')])).toBe('Draft: Remove it');
  });

  it('numbers several, each with its own files', () => {
    expect(
      changesMessage(
        [place('Water', 'Bigger'), place('Undo', ''), place('', 'Blue', ''), place('Mint', 'Up')],
        { files: [[], [1], [], [2, 3]] },
      ),
    ).toBe(
      [
        'Draft, 4 changes:',
        '1. “Water” on the screen “Calendar”: Bigger',
        '2. “Undo” on the screen “Calendar”: Make it like attached file 1.',
        '3. A place without a name: Blue',
        '4. “Mint” on the screen “Calendar”: Up (see attached files 2 and 3)',
      ].join('\n'),
    );
  });
});
