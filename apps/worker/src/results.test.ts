import { describe, expect, it } from 'vitest';
import { joinReports, sameRun, withRepair } from './results.js';

const done = (summary: string, costUsd: number | null, tokensIn: number, turns = 1) => ({
  type: 'done' as const,
  ok: true,
  summary,
  turns,
  costUsd,
  tokensIn,
  tokensOut: 1,
});

describe('several reports of one run (D262)', () => {
  const report = 'Built the page and its tests. '.repeat(20);

  it('keeps the report when a short notice comes after it', () => {
    expect(joinReports(report, 'The server stopped.')).toBe(
      `${report.trim()}\n\nThe server stopped.`,
    );
  });

  it('takes the last one when that is the report', () => {
    expect(joinReports('Waiting for the tests.', report)).toBe(report.trim());
    expect(joinReports('', 'Done')).toBe('Done');
    expect(joinReports('Done', 'Done')).toBe('Done');
  });

  it('never drops a verdict, a missing key or a question', () => {
    const first = 'Two bugs.\nVERDICT: CHANGES';
    expect(joinReports(first, 'The background check ended without errors.')).toContain(first);
    expect(joinReports('NEEDS SECRET: SHOP_KEY', 'All background work is over now.')).toContain(
      'SHOP_KEY',
    );
  });

  it("counts tokens of each report, but the cost only once: Claude's counts up", () => {
    const all = sameRun(sameRun(null, done('a', 1, 100, 5)), done('b', 1.5, 20, 2));
    expect(all).toMatchObject({ costUsd: 1.5, tokensIn: 120, tokensOut: 2, turns: 7 });
  });

  it('adds a repair to the work, whichever way a continued session counts its cost', () => {
    const work = done('Built it.', 1, 100);
    expect(withRepair(work, done('Fixed a test.', 0.2, 10))).toMatchObject({
      costUsd: 1.2,
      tokensIn: 110,
      summary: 'Built it.\n\n**After the tests failed:** Fixed a test.',
    });
    expect(withRepair(work, done('Fixed a test.', 1.2, 10)).costUsd).toBe(1.2);
    // Codex counts the whole session: the first part is already in it.
    expect(withRepair(work, done('Fixed a test.', null, 150), true).tokensIn).toBe(150);
    expect(withRepair(done('x', null, 1), done('y', null, 1)).costUsd).toBeNull();
  });
});
