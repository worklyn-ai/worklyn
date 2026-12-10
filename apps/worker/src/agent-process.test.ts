import { describe, expect, it } from 'vitest';
import { MAX_CHANGE, toolChanges } from './agent-process.js';

describe('toolChanges (D123)', () => {
  it('carries what an edit replaced, for the console diff', () => {
    expect(toolChanges('Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' })).toEqual([
      { old: 'a', new: 'b' },
    ]);
    expect(
      toolChanges('MultiEdit', {
        edits: [
          { old_string: 'x', new_string: 'y' },
          { old_string: '1', new_string: '2' },
        ],
      }),
    ).toEqual([
      { old: 'x', new: 'y' },
      { old: '1', new: '2' },
    ]);
    expect(toolChanges('Write', { content: 'hello' })).toEqual([{ old: '', new: 'hello' }]);
  });

  it('is nothing for other tools', () => {
    expect(toolChanges('Bash', { command: 'ls' })).toBeNull();
    expect(toolChanges('Read', { file_path: 'a.ts' })).toBeNull();
  });

  it('keeps big edits small', () => {
    const big = 'x'.repeat(50_000);
    const [change] = toolChanges('Edit', { old_string: big, new_string: big })!;
    expect(change!.old.length + change!.new.length).toBeLessThanOrEqual(MAX_CHANGE + 2);
  });
});
