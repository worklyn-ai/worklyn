import { describe, expect, it } from 'vitest';
import type { ExecutionEvent, RuntimeEvent } from '@worklyn/shared';
import { consoleText, lineDiff, quietSummary, toBlocks } from './console-view';

const ev = (seq: number, event: RuntimeEvent) => ({ seq, event }) as unknown as ExecutionEvent;
const use = (seq: number, tool: string, summary: string, extra: object = {}) =>
  ev(seq, { type: 'tool_use', id: `t${seq}`, tool, summary, ...extra } as RuntimeEvent);
const result = (seq: number, id: string, preview: string, ok = true) =>
  ev(seq, { type: 'tool_result', id, ok, preview });

describe('lineDiff (D123)', () => {
  it('keeps shared lines and marks removed and added ones', () => {
    expect(lineDiff('a\nb\nc', 'a\nB\nc\nd')).toEqual([
      { op: ' ', text: 'a' },
      { op: '-', text: 'b' },
      { op: '+', text: 'B' },
      { op: ' ', text: 'c' },
      { op: '+', text: 'd' },
    ]);
  });

  it('shows a new file as all added', () => {
    expect(lineDiff('', 'x\ny')).toEqual([
      { op: '+', text: 'x' },
      { op: '+', text: 'y' },
    ]);
  });
});

describe('console blocks (D124)', () => {
  const events = [
    use(1, 'Read', 'a.ts'),
    result(2, 't1', 'file a'),
    use(3, 'Read', 'b.ts'),
    use(4, 'Grep', 'TODO'),
    use(5, 'Bash', 'pnpm test'),
    result(6, 't5', 'FAIL 1 test', false),
    ev(7, { type: 'message', text: 'One test fails.' }),
    use(8, 'Edit', 'a.ts', { changes: [{ old: 'x', new: 'y' }] }),
  ];

  it('folds a run of reads and searches into one line, and pairs results', () => {
    const blocks = toBlocks(events);
    expect(blocks.map((b) => b.kind)).toEqual(['quiet', 'call', 'event', 'call']);
    const quiet = blocks[0]!;
    expect(quiet.kind === 'quiet' && quietSummary(quiet.calls)).toBe(
      'Read 2 files, searched 1 pattern',
    );
    const bash = blocks[1]!;
    expect(bash.kind === 'call' && bash.call.result?.ok).toBe(false);
  });

  it('copies the run as plain text', () => {
    expect(consoleText(toBlocks(events))).toContain('● Bash(pnpm test)\n  ⎿ FAIL 1 test');
    expect(consoleText(toBlocks(events))).toContain('● Update(a.ts)\n  - x\n  + y');
  });
});
